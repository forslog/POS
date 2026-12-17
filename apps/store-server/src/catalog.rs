use std::str::FromStr;

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use pos_core::{
    purchasing::{
        create_product_record, receive_purchase_order, update_product_record, CreateProductInput,
        ProductPatch, ReceivePurchaseOrderInput, UpdateProductInput,
    },
    rules::resolve_product_from_scan,
    types::{Permission, Product, PurchaseOrder, PurchaseOrderLine, PurchaseOrderStatus},
};
use serde::{Deserialize, Serialize};
use sqlx::Postgres;
use uuid::Uuid;

use crate::{
    auth::AuthenticatedActor,
    context::{
        append_audit_event, append_outbox_event, domain_error_response, json_error,
        resolve_store_scope, unix_seconds_now,
    },
    AppState,
};

#[derive(Clone, Debug, Serialize)]
pub struct ProductWithStockDto {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub sku: String,
    pub barcode: String,
    pub name: String,
    pub name_ar: String,
    pub category: String,
    pub description: String,
    pub unit: String,
    pub unit_price_minor: i64,
    pub cost_price_minor: i64,
    pub tax_bps: i64,
    pub allow_offline_sale: bool,
    pub is_public: bool,
    pub is_active: bool,
    pub version: i64,
    pub quantity_on_hand: f64,
    pub quantity_reserved: f64,
    pub available_quantity: f64,
}

#[derive(sqlx::FromRow)]
struct ProductStockRow {
    id: Uuid,
    sku: String,
    barcode: String,
    name: String,
    name_ar: String,
    category: String,
    description: String,
    unit: String,
    unit_price_minor: i64,
    cost_price_minor: i64,
    tax_bps: i64,
    allow_offline_sale: bool,
    is_public: bool,
    is_active: bool,
    version: i64,
    quantity_on_hand: f64,
    quantity_reserved: f64,
}

#[derive(Deserialize)]
pub struct ProductSearchQuery {
    pub q: Option<String>,
    pub include_inactive: Option<bool>,
}

#[derive(Deserialize)]
pub struct ScanQuery {
    pub code: String,
}

#[derive(Deserialize)]
pub struct CreateProductRequest {
    pub sku: String,
    #[serde(default)]
    pub barcode: String,
    pub name: String,
    pub name_ar: Option<String>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub unit: String,
    pub unit_price_minor: i64,
    #[serde(default)]
    pub cost_price_minor: i64,
    pub tax_bps: Option<i64>,
    pub allow_offline_sale: Option<bool>,
    pub is_public: Option<bool>,
    pub initial_stock: Option<f64>,
}

#[derive(Deserialize)]
pub struct UpdateProductRequest {
    pub expected_version: Option<i64>,
    pub sku: Option<String>,
    pub barcode: Option<String>,
    pub name: Option<String>,
    pub name_ar: Option<String>,
    pub category: Option<String>,
    pub description: Option<String>,
    pub unit: Option<String>,
    pub unit_price_minor: Option<i64>,
    pub cost_price_minor: Option<i64>,
    pub tax_bps: Option<i64>,
    pub allow_offline_sale: Option<bool>,
    pub is_public: Option<bool>,
    pub is_active: Option<bool>,
}

#[derive(Serialize)]
pub struct StockBalanceDto {
    pub product_id: Uuid,
    pub sku: String,
    pub barcode: String,
    pub name: String,
    pub unit: String,
    pub quantity_on_hand: f64,
    pub quantity_reserved: f64,
    pub available_quantity: f64,
    pub updated_at: String,
}

#[derive(Serialize)]
pub struct StockMovementDto {
    pub id: Uuid,
    pub product_id: Uuid,
    pub sku: String,
    pub product_name: String,
    pub delta: f64,
    pub reason: String,
    pub reference_type: String,
    pub reference_id: String,
    pub actor_uid: String,
    pub idempotency_key: String,
    pub created_at: String,
}

#[derive(Deserialize)]
pub struct AdjustStockRequest {
    pub idempotency_key: String,
    pub product_id: Uuid,
    pub delta: f64,
    pub reason: Option<String>,
    pub note: Option<String>,
}

#[derive(Serialize)]
pub struct StockCountLineDto {
    pub id: Uuid,
    pub product_id: Uuid,
    pub snapshot_sku: String,
    pub snapshot_name: String,
    pub expected_quantity: f64,
    pub counted_quantity: Option<f64>,
    pub note: Option<String>,
}

#[derive(Serialize)]
pub struct StockCountDto {
    pub id: Uuid,
    pub count_number: String,
    pub warehouse_id: Uuid,
    pub status: String,
    pub notes: Option<String>,
    pub created_by_uid: String,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub lines: Vec<StockCountLineDto>,
}

#[derive(Deserialize)]
pub struct StartStockCountRequest {
    pub notes: Option<String>,
}

#[derive(Deserialize)]
pub struct RecordStockCountLineRequest {
    pub product_id: Uuid,
    pub counted_quantity: f64,
    pub note: Option<String>,
}

#[derive(Serialize)]
pub struct SupplierDto {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub name: String,
    pub contact_name: String,
    pub phone: String,
    pub email: String,
    pub wilaya: String,
    pub nif: Option<String>,
    pub is_active: bool,
}

#[derive(Deserialize)]
pub struct CreateSupplierRequest {
    pub name: String,
    #[serde(default)]
    pub contact_name: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub wilaya: String,
    pub nif: Option<String>,
}

#[derive(Deserialize)]
pub struct CreatePurchaseOrderLineInput {
    pub product_id: Uuid,
    pub quantity: f64,
    pub unit_cost_minor: i64,
}

#[derive(Deserialize)]
pub struct CreatePurchaseOrderRequest {
    pub supplier_id: Uuid,
    pub note: Option<String>,
    pub lines: Vec<CreatePurchaseOrderLineInput>,
}

#[derive(Deserialize)]
pub struct ReceivePurchaseOrderLineInput {
    pub product_id: Uuid,
    pub quantity: f64,
}

#[derive(Deserialize, Default)]
pub struct ReceivePurchaseOrderRequest {
    pub lines: Option<Vec<ReceivePurchaseOrderLineInput>>,
}

async fn load_org_products(
    executor: impl sqlx::Executor<'_, Database = Postgres>,
    organization_id: Uuid,
) -> Result<Vec<Product>, sqlx::Error> {
    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            String,
            String,
            String,
            String,
            String,
            i64,
            i64,
            i64,
            bool,
            bool,
            i64,
        ),
    >(
        "SELECT id, sku, barcode, name, name_ar, category, description, unit,
                unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale,
                is_public, version
         FROM pos_local_products
         WHERE organization_id = $1 AND is_active = TRUE
         ORDER BY name ASC",
    )
    .bind(organization_id)
    .fetch_all(executor)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| Product {
            id: r.0.to_string(),
            organization_id: organization_id.to_string(),
            sku: r.1,
            barcode: r.2,
            name: r.3,
            name_ar: r.4,
            category: r.5,
            description: r.6,
            unit: r.7,
            unit_price_minor: r.8,
            cost_price_minor: r.9,
            tax_bps: r.10,
            image_url: None,
            image_license_source: None,
            is_exact_photo: false,
            allow_offline_sale: r.11,
            is_public: r.12,
            version: r.13,
        })
        .collect())
}

