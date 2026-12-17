use std::{sync::Arc, time::Duration};

use argon2::{password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString}, Argon2};
use axum::{extract::{Request, State}, http::StatusCode, middleware::Next, response::{IntoResponse, Response}, routing::post, Json, Router};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

const SESSION_SECONDS: i64 = 12 * 60 * 60;
fn digest(value: &str) -> Vec<u8> { Sha256::digest(value.as_bytes()).to_vec() }
fn random_token() -> String { let mut b=[0u8;32]; OsRng.fill_bytes(&mut b); URL_SAFE_NO_PAD.encode(b) }
fn valid_password(p: &str) -> bool { p.len() >= 12 && p.len() <= 1024 && p.bytes().any(|b| b.is_ascii_lowercase()) && p.bytes().any(|b| b.is_ascii_uppercase()) && p.bytes().any(|b| b.is_ascii_digit()) }
fn hash_password(p: &str) -> anyhow::Result<String> {
 if !valid_password(p) { anyhow::bail!("Le mot de passe doit contenir au moins 12 caractères, une minuscule, une majuscule et un chiffre"); }
 let salt=SaltString::generate(&mut OsRng);
 Ok(Argon2::default().hash_password(p.as_bytes(), &salt)?.to_string())
}
fn verify_password(hash: &str, password: &str) -> bool {
 PasswordHash::new(hash).ok().is_some_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
}
fn bearer(req: &Request) -> Option<&str> { req.headers().get("authorization")?.to_str().ok()?.strip_prefix("Bearer ") }

#[derive(Deserialize)] pub struct CreateUser { username:String, display_name:String, password:String, organization_id:Uuid, store_id:Option<Uuid>, role:String }
#[derive(Deserialize)] pub struct Login { username:String, password:String }
#[derive(Deserialize)] pub struct PasswordChange { current_password:String, new_password:String }
#[derive(Deserialize)] pub struct ResetIssue { user_id:Uuid }
#[derive(Deserialize)] pub struct ResetConsume { token:String, new_password:String }
#[derive(Deserialize)] pub struct UserStatus { user_id:Uuid, suspended:bool }
#[derive(Deserialize)] pub struct MembershipChange { user_id:Uuid, organization_id:Uuid, store_id:Option<Uuid>, role:String }
#[derive(Serialize)] struct SessionReply { user_id:Uuid, token:String, expires_in_seconds:i64 }
#[derive(Serialize)] struct UserReply { id:Uuid, username:String, display_name:String, status:String, must_change_password:bool }
#[derive(Serialize)] struct ResetReply { token:String, expires_in_seconds:i64 }
fn error(code:StatusCode, msg:&'static str)->Response { (code, Json(serde_json::json!({"error":msg}))).into_response() }
fn role_valid(role:&str)->bool { matches!(role,"owner"|"admin"|"manager"|"cashier"|"courier") }

async fn actor(pool:&PgPool, token:&str)->Result<(Uuid,String),Response>{
 let row=sqlx::query_as::<_,(Uuid,String)>("SELECT u.id,u.status FROM pos_local_sessions s JOIN pos_local_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()")
 .bind(digest(token)).fetch_optional(pool).await.map_err(|_|error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable"))?;
 match row { Some((id,status)) if status=="active"=>Ok((id,status)), Some(_)=>Err(error(StatusCode::UNAUTHORIZED,"account_suspended_or_disabled")), None=>Err(error(StatusCode::UNAUTHORIZED,"invalid_or_expired_session")) }
}
async fn require_admin(pool:&PgPool, token:&str, org:Uuid)->Result<Uuid,Response>{
 let (uid,_)=actor(pool,token).await?;
 let ok=sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM pos_local_memberships WHERE user_id=$1 AND organization_id=$2 AND store_id IS NULL AND role IN ('owner','admin'))").bind(uid).bind(org).fetch_one(pool).await.map_err(|_|error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable"))?;
 if ok {Ok(uid)} else {Err(error(StatusCode::FORBIDDEN,"organization_admin_required"))}
}

