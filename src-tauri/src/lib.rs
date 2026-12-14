mod cod;
mod installation_identity;
mod license;
mod local_runtime;
mod local_session;
mod server_role;
mod supabase_auth;

use local_runtime::{run_local_runtime, LocalRuntimeControl, LocalRuntimeStatus};
use tauri::{Manager, RunEvent, State};

#[tauri::command]
async fn verify_supabase_session(
    raw_url: String,
    publishable_key: String,
    access_token: String,
) -> Result<supabase_auth::VerifiedSupabaseIdentity, String> {
    supabase_auth::verify_supabase_access_token(raw_url, publishable_key, access_token)
        .await
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
async fn create_local_session(
    raw_url: String,
    publishable_key: String,
    access_token: String,
    state: State<'_, LocalRuntimeControl>,
) -> Result<local_session::LocalSession, String> {
    let identity =
        supabase_auth::verify_supabase_access_token(raw_url, publishable_key, access_token)
            .await
            .map_err(|error| format!("{error:#}"))?;
    let pool = state
        .database_pool()
        .await
        .map_err(|error| format!("{error:#}"))?;
    local_session::create_session(&pool, identity.user_id)
        .await
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
async fn verify_local_session(
    session_token: String,
    state: State<'_, LocalRuntimeControl>,
) -> Result<local_session::AuthenticatedLocalSession, String> {
    let pool = state
        .database_pool()
        .await
        .map_err(|error| format!("{error:#}"))?;
    local_session::authenticate_session(&pool, &session_token)
        .await
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
async fn revoke_local_session(
    session_token: String,
    state: State<'_, LocalRuntimeControl>,
) -> Result<bool, String> {
    let pool = state
        .database_pool()
        .await
        .map_err(|error| format!("{error:#}"))?;
    let session = local_session::authenticate_session(&pool, &session_token)
        .await
        .map_err(|error| format!("{error:#}"))?;
    local_session::revoke_session(&pool, session.session_id, session.user_id)
        .await
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
async fn get_local_runtime_status(
    state: State<'_, LocalRuntimeControl>,
) -> Result<LocalRuntimeStatus, String> {
    Ok(state.status().await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| {
        // The deep-link feature forwards the callback URL to the primary instance.
    }));

    let app = builder
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![
            get_local_runtime_status,
            verify_supabase_session,
            create_local_session,
            verify_local_session,
            revoke_local_session
        ])
        .setup(|app| {
            #[cfg(all(debug_assertions, windows))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }

            let data_root = app.path().app_local_data_dir()?;
            let control = LocalRuntimeControl::new();
            app.manage(control.clone());

            tauri::async_runtime::spawn(async move {
                if let Err(error) = run_local_runtime(data_root, control.clone()).await {
                    control
                        .set_error(format!("Le moteur PostgreSQL local a échoué : {error:#}"))
                        .await;
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build POS desktop application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(control) = app_handle.try_state::<LocalRuntimeControl>() {
                control.request_shutdown();
            }
        }
    });
}