async fn load_products_with_stock(
    pool: &sqlx::PgPool,
    organization_id: Uuid,
    warehouse_id: Uuid,
    include_inactive: bool,
    search_query: Option<&str>,
) -> Result<Vec<ProductWithStockDto>, sqlx::Error> {
    let pattern = search_query
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let rows = sqlx::query_as::<_, ProductStockRow>(
        "SELECT p.id, p.sku, p.barcode, p.name, p.name_ar, p.category, p.description, p.unit,
                p.unit_price_minor, p.cost_price_minor, p.tax_bps,
                p.allow_offline_sale, p.is_public, p.is_active, p.version,
                COALESCE(b.quantity_on_hand, 0), COALESCE(b.quantity_reserved, 0)
         FROM pos_local_products p
         LEFT JOIN pos_local_stock_balances b
           ON b.organization_id = p.organization_id
          AND b.warehouse_id = $2
          AND b.product_id = p.id
         WHERE p.organization_id = $1
           AND ($3 OR p.is_active = TRUE)
           AND ($4::text IS NULL
                OR lower(p.name) LIKE $4
                OR lower(p.sku) LIKE $4
                OR lower(p.barcode) LIKE $4
                OR lower(p.category) LIKE $4)
         ORDER BY p.name ASC",
    )
    .bind(organization_id)
    .bind(warehouse_id)
    .bind(include_inactive)
    .bind(pattern)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let available = ((r.quantity_on_hand - r.quantity_reserved) * 1000.0).round() / 1000.0;
            ProductWithStockDto {
                id: r.id,
                organization_id,
                sku: r.sku,
                barcode: r.barcode,
                name: r.name,
                name_ar: r.name_ar,
                category: r.category,
                description: r.description,
                unit: r.unit,
                unit_price_minor: r.unit_price_minor,
                cost_price_minor: r.cost_price_minor,
                tax_bps: r.tax_bps,
                allow_offline_sale: r.allow_offline_sale,
                is_public: r.is_public,
                is_active: r.is_active,
                version: r.version,
                quantity_on_hand: r.quantity_on_hand,
                quantity_reserved: r.quantity_reserved,
                available_quantity: available.max(0.0),
            }
        })
        .collect())
}

pub async fn list_products(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Query(query): Query<ProductSearchQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::PosAccess,
            Permission::ProductsManage,
            Permission::StockAdjust,
            Permission::OrdersView,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    match load_products_with_stock(
        &state.pool,
        scope.organization_id,
        scope.default_warehouse_id,
        query.include_inactive.unwrap_or(false),
        query.q.as_deref(),
    )
    .await
    {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Catalogue local indisponible : {error}"),
        ),
    }
}

pub async fn scan_product(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Query(query): Query<ScanQuery>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::PosAccess, Permission::ProductsManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(all_with_stock) = load_products_with_stock(
        &state.pool,
        scope.organization_id,
        scope.default_warehouse_id,
        false,
        None,
    )
    .await
    else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "Lecture catalogue impossible.",
        );
    };

    let domain_products: Vec<Product> = all_with_stock
        .iter()
        .map(|p| Product {
            id: p.id.to_string(),
            organization_id: p.organization_id.to_string(),
            sku: p.sku.clone(),
            barcode: p.barcode.clone(),
            name: p.name.clone(),
            name_ar: p.name_ar.clone(),
            category: p.category.clone(),
            description: p.description.clone(),
            unit: p.unit.clone(),
            unit_price_minor: p.unit_price_minor,
            cost_price_minor: p.cost_price_minor,
            tax_bps: p.tax_bps,
            image_url: None,
            image_license_source: None,
            is_exact_photo: false,
            allow_offline_sale: p.allow_offline_sale,
            is_public: p.is_public,
            version: p.version,
        })
        .collect();

    let matched = resolve_product_from_scan(&domain_products, &query.code).and_then(|found| {
        all_with_stock
            .into_iter()
            .find(|p| p.id.to_string() == found.id)
    });

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "found": matched.is_some(),
            "product": matched,
        })),
    )
        .into_response()
}

pub async fn create_product(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CreateProductRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::ProductsManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let existing_products = match load_org_products(&mut *tx, scope.organization_id).await {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Chargement catalogue impossible : {error}"),
            );
        }
    };

    let product_uuid = Uuid::new_v4();
    let now_iso = format!("unix:{}", unix_seconds_now());

    let created = match create_product_record(CreateProductInput {
        id: product_uuid.to_string(),
        organization_id: scope.organization_id.to_string(),
        warehouse_id: scope.default_warehouse_id.to_string(),
        sku: input.sku,
        barcode: input.barcode,
        name: input.name,
        name_ar: input.name_ar,
        category: input.category,
        description: input.description,
        unit: input.unit,
        unit_price_minor: input.unit_price_minor,
        cost_price_minor: input.cost_price_minor,
        tax_bps: input.tax_bps,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: input.allow_offline_sale.unwrap_or(true),
        is_public: input.is_public.unwrap_or(true),
        initial_stock: input.initial_stock,
        existing_products,
        actor: scope.member.clone(),
        now_iso,
    }) {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_products (
            id, organization_id, sku, barcode, name, name_ar, category, description,
            unit, unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale,
            is_public, is_active, version
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, TRUE, 1)",
    )
    .bind(product_uuid)
    .bind(scope.organization_id)
    .bind(&created.product.sku)
    .bind(&created.product.barcode)
    .bind(&created.product.name)
    .bind(&created.product.name_ar)
    .bind(&created.product.category)
    .bind(&created.product.description)
    .bind(&created.product.unit)
    .bind(created.product.unit_price_minor)
    .bind(created.product.cost_price_minor)
    .bind(created.product.tax_bps)
    .bind(created.product.allow_offline_sale)
    .bind(created.product.is_public)
    .execute(&mut *tx)
    .await
    {
        return match error {
            sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
                json_error(
                    StatusCode::CONFLICT,
                    "ERR_DUPLICATE_SKU",
                    "Ce SKU ou code-barres est déjà utilisé dans l'organisation.",
                )
            }
            other => json_error(
                StatusCode::BAD_REQUEST,
                "product_create_failed",
                &format!("Création article impossible : {other}"),
            ),
        };
    }

    let initial_qty = created
        .initial_movement
        .as_ref()
        .map(|m| m.delta)
        .unwrap_or(0.0);
    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
         VALUES ($1, $2, $3, $4, 0)
         ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .bind(product_uuid)
    .bind(initial_qty)
    .execute(&mut *tx)
    .await
    {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "stock_init_balance_failed", &format!("Création du solde initial impossible : {error}"));
    }

    if let Some(mov) = &created.initial_movement {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, 'purchase_receipt', 'manual', $6, $7, $8, $9)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(scope.default_warehouse_id)
        .bind(product_uuid)
        .bind(mov.delta)
        .bind(&mov.reference_id)
        .bind(actor.user_id)
        .bind(&mov.actor_uid)
        .bind(&mov.idempotency_key)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "stock_init_failed",
                &format!("Initialisation stock impossible : {error}"),
            );
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "product.created",
        "product",
        Some(product_uuid),
        serde_json::json!({
            "sku": created.product.sku,
            "name": created.product.name,
            "unit_price_minor": created.product.unit_price_minor,
            "initial_stock": initial_qty,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "product_create_audit_failed",
            &format!("Journalisation de la création article impossible : {error}"),
        );
    }

    let product_payload = match serde_json::to_value(&created.product) {
        Ok(payload) => payload,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "product_create_serialization_failed",
                &format!("Sérialisation article impossible : {error}"),
            )
        }
    };
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "product",
        product_uuid,
        "product.created",
        product_payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "product_create_outbox_failed",
            &format!("Mise en file de synchronisation article impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "product_commit_failed",
            &format!("Validation création article impossible : {error}"),
        );
    }

    (
        StatusCode::CREATED,
        Json(ProductWithStockDto {
            id: product_uuid,
            organization_id: scope.organization_id,
            sku: created.product.sku,
            barcode: created.product.barcode,
            name: created.product.name,
            name_ar: created.product.name_ar,
            category: created.product.category,
            description: created.product.description,
            unit: created.product.unit,
            unit_price_minor: created.product.unit_price_minor,
            cost_price_minor: created.product.cost_price_minor,
            tax_bps: created.product.tax_bps,
            allow_offline_sale: created.product.allow_offline_sale,
            is_public: created.product.is_public,
            is_active: true,
            version: created.product.version,
            quantity_on_hand: initial_qty,
            quantity_reserved: 0.0,
            available_quantity: initial_qty,
        }),
    )
        .into_response()
}