pub async fn register(State(pool):State<PgPool>, headers:axum::http::HeaderMap, Json(input):Json<CreateUser>)->Response {
 if !role_valid(&input.role) || input.username.trim().len()<3 || input.username.len()>80 || input.display_name.trim().is_empty() || input.display_name.len()>120 {return error(StatusCode::BAD_REQUEST,"invalid_user_or_role");}
 let admin_token=headers.get("x-pos-admin-token").and_then(|v|v.to_str().ok());
 let existing:i64=match sqlx::query_scalar("SELECT count(*) FROM pos_local_users").fetch_one(&pool).await {Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 let actor_id=if existing==0 {None} else {
  let Some(t)=admin_token else{return error(StatusCode::UNAUTHORIZED,"admin_required")};
  match require_admin(&pool,t,input.organization_id).await {Ok(v)=>Some(v),Err(e)=>return e}
 };
 let hash=match hash_password(&input.password){Ok(v)=>v,Err(_)=>return error(StatusCode::BAD_REQUEST,"weak_password")};
 let uid=Uuid::new_v4();
 let mut tx=match pool.begin().await {Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 let inserted=sqlx::query("INSERT INTO pos_local_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)")
 .bind(uid).bind(input.username.trim().to_lowercase()).bind(input.display_name.trim()).bind(hash).execute(&mut *tx).await;
 if inserted.is_err(){return error(StatusCode::CONFLICT,"username_already_exists_or_user_insert_failed");}
 let membership=sqlx::query("INSERT INTO pos_local_memberships(id,user_id,organization_id,store_id,role) VALUES($1,$2,$3,$4,$5)")
 .bind(Uuid::new_v4()).bind(uid).bind(input.organization_id).bind(input.store_id).bind(if existing==0 {"owner"} else {input.role.as_str()}).execute(&mut *tx).await;
 if membership.is_err(){return error(StatusCode::BAD_REQUEST,"invalid_membership_or_store");}
 let _=sqlx::query("INSERT INTO pos_local_audit_events(actor_user_id,subject_user_id,action) VALUES($1,$2,'user_created')").bind(actor_id).bind(uid).execute(&mut *tx).await;
 if tx.commit().await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable");}
 (StatusCode::CREATED,Json(serde_json::json!({"user_id":uid,"status":"active"}))).into_response()
}

pub async fn login(State(pool):State<PgPool>, Json(input):Json<Login>)->Response {
 let row=sqlx::query_as::<_,(Uuid,String,String,String,bool)>("SELECT id,password_hash,status,username,must_change_password FROM pos_local_users WHERE username=$1")
 .bind(input.username.trim().to_lowercase()).fetch_optional(&pool).await;
 let Some((uid,hash,status,_username,must_change))= (match row {Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")}) else{return error(StatusCode::UNAUTHORIZED,"invalid_credentials")};
 if status!="active" || !verify_password(&hash,&input.password){return error(StatusCode::UNAUTHORIZED,"invalid_credentials");}
 let token=random_token(); let expires=SESSION_SECONDS;
 let result=sqlx::query("INSERT INTO pos_local_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,now()+($4 * interval '1 second'))")
 .bind(Uuid::new_v4()).bind(uid).bind(digest(&token)).bind(expires).execute(&pool).await;
 if result.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"session_create_failed");}
 (StatusCode::OK,Json(serde_json::json!({"user_id":uid,"token":token,"expires_in_seconds":SESSION_SECONDS,"must_change_password":must_change}))).into_response()
}

pub async fn change_password(State(pool):State<PgPool>, headers:axum::http::HeaderMap, Json(input):Json<PasswordChange>)->Response{
 let Some(token)=headers.get("authorization").and_then(|v|v.to_str().ok()).and_then(|v|v.strip_prefix("Bearer ")) else{return error(StatusCode::UNAUTHORIZED,"session_required")};
 let (uid,_)=match actor(&pool,token).await{Ok(v)=>v,Err(e)=>return e};
 let hash=match sqlx::query_scalar::<_,String>("SELECT password_hash FROM pos_local_users WHERE id=$1").bind(uid).fetch_one(&pool).await{Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 if !verify_password(&hash,&input.current_password){return error(StatusCode::UNAUTHORIZED,"invalid_credentials");}
 let new_hash=match hash_password(&input.new_password){Ok(v)=>v,Err(_)=>return error(StatusCode::BAD_REQUEST,"weak_password")};
 let mut tx=match pool.begin().await{Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 if sqlx::query("UPDATE pos_local_users SET password_hash=$2,must_change_password=false,updated_at=now() WHERE id=$1").bind(uid).bind(new_hash).execute(&mut *tx).await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"password_update_failed");}
 let _=sqlx::query("UPDATE pos_local_sessions SET revoked_at=now() WHERE user_id=$1").bind(uid).execute(&mut *tx).await;
 if tx.commit().await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"password_update_failed");}
 (StatusCode::OK,Json(serde_json::json!({"status":"password_changed","sessions_revoked":true}))).into_response()
}

pub async fn issue_reset(State(pool):State<PgPool>, headers:axum::http::HeaderMap, Json(input):Json<ResetIssue>)->Response{
 let Some(token)=headers.get("x-pos-admin-token").and_then(|v|v.to_str().ok()) else{return error(StatusCode::UNAUTHORIZED,"admin_required")};
 let org=match sqlx::query_scalar::<_,Uuid>("SELECT organization_id FROM pos_local_memberships WHERE user_id=$1 AND role IN ('owner','admin') AND store_id IS NULL LIMIT 1").bind(input.user_id).fetch_optional(&pool).await{Ok(Some(v))=>v,Ok(None)=>return error(StatusCode::NOT_FOUND,"user_not_found"),Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 if let Err(e)=require_admin(&pool,token,org).await{return e;}
 let secret=random_token();
 let result=sqlx::query("INSERT INTO pos_local_password_resets(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '15 minutes')").bind(Uuid::new_v4()).bind(input.user_id).bind(digest(&secret)).execute(&pool).await;
 if result.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"reset_issue_failed");}
 (StatusCode::OK,Json(serde_json::json!({"token":secret,"expires_in_seconds":900,"delivery":"local_admin_channel_only"}))).into_response()
}
pub async fn consume_reset(State(pool):State<PgPool>, Json(input):Json<ResetConsume>)->Response{
 let new_hash=match hash_password(&input.new_password){Ok(v)=>v,Err(_)=>return error(StatusCode::BAD_REQUEST,"weak_password")};
 let mut tx=match pool.begin().await{Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 let row=sqlx::query_as::<_,(Uuid,Uuid)>("SELECT id,user_id FROM pos_local_password_resets WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE").bind(digest(&input.token)).fetch_optional(&mut *tx).await;
 let Some((reset_id,uid))=(match row{Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")}) else{return error(StatusCode::UNAUTHORIZED,"invalid_or_expired_reset")};
 if sqlx::query("UPDATE pos_local_password_resets SET consumed_at=now() WHERE id=$1").bind(reset_id).execute(&mut *tx).await.is_err() || sqlx::query("UPDATE pos_local_users SET password_hash=$2,must_change_password=false,updated_at=now() WHERE id=$1").bind(uid).bind(new_hash).execute(&mut *tx).await.is_err() || sqlx::query("UPDATE pos_local_sessions SET revoked_at=now() WHERE user_id=$1").bind(uid).execute(&mut *tx).await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"password_reset_failed");}
 if tx.commit().await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"password_reset_failed");}
 (StatusCode::OK,Json(serde_json::json!({"status":"password_reset","sessions_revoked":true}))).into_response()
}
pub async fn set_status(State(pool):State<PgPool>, headers:axum::http::HeaderMap, Json(input):Json<UserStatus>)->Response{
 let Some(token)=headers.get("x-pos-admin-token").and_then(|v|v.to_str().ok()) else{return error(StatusCode::UNAUTHORIZED,"admin_required")};
 let org=match sqlx::query_scalar::<_,Uuid>("SELECT organization_id FROM pos_local_memberships WHERE user_id=$1 AND role IN ('owner','admin') AND store_id IS NULL LIMIT 1").bind(input.user_id).fetch_optional(&pool).await{Ok(Some(v))=>v,Ok(None)=>return error(StatusCode::NOT_FOUND,"user_not_found"),Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 if let Err(e)=require_admin(&pool,token,org).await{return e;}
 let status=if input.suspended{"suspended"}else{"active"};
 let mut tx=match pool.begin().await{Ok(v)=>v,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"auth_database_unavailable")};
 if sqlx::query("UPDATE pos_local_users SET status=$2,suspended_at=CASE WHEN $2='suspended' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1").bind(input.user_id).bind(status).execute(&mut *tx).await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"user_update_failed");}
 if input.suspended && sqlx::query("UPDATE pos_local_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL").bind(input.user_id).execute(&mut *tx).await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"session_revocation_failed");}
 if tx.commit().await.is_err(){return error(StatusCode::SERVICE_UNAVAILABLE,"user_update_failed");}
 (StatusCode::OK,Json(serde_json::json!({"status":status,"all_sessions_revoked":input.suspended}))).into_response()
}