pub async fn update_product(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_product_id)): Path<(String, String)>,
    Json(input): Json<UpdateProductRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::ProductsManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let Ok(product_id) = Uuid::from_str(&raw_product_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_product_id",
            "Identifiant produit invalide.",
        );
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let row = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            String,
            String,
            String,
            String,
            String,
            i64,
            i64,
            i64,
            bool,
            bool,
            bool,
            i64,
        ),
    >(
        "SELECT id, sku, barcode, name, name_ar, category, description, unit,
                unit_price_minor, cost_price_minor, tax_bps,
                allow_offline_sale, is_public, is_active, version
         FROM pos_local_products
         WHERE organization_id = $1 AND id = $2
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(product_id)
    .fetch_optional(&mut *tx)
    .await;

    let Some(existing_row) = (match row {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture article impossible : {error}"),
            );
        }
    }) else {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_NOT_FOUND",
            "Article introuvable.",
        );
    };

    if let Some(expected_version) = input.expected_version {
        if existing_row.14 != expected_version {
            return json_error(
                StatusCode::CONFLICT,
                "ERR_VERSION_CONFLICT",
                &format!(
                    "Conflit de version : version actuelle {}, attendue {}.",
                    existing_row.14, expected_version
                ),
            );
        }
    }

    let existing_domain = Product {
        id: existing_row.0.to_string(),
        organization_id: scope.organization_id.to_string(),
        sku: existing_row.1,
        barcode: existing_row.2,
        name: existing_row.3,
        name_ar: existing_row.4,
        category: existing_row.5,
        description: existing_row.6,
        unit: existing_row.7,
        unit_price_minor: existing_row.8,
        cost_price_minor: existing_row.9,
        tax_bps: existing_row.10,
        image_url: None,
        image_license_source: None,
        is_exact_photo: false,
        allow_offline_sale: existing_row.11,
        is_public: existing_row.12,
        version: existing_row.14,
    };

    let all_products = match load_org_products(&mut *tx, scope.organization_id).await {
        Ok(products) => products,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "product_catalog_unavailable",
                &format!("Lecture du catalogue impossible : {error}"),
            )
        }
    };

    let updated = match update_product_record(UpdateProductInput {
        existing: existing_domain,
        patch: ProductPatch {
            sku: input.sku,
            barcode: input.barcode,
            name: input.name,
            name_ar: input.name_ar,
            category: input.category,
            description: input.description,
            unit: input.unit,
            unit_price_minor: input.unit_price_minor,
            cost_price_minor: input.cost_price_minor,
            tax_bps: input.tax_bps,
            image_url: None,
            image_license_source: None,
            is_exact_photo: None,
            allow_offline_sale: input.allow_offline_sale,
            is_public: input.is_public,
        },
        all_products,
        actor: scope.member.clone(),
        now_iso: format!("unix:{}", unix_seconds_now()),
    }) {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    let next_active = input.is_active.unwrap_or(existing_row.13);
    if let Err(error) = sqlx::query(
        "UPDATE pos_local_products
         SET sku = $3,
             barcode = $4,
             name = $5,
             name_ar = $6,
             category = $7,
             description = $8,
             unit = $9,
             unit_price_minor = $10,
             cost_price_minor = $11,
             tax_bps = $12,
             allow_offline_sale = $13,
             is_public = $14,
             is_active = $15,
             version = $16,
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(product_id)
    .bind(&updated.product.sku)
    .bind(&updated.product.barcode)
    .bind(&updated.product.name)
    .bind(&updated.product.name_ar)
    .bind(&updated.product.category)
    .bind(&updated.product.description)
    .bind(&updated.product.unit)
    .bind(updated.product.unit_price_minor)
    .bind(updated.product.cost_price_minor)
    .bind(updated.product.tax_bps)
    .bind(updated.product.allow_offline_sale)
    .bind(updated.product.is_public)
    .bind(next_active)
    .bind(updated.product.version)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::BAD_REQUEST,
            "product_update_failed",
            &format!("Mise à jour article impossible : {error}"),
        );
    }

    let balance = sqlx::query_as::<_, (f64, f64)>(
        "SELECT quantity_on_hand, quantity_reserved
         FROM pos_local_stock_balances
         WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .bind(product_id)
    .fetch_optional(&mut *tx)
    .await;
    let (on_hand, reserved) = match balance {
        Ok(Some(balance)) => balance,
        Ok(None) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "product_stock_balance_missing",
                "Solde de stock absent après mise à jour article.",
            )
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "product_stock_balance_unavailable",
                &format!("Lecture du stock après mise à jour impossible : {error}"),
            )
        }
    };

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "product.updated",
        "product",
        Some(product_id),
        serde_json::json!({
            "sku": updated.product.sku,
            "version": updated.product.version,
            "unit_price_minor": updated.product.unit_price_minor,
            "is_active": next_active,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "product_update_audit_failed",
            &format!("Journalisation de la mise à jour article impossible : {error}"),
        );
    }

    let product_payload = match serde_json::to_value(&updated.product) {
        Ok(payload) => payload,
        Err(error) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "product_update_serialization_failed",
                &format!("Sérialisation article impossible : {error}"),
            )
        }
    };
    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "product",
        product_id,
        "product.updated",
        product_payload,
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "product_update_outbox_failed",
            &format!("Mise en file de synchronisation article impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "product_commit_failed",
            &format!("Validation mise à jour impossible : {error}"),
        );
    }

    (
        StatusCode::OK,
        Json(ProductWithStockDto {
            id: product_id,
            organization_id: scope.organization_id,
            sku: updated.product.sku,
            barcode: updated.product.barcode,
            name: updated.product.name,
            name_ar: updated.product.name_ar,
            category: updated.product.category,
            description: updated.product.description,
            unit: updated.product.unit,
            unit_price_minor: updated.product.unit_price_minor,
            cost_price_minor: updated.product.cost_price_minor,
            tax_bps: updated.product.tax_bps,
            allow_offline_sale: updated.product.allow_offline_sale,
            is_public: updated.product.is_public,
            is_active: next_active,
            version: updated.product.version,
            quantity_on_hand: on_hand,
            quantity_reserved: reserved,
            available_quantity: (on_hand - reserved).max(0.0),
        }),
    )
        .into_response()
}

pub async fn list_stock(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::PosAccess,
            Permission::StockAdjust,
            Permission::ProductsManage,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let count_in_progress = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pos_local_stock_counts
            WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
        )",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .fetch_one(&state.pool)
    .await;
    let count_in_progress = match count_in_progress {
        Ok(in_progress) => in_progress,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_check_failed",
                &format!("Vérification inventaire impossible : {error}"),
            )
        }
    };

    let balance_rows = sqlx::query_as::<_, (Uuid, String, String, String, String, f64, f64, String)>(
        "SELECT p.id, p.sku, p.barcode, p.name, p.unit,
                COALESCE(b.quantity_on_hand, 0),
                COALESCE(b.quantity_reserved, 0),
                COALESCE(to_char(b.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), '')
         FROM pos_local_products p
         LEFT JOIN pos_local_stock_balances b
           ON b.organization_id = p.organization_id
          AND b.warehouse_id = $2
          AND b.product_id = p.id
         WHERE p.organization_id = $1 AND p.is_active = TRUE
         ORDER BY p.name ASC",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .fetch_all(&state.pool)
    .await;

    let balances: Vec<StockBalanceDto> = match balance_rows {
        Ok(rows) => rows
            .into_iter()
            .map(|r| StockBalanceDto {
                product_id: r.0,
                sku: r.1,
                barcode: r.2,
                name: r.3,
                unit: r.4,
                quantity_on_hand: r.5,
                quantity_reserved: r.6,
                available_quantity: ((r.5 - r.6) * 1000.0).round() / 1000.0,
                updated_at: r.7,
            })
            .collect(),
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Soldes de stock indisponibles : {error}"),
            );
        }
    };

    let movement_rows = sqlx::query_as::<
        _,
        (
            Uuid,
            Uuid,
            String,
            String,
            f64,
            String,
            String,
            String,
            String,
            String,
            String,
        ),
    >(
        "SELECT m.id, m.product_id, p.sku, p.name, m.delta, m.reason, m.reference_type,
                m.reference_id, m.actor_uid, m.idempotency_key,
                to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_stock_movements m
         JOIN pos_local_products p
           ON p.organization_id = m.organization_id AND p.id = m.product_id
         WHERE m.organization_id = $1 AND m.warehouse_id = $2
         ORDER BY m.created_at DESC
         LIMIT 100",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .fetch_all(&state.pool)
    .await;
    let movement_rows = match movement_rows {
        Ok(rows) => rows,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_movements_unavailable",
                &format!("Historique des mouvements de stock indisponible : {error}"),
            )
        }
    };

    let movements: Vec<StockMovementDto> = movement_rows
        .into_iter()
        .map(|r| StockMovementDto {
            id: r.0,
            product_id: r.1,
            sku: r.2,
            product_name: r.3,
            delta: r.4,
            reason: r.5,
            reference_type: r.6,
            reference_id: r.7,
            actor_uid: r.8,
            idempotency_key: r.9,
            created_at: r.10,
        })
        .collect();

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "warehouse_id": scope.default_warehouse_id,
            "stock_count_in_progress": count_in_progress,
            "balances": balances,
            "movements": movements,
        })),
    )
        .into_response()
}