pub async fn membership(State(pool):State<PgPool>, headers:axum::http::HeaderMap, Json(input):Json<MembershipChange>)->Response{
 if !role_valid(&input.role){return error(StatusCode::BAD_REQUEST,"invalid_role");}
 let Some(token)=headers.get("x-pos-admin-token").and_then(|v|v.to_str().ok()) else{return error(StatusCode::UNAUTHORIZED,"admin_required")};
 if let Err(e)=require_admin(&pool,token,input.organization_id).await{return e;}
 let result=sqlx::query("INSERT INTO pos_local_memberships(id,user_id,organization_id,store_id,role) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,organization_id,store_id) DO UPDATE SET role=EXCLUDED.role")
 .bind(Uuid::new_v4()).bind(input.user_id).bind(input.organization_id).bind(input.store_id).bind(input.role).execute(&pool).await;
 if result.is_err(){return error(StatusCode::BAD_REQUEST,"membership_invalid");}
 (StatusCode::OK,Json(serde_json::json!({"status":"membership_saved"}))).into_response()
}

pub fn router(pool:PgPool)->Router { Router::new().route("/api/v1/auth/register",post(register)).route("/api/v1/auth/login",post(login)).route("/api/v1/auth/password/change",post(change_password)).route("/api/v1/auth/password/reset/issue",post(issue_reset)).route("/api/v1/auth/password/reset/consume",post(consume_reset)).route("/api/v1/auth/users/status",post(set_status)).route("/api/v1/auth/memberships",post(membership)).with_state(pool) }

pub async fn session_gate(State(pool):State<PgPool>, req:Request, next:Next)->Response{
 let Some(token)=bearer(&req) else{return error(StatusCode::UNAUTHORIZED,"session_required")};
 let (uid,_)=match actor(&pool,token).await{Ok(v)=>v,Err(e)=>return e};
 let org=req.headers().get("x-pos-organization-id").and_then(|v|v.to_str().ok()).and_then(|v|Uuid::parse_str(v).ok());
 let Some(org)=org else{return error(StatusCode::BAD_REQUEST,"organization_scope_required")};
 let store=req.headers().get("x-pos-store-id").and_then(|v|v.to_str().ok()).and_then(|v|Uuid::parse_str(v).ok());
 let permitted=sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM pos_local_memberships WHERE user_id=$1 AND organization_id=$2 AND (store_id IS NULL OR store_id=$3) AND role IN ('owner','admin','manager','cashier','courier'))")
  .bind(uid).bind(org).bind(store).fetch_one(&pool).await;
 match permitted {Ok(true)=>next.run(req).await,Ok(false)=>error(StatusCode::FORBIDDEN,"organization_or_store_access_denied"),Err(_)=>error(StatusCode::SERVICE_UNAVAILABLE,"authorization_unavailable")}
}