pub async fn adjust_stock(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<AdjustStockRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let idempotency_key = input.idempotency_key.trim().to_string();
    if !(4..=240).contains(&idempotency_key.len()) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_idempotency_key",
            "Clé d'idempotence requise (4 à 240 caractères).",
        );
    }
    if !input.delta.is_finite() || input.delta == 0.0 {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_INVALID_DELTA",
            "La variation de stock doit être non nulle.",
        );
    }
    let reason = match input.reason.as_deref() {
        Some("purchase_receipt") => "purchase_receipt",
        Some("return_restock") => "return_restock",
        Some("transfer") => "transfer",
        _ => "adjustment",
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    if let Err(error) = sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 3))")
        .bind(format!("{}:{}", scope.organization_id, idempotency_key))
        .execute(&mut *tx)
        .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_idempotency_lock_failed",
            &format!("Verrou d'idempotence du stock indisponible : {error}"),
        );
    }

    let existing = sqlx::query_as::<_, (Uuid, Uuid, f64)>(
        "SELECT id, product_id, delta FROM pos_local_stock_movements
         WHERE organization_id = $1 AND idempotency_key = $2",
    )
    .bind(scope.organization_id)
    .bind(&idempotency_key)
    .fetch_optional(&mut *tx)
    .await;
    let existing = match existing {
        Ok(existing) => existing,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_idempotency_check_failed",
                &format!("Vérification d'idempotence du stock impossible : {error}"),
            )
        }
    };

    if let Some((mov_id, existing_pid, existing_delta)) = existing {
        if existing_pid != input.product_id || (existing_delta - input.delta).abs() > 0.0001 {
            return json_error(
                StatusCode::CONFLICT,
                "ERR_IDEMPOTENCY_CONFLICT",
                "Conflit d'idempotence sur l'ajustement de stock.",
            );
        }
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "replayed": true,
                "movement_id": mov_id,
            })),
        )
            .into_response();
    }

    let count_in_progress = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pos_local_stock_counts
            WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
        )",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .fetch_one(&mut *tx)
    .await;
    let count_in_progress = match count_in_progress {
        Ok(in_progress) => in_progress,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_check_failed",
                &format!("Vérification de l'inventaire impossible : {error}"),
            )
        }
    };

    if count_in_progress {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_STOCK_COUNT_IN_PROGRESS",
            "Un inventaire est en cours sur cet entrepôt ; finalisez ou annulez l'inventaire d'abord.",
        );
    }

    let product_exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM pos_local_products WHERE organization_id = $1 AND id = $2)",
    )
    .bind(scope.organization_id)
    .bind(input.product_id)
    .fetch_one(&mut *tx)
    .await;
    let product_exists = match product_exists {
        Ok(exists) => exists,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_product_check_failed",
                &format!("Vérification produit impossible : {error}"),
            )
        }
    };

    if !product_exists {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_PRODUCT_NOT_FOUND",
            "Article introuvable.",
        );
    }

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
         VALUES ($1, $2, $3, 0, 0)
         ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .bind(input.product_id)
    .execute(&mut *tx)
    .await
    {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "stock_balance_prepare_failed", &format!("Préparation du solde de stock impossible : {error}"));
    }

    let (on_hand, reserved) = match sqlx::query_as::<_, (f64, f64)>(
        "SELECT quantity_on_hand, quantity_reserved
         FROM pos_local_stock_balances
         WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .bind(input.product_id)
    .fetch_one(&mut *tx)
    .await
    {
        Ok(balance) => balance,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_balance_lock_failed",
                &format!("Lecture/verrouillage du solde impossible : {error}"),
            )
        }
    };

    let next_on_hand = ((on_hand + input.delta) * 1000.0).round() / 1000.0;
    if next_on_hand < reserved {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_INSUFFICIENT_STOCK",
            &format!(
                "Impossible de réduire sous le stock réservé (physique actuel : {on_hand}, réservé : {reserved})."
            ),
        );
    }

    let movement_id = Uuid::new_v4();
    let reference_id = input
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("manual-adjustment")
        .to_string();

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_stock_movements (
            id, organization_id, warehouse_id, product_id, delta, reason,
            reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
         ) VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, $8, $9, $10)",
    )
    .bind(movement_id)
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .bind(input.product_id)
    .bind(input.delta)
    .bind(reason)
    .bind(&reference_id)
    .bind(actor.user_id)
    .bind(actor.user_id.to_string())
    .bind(&idempotency_key)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "stock_adjust_failed",
            &format!("Mouvement de stock impossible : {error}"),
        );
    }

    let balance_update = sqlx::query(
        "UPDATE pos_local_stock_balances
         SET quantity_on_hand = $4, updated_at = now()
         WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .bind(input.product_id)
    .bind(next_on_hand)
    .execute(&mut *tx)
    .await;
    match balance_update {
        Ok(result) if result.rows_affected() == 1 => {}
        Ok(_) => {
            return json_error(
                StatusCode::CONFLICT,
                "stock_balance_missing",
                "Solde de stock introuvable pendant l'ajustement.",
            )
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_balance_update_failed",
                &format!("Mise à jour du solde impossible : {error}"),
            )
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "stock.adjusted",
        "stock_movement",
        Some(movement_id),
        serde_json::json!({
            "product_id": input.product_id,
            "delta": input.delta,
            "new_on_hand": next_on_hand,
            "reason": reason,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_audit_failed",
            &format!("Journalisation de l'ajustement impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "stock_movement",
        movement_id,
        "stock.adjusted",
        serde_json::json!({
            "id": movement_id,
            "warehouse_id": scope.default_warehouse_id,
            "product_id": input.product_id,
            "delta": input.delta,
            "reason": reason,
            "idempotency_key": idempotency_key,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_outbox_failed",
            &format!("Mise en file de synchronisation du stock impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_commit_failed",
            &format!("Validation ajustement impossible : {error}"),
        );
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "replayed": false,
            "movement_id": movement_id,
            "quantity_on_hand": next_on_hand,
        })),
    )
        .into_response()
}

pub async fn list_stock_counts(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StockAdjust, Permission::ProductsManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let rows = sqlx::query_as::<_, (Uuid, String, Uuid, String, Option<String>, String, String, Option<String>)>(
        "SELECT id, count_number, warehouse_id, status, notes, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN completed_at IS NULL THEN NULL
                     ELSE to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END
         FROM pos_local_stock_counts
         WHERE organization_id = $1 AND store_id = $2
         ORDER BY created_at DESC
         LIMIT 25",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .fetch_all(&state.pool)
    .await;

    let Ok(count_rows) = rows else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "Inventaires indisponibles.",
        );
    };

    let mut result = Vec::with_capacity(count_rows.len());
    for r in count_rows {
        let lines = sqlx::query_as::<_, (Uuid, Uuid, String, String, f64, Option<f64>, Option<String>)>(
            "SELECT id, product_id, snapshot_sku, snapshot_name, expected_quantity, counted_quantity, note
             FROM pos_local_stock_count_lines
             WHERE organization_id = $1 AND stock_count_id = $2
             ORDER BY snapshot_name ASC",
        )
        .bind(scope.organization_id)
        .bind(r.0)
        .fetch_all(&state.pool)
        .await;
        let lines = match lines {
            Ok(lines) => lines,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "stock_count_lines_unavailable",
                    &format!("Détails de l'inventaire indisponibles : {error}"),
                )
            }
        };
        let lines = lines
            .into_iter()
            .map(|l| StockCountLineDto {
                id: l.0,
                product_id: l.1,
                snapshot_sku: l.2,
                snapshot_name: l.3,
                expected_quantity: l.4,
                counted_quantity: l.5,
                note: l.6,
            })
            .collect();

        result.push(StockCountDto {
            id: r.0,
            count_number: r.1,
            warehouse_id: r.2,
            status: r.3,
            notes: r.4,
            created_by_uid: r.5,
            created_at: r.6,
            completed_at: r.7,
            lines,
        });
    }

    (StatusCode::OK, Json(result)).into_response()
}

pub async fn start_stock_count(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<StartStockCountRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let count_id = Uuid::new_v4();
    let now_secs = unix_seconds_now();
    let short_suffix: String = count_id.to_string().chars().take(6).collect();
    let count_number = format!("INV-{}-{}", now_secs, short_suffix.to_ascii_uppercase());

    let insert_res = sqlx::query(
        "INSERT INTO pos_local_stock_counts (
            id, count_number, organization_id, store_id, warehouse_id, status, notes,
            created_by_user_id, created_by_uid
         ) VALUES ($1, $2, $3, $4, $5, 'in_progress', $6, $7, $8)",
    )
    .bind(count_id)
    .bind(&count_number)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(scope.default_warehouse_id)
    .bind(
        input
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(actor.user_id)
    .bind(actor.user_id.to_string())
    .execute(&mut *tx)
    .await;

    if let Err(error) = insert_res {
        return match error {
            sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
                json_error(
                    StatusCode::CONFLICT,
                    "ERR_STOCK_COUNT_IN_PROGRESS",
                    "Un inventaire est déjà en cours sur cet entrepôt.",
                )
            }
            other => json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "stock_count_start_failed",
                &format!("Ouverture d'inventaire impossible : {other}"),
            ),
        };
    }

    let snapshot_products = sqlx::query_as::<_, (Uuid, String, String, f64)>(
        "SELECT p.id, p.sku, p.name, COALESCE(b.quantity_on_hand, 0)
         FROM pos_local_products p
         LEFT JOIN pos_local_stock_balances b
           ON b.organization_id = p.organization_id
          AND b.warehouse_id = $2
          AND b.product_id = p.id
         WHERE p.organization_id = $1 AND p.is_active = TRUE
         ORDER BY p.name ASC",
    )
    .bind(scope.organization_id)
    .bind(scope.default_warehouse_id)
    .fetch_all(&mut *tx)
    .await;
    let snapshot_products = match snapshot_products {
        Ok(products) => products,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_snapshot_failed",
                &format!("Création du relevé initial impossible : {error}"),
            )
        }
    };

    for (pid, sku, name, expected_qty) in snapshot_products {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_count_lines (
                id, organization_id, stock_count_id, product_id, snapshot_sku,
                snapshot_name, expected_quantity
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(count_id)
        .bind(pid)
        .bind(&sku)
        .bind(&name)
        .bind(expected_qty)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_line_persist_failed",
                &format!("Enregistrement d'une ligne d'inventaire impossible : {error}"),
            );
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "stock_count.started",
        "stock_count",
        Some(count_id),
        serde_json::json!({ "count_number": count_number }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_count_audit_failed",
            &format!("Journalisation de l'ouverture d'inventaire impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_count_commit_failed",
            &format!("Validation ouverture inventaire impossible : {error}"),
        );
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({
            "id": count_id,
            "count_number": count_number,
            "status": "in_progress",
        })),
    )
        .into_response()
}

pub async fn record_stock_count_line(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_count_id)): Path<(String, String)>,
    Json(input): Json<RecordStockCountLineRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(count_id) = Uuid::from_str(&raw_count_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_count_id",
            "Identifiant inventaire invalide.",
        );
    };
    if !input.counted_quantity.is_finite() || input.counted_quantity < 0.0 {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_quantity",
            "Quantité comptée invalide.",
        );
    }

    let updated = sqlx::query(
        "UPDATE pos_local_stock_count_lines l
         SET counted_quantity = $4, note = $5
         FROM pos_local_stock_counts c
         WHERE l.organization_id = c.organization_id
           AND l.stock_count_id = c.id
           AND c.organization_id = $1
           AND c.store_id = $2
           AND c.id = $3
           AND c.status = 'in_progress'
           AND l.product_id = $6",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(count_id)
    .bind(input.counted_quantity)
    .bind(
        input
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(input.product_id)
    .execute(&state.pool)
    .await;

    match updated {
        Ok(res) if res.rows_affected() > 0 => (
            StatusCode::OK,
            Json(serde_json::json!({
                "updated": true,
                "product_id": input.product_id,
                "counted_quantity": input.counted_quantity,
            })),
        )
            .into_response(),
        Ok(_) => json_error(
            StatusCode::NOT_FOUND,
            "stock_count_line_not_found",
            "Ligne d'inventaire introuvable ou inventaire non actif.",
        ),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Enregistrement comptage impossible : {error}"),
        ),
    }
}

pub async fn finalize_stock_count(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_count_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(count_id) = Uuid::from_str(&raw_count_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_count_id",
            "Identifiant inventaire invalide.",
        );
    };

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let count_row = sqlx::query_as::<_, (Uuid, String, String)>(
        "SELECT warehouse_id, count_number, status
         FROM pos_local_stock_counts
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(count_id)
    .fetch_optional(&mut *tx)
    .await;

    let Some((warehouse_id, count_number, status)) = (match count_row {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture inventaire impossible : {error}"),
            );
        }
    }) else {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_NOT_FOUND",
            "Inventaire introuvable.",
        );
    };

    if status != "in_progress" {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_STOCK_COUNT_ALREADY_CLOSED",
            "Cet inventaire est déjà clôturé ou annulé.",
        );
    }

    let lines = sqlx::query_as::<_, (Uuid, Option<f64>)>(
        "SELECT product_id, counted_quantity
         FROM pos_local_stock_count_lines
         WHERE organization_id = $1 AND stock_count_id = $2
         ORDER BY product_id ASC",
    )
    .bind(scope.organization_id)
    .bind(count_id)
    .fetch_all(&mut *tx)
    .await;
    let lines = match lines {
        Ok(lines) => lines,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_lines_unavailable",
                &format!("Lignes d'inventaire indisponibles : {error}"),
            )
        }
    };

    let mut adjustments = 0_usize;
    for (pid, counted_opt) in lines {
        let Some(counted) = counted_opt else {
            continue;
        };
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, 0, 0)
             ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
        )
        .bind(scope.organization_id)
        .bind(warehouse_id)
        .bind(pid)
        .execute(&mut *tx)
        .await {
            return json_error(StatusCode::SERVICE_UNAVAILABLE, "stock_count_balance_prepare_failed", &format!("Préparation du stock pendant inventaire impossible : {error}"));
        }

        let balance = sqlx::query_as::<_, (f64, f64)>(
            "SELECT quantity_on_hand, quantity_reserved
             FROM pos_local_stock_balances
             WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3
             FOR UPDATE",
        )
        .bind(scope.organization_id)
        .bind(warehouse_id)
        .bind(pid)
        .fetch_one(&mut *tx)
        .await;
        let (current_on_hand, reserved) = match balance {
            Ok(balance) => balance,
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "stock_count_balance_lock_failed",
                    &format!("Lecture du solde pendant inventaire impossible : {error}"),
                )
            }
        };

        if counted < reserved {
            return json_error(
                StatusCode::CONFLICT,
                "ERR_INSUFFICIENT_STOCK",
                "Une quantité comptée est inférieure au stock réservé sur commande.",
            );
        }
        let delta = ((counted - current_on_hand) * 1000.0).round() / 1000.0;
        if delta.abs() > 0.0001 {
            adjustments += 1;
            if let Err(error) = sqlx::query(
                "INSERT INTO pos_local_stock_movements (
                    id, organization_id, warehouse_id, product_id, delta, reason,
                    reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
                 ) VALUES ($1, $2, $3, $4, $5, 'adjustment', 'stock_count', $6, $7, $8, $9)",
            )
            .bind(Uuid::new_v4())
            .bind(scope.organization_id)
            .bind(warehouse_id)
            .bind(pid)
            .bind(delta)
            .bind(&count_number)
            .bind(actor.user_id)
            .bind(actor.user_id.to_string())
            .bind(format!("cnt-{count_id}-{pid}"))
            .execute(&mut *tx)
            .await
            {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "stock_count_movement_failed",
                    &format!("Mouvement d'inventaire impossible : {error}"),
                );
            }

            if let Err(error) = sqlx::query(
                "UPDATE pos_local_stock_balances
                 SET quantity_on_hand = $4, updated_at = now()
                 WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
            )
            .bind(scope.organization_id)
            .bind(warehouse_id)
            .bind(pid)
            .bind(counted)
            .execute(&mut *tx)
            .await
            {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "stock_count_balance_update_failed",
                    &format!("Mise à jour du solde après inventaire impossible : {error}"),
                );
            }
        }
    }

    let count_update = sqlx::query(
        "UPDATE pos_local_stock_counts
         SET status = 'completed', completed_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(count_id)
    .execute(&mut *tx)
    .await;
    match count_update {
        Ok(result) if result.rows_affected() == 1 => {}
        Ok(_) => {
            return json_error(
                StatusCode::CONFLICT,
                "stock_count_completion_conflict",
                "L'inventaire a changé avant sa finalisation.",
            )
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_completion_failed",
                &format!("Finalisation de l'inventaire impossible : {error}"),
            )
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "stock_count.completed",
        "stock_count",
        Some(count_id),
        serde_json::json!({
            "count_number": count_number,
            "adjustments": adjustments,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_count_audit_failed",
            &format!("Journalisation de la finalisation inventaire impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "stock_movement",
        count_id,
        "stock_count.completed",
        serde_json::json!({
            "count_id": count_id,
            "count_number": count_number,
            "adjustments": adjustments,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_count_outbox_failed",
            &format!("Mise en file de synchronisation de l'inventaire impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "stock_count_commit_failed",
            &format!("Finalisation inventaire impossible : {error}"),
        );
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "completed",
            "count_number": count_number,
            "adjustments": adjustments,
        })),
    )
        .into_response()
}

pub async fn cancel_stock_count(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path((raw_store_id, raw_count_id)): Path<(String, String)>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(count_id) = Uuid::from_str(&raw_count_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_count_id",
            "Identifiant inventaire invalide.",
        );
    };

    let res = sqlx::query(
        "UPDATE pos_local_stock_counts
         SET status = 'cancelled', cancelled_at = now()
         WHERE organization_id = $1 AND store_id = $2 AND id = $3 AND status = 'in_progress'",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(count_id)
    .execute(&state.pool)
    .await;

    match res {
        Ok(done) if done.rows_affected() > 0 => (
            StatusCode::OK,
            Json(serde_json::json!({ "status": "cancelled" })),
        )
            .into_response(),
        Ok(_) => json_error(
            StatusCode::NOT_FOUND,
            "ERR_NOT_FOUND",
            "Inventaire actif introuvable.",
        ),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Annulation inventaire impossible : {error}"),
        ),
    }
}

pub async fn list_suppliers(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[
            Permission::SuppliersManage,
            Permission::StockAdjust,
            Permission::ProductsManage,
        ],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            bool,
        ),
    >(
        "SELECT id, name, contact_name, phone, email, wilaya, nif, is_active
         FROM pos_local_suppliers
         WHERE organization_id = $1
         ORDER BY name ASC",
    )
    .bind(scope.organization_id)
    .fetch_all(&state.pool)
    .await;

    match rows {
        Ok(list) => (
            StatusCode::OK,
            Json(
                list.into_iter()
                    .map(|r| SupplierDto {
                        id: r.0,
                        organization_id: scope.organization_id,
                        name: r.1,
                        contact_name: r.2,
                        phone: r.3,
                        email: r.4,
                        wilaya: r.5,
                        nif: r.6,
                        is_active: r.7,
                    })
                    .collect::<Vec<_>>(),
            ),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Fournisseurs indisponibles : {error}"),
        ),
    }
}

pub async fn create_supplier(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CreateSupplierRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SuppliersManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Le nom du fournisseur est obligatoire.",
        );
    }

    let supplier_id = Uuid::new_v4();
    let nif = input
        .nif
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let insert = sqlx::query(
        "INSERT INTO pos_local_suppliers (
            id, organization_id, name, contact_name, phone, email, wilaya, nif, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)",
    )
    .bind(supplier_id)
    .bind(scope.organization_id)
    .bind(&name)
    .bind(input.contact_name.trim())
    .bind(input.phone.trim())
    .bind(input.email.trim())
    .bind(input.wilaya.trim())
    .bind(&nif)
    .execute(&state.pool)
    .await;

    match insert {
        Ok(_) => (
            StatusCode::CREATED,
            Json(SupplierDto {
                id: supplier_id,
                organization_id: scope.organization_id,
                name,
                contact_name: input.contact_name.trim().to_string(),
                phone: input.phone.trim().to_string(),
                email: input.email.trim().to_string(),
                wilaya: input.wilaya.trim().to_string(),
                nif,
                is_active: true,
            }),
        )
            .into_response(),
        Err(error) => json_error(
            StatusCode::BAD_REQUEST,
            "supplier_create_failed",
            &format!("Création fournisseur impossible : {error}"),
        ),
    }
}

async fn load_purchase_orders(
    pool: &sqlx::PgPool,
    organization_id: Uuid,
    store_id: Uuid,
) -> Result<Vec<PurchaseOrder>, sqlx::Error> {
    let rows = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            String,
            String,
            Option<String>,
            Option<String>,
        ),
    >(
        "SELECT id, po_number, store_id, warehouse_id, supplier_id, supplier_name, status,
                total_cost_minor, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                CASE WHEN received_at IS NULL THEN NULL
                     ELSE to_char(received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') END,
                note
         FROM pos_local_purchase_orders
         WHERE organization_id = $1 AND store_id = $2
         ORDER BY created_at DESC
         LIMIT 50",
    )
    .bind(organization_id)
    .bind(store_id)
    .fetch_all(pool)
    .await?;

    let mut result = Vec::with_capacity(rows.len());
    for r in rows {
        let lines = sqlx::query_as::<_, (Uuid, Uuid, String, String, f64, f64, i64)>(
            "SELECT id, product_id, snapshot_name, snapshot_sku, quantity, received_quantity, unit_cost_minor
             FROM pos_local_purchase_order_lines
             WHERE organization_id = $1 AND purchase_order_id = $2",
        )
        .bind(organization_id)
        .bind(r.0)
        .fetch_all(pool)
        .await?;
        let lines = lines
            .into_iter()
            .map(|l| PurchaseOrderLine {
                id: Some(l.0.to_string()),
                variant_id: None,
                product_id: l.1.to_string(),
                snapshot_name: l.2,
                snapshot_sku: l.3,
                quantity: l.4,
                received_quantity: Some(l.5),
                unit_cost_minor: l.6,
            })
            .collect();

        result.push(PurchaseOrder {
            id: r.0.to_string(),
            po_number: r.1,
            organization_id: organization_id.to_string(),
            store_id: r.2.to_string(),
            warehouse_id: r.3.to_string(),
            supplier_id: r.4.to_string(),
            supplier_name: r.5,
            status: PurchaseOrderStatus::from_str(&r.6).unwrap_or(PurchaseOrderStatus::Ordered),
            lines,
            total_cost_minor: r.7,
            created_by_uid: r.8,
            created_at: r.9,
            received_at: r.10,
            note: r.11,
            updated_at: None,
            cancellation_reason: None,
            cancelled_at: None,
        });
    }
    Ok(result)
}

pub async fn list_purchase_orders(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SuppliersManage, Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    match load_purchase_orders(&state.pool, scope.organization_id, scope.store_id).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(error) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            &format!("Bons de commande indisponibles : {error}"),
        ),
    }
}

pub async fn create_purchase_order(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    Path(raw_store_id): Path<String>,
    Json(input): Json<CreatePurchaseOrderRequest>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SuppliersManage],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };

    if input.lines.is_empty() {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Ajoutez au moins une ligne au bon de commande.",
        );
    }

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let supplier_name = sqlx::query_scalar::<_, String>(
        "SELECT name FROM pos_local_suppliers WHERE organization_id = $1 AND id = $2 AND is_active = TRUE",
    )
    .bind(scope.organization_id)
    .bind(input.supplier_id)
    .fetch_optional(&mut *tx)
    .await;
    let supplier_name = match supplier_name {
        Ok(Some(name)) => name,
        Ok(None) => {
            return json_error(
                StatusCode::NOT_FOUND,
                "supplier_not_found",
                "Fournisseur introuvable ou inactif.",
            )
        }
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "supplier_lookup_failed",
                &format!("Lecture du fournisseur impossible : {error}"),
            )
        }
    };

    let mut resolved_lines = Vec::with_capacity(input.lines.len());
    let mut total_cost_minor = 0_i64;
    for line in &input.lines {
        if !line.quantity.is_finite() || line.quantity <= 0.0 || line.unit_cost_minor < 0 {
            return json_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "ERR_VALIDATION",
                "Quantité et coût unitaire doivent être valides.",
            );
        }
        let prod = sqlx::query_as::<_, (String, String)>(
            "SELECT name, sku FROM pos_local_products WHERE organization_id = $1 AND id = $2",
        )
        .bind(scope.organization_id)
        .bind(line.product_id)
        .fetch_optional(&mut *tx)
        .await;
        let (name, sku) = match prod {
            Ok(Some(product)) => product,
            Ok(None) => {
                return json_error(
                    StatusCode::NOT_FOUND,
                    "ERR_PRODUCT_NOT_FOUND",
                    "Article introuvable.",
                )
            }
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "product_lookup_failed",
                    &format!("Lecture de l'article impossible : {error}"),
                )
            }
        };
        let line_cost = (line.unit_cost_minor as f64 * line.quantity).round();
        if !line_cost.is_finite() || line_cost < 0.0 || line_cost > i64::MAX as f64 {
            return json_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "purchase_order_total_overflow",
                "Le coût total de la commande dépasse la limite autorisée.",
            );
        }
        total_cost_minor = match total_cost_minor.checked_add(line_cost as i64) {
            Some(total) => total,
            None => {
                return json_error(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "purchase_order_total_overflow",
                    "Le coût total de la commande dépasse la limite autorisée.",
                )
            }
        };
        resolved_lines.push((
            line.product_id,
            name,
            sku,
            line.quantity,
            line.unit_cost_minor,
        ));
    }

    let po_id = Uuid::new_v4();
    let now_secs = unix_seconds_now();
    let short_suffix: String = po_id.to_string().chars().take(6).collect();
    let po_number = format!("PO-{}-{}", now_secs, short_suffix.to_ascii_uppercase());
    let note = input
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    if let Err(error) = sqlx::query(
        "INSERT INTO pos_local_purchase_orders (
            id, po_number, organization_id, store_id, warehouse_id, supplier_id,
            supplier_name, status, total_cost_minor, note, created_by_user_id, created_by_uid
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ordered', $8, $9, $10, $11)",
    )
    .bind(po_id)
    .bind(&po_number)
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(scope.default_warehouse_id)
    .bind(input.supplier_id)
    .bind(&supplier_name)
    .bind(total_cost_minor)
    .bind(&note)
    .bind(actor.user_id)
    .bind(actor.user_id.to_string())
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "po_create_failed",
            &format!("Création bon de commande impossible : {error}"),
        );
    }

    for (pid, name, sku, qty, cost) in &resolved_lines {
        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_purchase_order_lines (
                id, organization_id, purchase_order_id, product_id, snapshot_name,
                snapshot_sku, quantity, received_quantity, unit_cost_minor
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(po_id)
        .bind(*pid)
        .bind(name)
        .bind(sku)
        .bind(*qty)
        .bind(*cost)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "purchase_order_line_persist_failed",
                &format!("Enregistrement d'une ligne du bon de commande impossible : {error}"),
            );
        }
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "purchase_order.created",
        "purchase_order",
        Some(po_id),
        serde_json::json!({ "po_number": po_number, "total_cost_minor": total_cost_minor }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_audit_failed",
            &format!("Journalisation du bon de commande impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "purchase_order",
        po_id,
        "purchase_order.created",
        serde_json::json!({
            "id": po_id,
            "po_number": po_number,
            "supplier_id": input.supplier_id,
            "total_cost_minor": total_cost_minor,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_outbox_failed",
            &format!("Mise en file de synchronisation du bon de commande impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "po_commit_failed",
            &format!("Validation bon de commande impossible : {error}"),
        );
    }

    let created =
        match load_purchase_orders(&state.pool, scope.organization_id, scope.store_id).await {
            Ok(list) => list.into_iter().find(|po| po.id == po_id.to_string()),
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "purchase_order_reload_failed",
                    &format!("Relecture du bon de commande créé impossible : {error}"),
                )
            }
        };
    let Some(created) = created else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_reload_missing",
            "Bon de commande créé mais indisponible à la relecture.",
        );
    };

    (StatusCode::CREATED, Json(created)).into_response()
}

pub async fn receive_purchase_order_handler(
    State(state): State<AppState>,
    Extension(actor): Extension<AuthenticatedActor>,
    headers: HeaderMap,
    Path((raw_store_id, raw_po_id)): Path<(String, String)>,
    body: Option<Json<ReceivePurchaseOrderRequest>>,
) -> Response {
    let scope = match resolve_store_scope(
        &state.pool,
        &actor,
        &raw_store_id,
        &[Permission::SuppliersManage, Permission::StockAdjust],
    )
    .await
    {
        Ok(scope) => scope,
        Err(resp) => return resp,
    };
    let Ok(po_id) = Uuid::from_str(&raw_po_id) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_po_id",
            "Identifiant bon d'achat invalide.",
        );
    };

    let device_id = headers
        .get("x-pos-device-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("local-terminal")
        .to_string();

    let mut tx = match state.pool.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Base locale indisponible : {error}"),
            );
        }
    };

    let po_row = sqlx::query_as::<
        _,
        (
            Uuid,
            String,
            Uuid,
            Uuid,
            Uuid,
            String,
            String,
            i64,
            String,
            String,
        ),
    >(
        "SELECT id, po_number, store_id, warehouse_id, supplier_id, supplier_name, status,
                total_cost_minor, created_by_uid,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
         FROM pos_local_purchase_orders
         WHERE organization_id = $1 AND store_id = $2 AND id = $3
         FOR UPDATE",
    )
    .bind(scope.organization_id)
    .bind(scope.store_id)
    .bind(po_id)
    .fetch_optional(&mut *tx)
    .await;

    let Some(r) = (match po_row {
        Ok(found) => found,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "database_unavailable",
                &format!("Lecture bon de commande impossible : {error}"),
            );
        }
    }) else {
        return json_error(
            StatusCode::NOT_FOUND,
            "ERR_NOT_FOUND",
            "Bon de commande introuvable.",
        );
    };

    let line_rows = sqlx::query_as::<_, (Uuid, Uuid, String, String, f64, f64, i64)>(
        "SELECT id, product_id, snapshot_name, snapshot_sku, quantity, received_quantity, unit_cost_minor
         FROM pos_local_purchase_order_lines
         WHERE organization_id = $1 AND purchase_order_id = $2
         ORDER BY product_id ASC",
    )
    .bind(scope.organization_id)
    .bind(po_id)
    .fetch_all(&mut *tx)
    .await;
    let line_rows = match line_rows {
        Ok(lines) => lines,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "purchase_order_lines_unavailable",
                &format!("Lignes du bon de commande indisponibles : {error}"),
            )
        }
    };

    let count_in_progress = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM pos_local_stock_counts
            WHERE organization_id = $1 AND warehouse_id = $2 AND status = 'in_progress'
        )",
    )
    .bind(scope.organization_id)
    .bind(r.3)
    .fetch_one(&mut *tx)
    .await;
    let count_in_progress = match count_in_progress {
        Ok(in_progress) => in_progress,
        Err(error) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "stock_count_check_failed",
                &format!("Vérification inventaire avant réception impossible : {error}"),
            )
        }
    };
    if count_in_progress {
        return json_error(
            StatusCode::CONFLICT,
            "ERR_STOCK_COUNT_IN_PROGRESS",
            "Un inventaire est en cours sur cet entrepôt ; clôturez l'inventaire avant réception.",
        );
    }

    let domain_po = PurchaseOrder {
        id: r.0.to_string(),
        po_number: r.1.clone(),
        organization_id: scope.organization_id.to_string(),
        store_id: r.2.to_string(),
        warehouse_id: r.3.to_string(),
        supplier_id: r.4.to_string(),
        supplier_name: r.5.clone(),
        status: PurchaseOrderStatus::from_str(&r.6).unwrap_or(PurchaseOrderStatus::Ordered),
        lines: line_rows
            .iter()
            .map(|l| PurchaseOrderLine {
                id: Some(l.0.to_string()),
                variant_id: None,
                product_id: l.1.to_string(),
                snapshot_name: l.2.clone(),
                snapshot_sku: l.3.clone(),
                quantity: l.4,
                received_quantity: Some(l.5),
                unit_cost_minor: l.6,
            })
            .collect(),
        total_cost_minor: r.7,
        created_by_uid: r.8.clone(),
        created_at: r.9.clone(),
        received_at: None,
        note: None,
        updated_at: None,
        cancellation_reason: None,
        cancelled_at: None,
    };

    let now_secs = unix_seconds_now();
    let now_iso = format!("unix:{now_secs}");
    let core_res = match receive_purchase_order(ReceivePurchaseOrderInput {
        po: domain_po,
        actor: scope.member.clone(),
        is_online: false,
        device_id,
        now_iso,
    }) {
        Ok(res) => res,
        Err(domain_err) => return domain_error_response(domain_err),
    };

    let partial_lines = body
        .and_then(|Json(req)| req.lines)
        .filter(|v| !v.is_empty());
    let mut movement_counter = 0_usize;
    let mut all_fully_received = true;

    for (line_id, pid, _name, _sku, ordered_qty, already_received, _cost) in &line_rows {
        let remaining = (*ordered_qty - *already_received).max(0.0);
        let delta = if let Some(spec) = &partial_lines {
            spec.iter()
                .find(|s| s.product_id == *pid)
                .map(|s| s.quantity)
                .unwrap_or(0.0)
        } else {
            remaining
        };

        if !delta.is_finite() || delta < 0.0 || delta > remaining + 0.0001 {
            return json_error(
                StatusCode::UNPROCESSABLE_ENTITY,
                "ERR_INVALID_QTY",
                "Quantité réceptionnée supérieure au reliquat attendu.",
            );
        }

        let new_received = *already_received + delta;
        if new_received + 0.0001 < *ordered_qty {
            all_fully_received = false;
        }
        if delta <= 0.0 {
            continue;
        }
        movement_counter += 1;

        if let Err(error) = sqlx::query(
            "UPDATE pos_local_purchase_order_lines
             SET received_quantity = $3
             WHERE organization_id = $1 AND id = $2",
        )
        .bind(scope.organization_id)
        .bind(*line_id)
        .bind(new_received)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "purchase_order_line_update_failed",
                &format!("Mise à jour de la quantité réceptionnée impossible : {error}"),
            );
        }

        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_balances (organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, 0, 0)
             ON CONFLICT (organization_id, warehouse_id, product_id) DO NOTHING",
        )
        .bind(scope.organization_id)
        .bind(r.3)
        .bind(*pid)
        .execute(&mut *tx)
        .await {
            return json_error(StatusCode::SERVICE_UNAVAILABLE, "purchase_order_balance_prepare_failed", &format!("Préparation du stock à réceptionner impossible : {error}"));
        }

        if let Err(error) = sqlx::query(
            "INSERT INTO pos_local_stock_movements (
                id, organization_id, warehouse_id, product_id, delta, reason,
                reference_type, reference_id, actor_user_id, actor_uid, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, 'purchase_receipt', 'purchase_order', $6, $7, $8, $9)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.organization_id)
        .bind(r.3)
        .bind(*pid)
        .bind(delta)
        .bind(&r.1)
        .bind(actor.user_id)
        .bind(actor.user_id.to_string())
        .bind(format!(
            "po-rcpt-{po_id}-{pid}-{now_secs}-{movement_counter}"
        ))
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "purchase_order_movement_failed",
                &format!("Mouvement de réception impossible : {error}"),
            );
        }

        if let Err(error) = sqlx::query(
            "UPDATE pos_local_stock_balances
             SET quantity_on_hand = quantity_on_hand + $4, updated_at = now()
             WHERE organization_id = $1 AND warehouse_id = $2 AND product_id = $3",
        )
        .bind(scope.organization_id)
        .bind(r.3)
        .bind(*pid)
        .bind(delta)
        .execute(&mut *tx)
        .await
        {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "purchase_order_stock_update_failed",
                &format!("Mise à jour du stock après réception impossible : {error}"),
            );
        }
    }

    if movement_counter == 0 {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "ERR_VALIDATION",
            "Aucune quantité à réceptionner.",
        );
    }

    let next_status = if all_fully_received {
        "received"
    } else {
        "partially_received"
    };

    if let Err(error) = sqlx::query(
        "UPDATE pos_local_purchase_orders
         SET status = $3,
             received_at = CASE WHEN $3 = 'received' THEN now() ELSE received_at END,
             updated_at = now()
         WHERE organization_id = $1 AND id = $2",
    )
    .bind(scope.organization_id)
    .bind(po_id)
    .bind(next_status)
    .execute(&mut *tx)
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_status_update_failed",
            &format!("Mise à jour du statut du bon de commande impossible : {error}"),
        );
    }

    if let Err(error) = append_audit_event(
        &mut tx,
        scope.organization_id,
        &actor.user_id.to_string(),
        "purchase_order.received",
        "purchase_order",
        Some(po_id),
        serde_json::json!({
            "po_number": core_res.updated_po.po_number,
            "status": next_status,
            "movements": movement_counter,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_audit_failed",
            &format!("Journalisation de la réception impossible : {error}"),
        );
    }

    if let Err(error) = append_outbox_event(
        &mut tx,
        scope.organization_id,
        "stock_movement",
        po_id,
        "purchase_order.received",
        serde_json::json!({
            "po_id": po_id,
            "po_number": core_res.updated_po.po_number,
            "status": next_status,
            "payload_hash": core_res.outbox_event.payload_hash,
        }),
    )
    .await
    {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_outbox_failed",
            &format!("Mise en file de synchronisation de la réception impossible : {error}"),
        );
    }

    if let Err(error) = tx.commit().await {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "po_receive_commit_failed",
            &format!("Validation réception impossible : {error}"),
        );
    }

    let refreshed =
        match load_purchase_orders(&state.pool, scope.organization_id, scope.store_id).await {
            Ok(list) => list.into_iter().find(|po| po.id == po_id.to_string()),
            Err(error) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "purchase_order_reload_failed",
                    &format!("Relecture du bon de commande après réception impossible : {error}"),
                )
            }
        };
    let Some(refreshed) = refreshed else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "purchase_order_reload_missing",
            "Bon de commande réceptionné mais indisponible à la relecture.",
        );
    };

    (StatusCode::OK, Json(refreshed)).into_response()
}
