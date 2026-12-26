//! Updates the app from the latest GitHub release.
//!
//! The release workflow puts the address and the public key into the build.
//! An update is installed only if it was signed with the matching key.

use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

async fn latest(app: &AppHandle) -> Result<Option<Update>, String> {
    app.updater()
        .map_err(explain)?
        .check()
        .await
        .map_err(explain)
}

#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// The version of a newer release, if there is one.
#[tauri::command]
pub async fn find_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(latest(&app).await?.map(|update| update.version))
}

/// Installs the newest release and restarts the app. Returns only if there is
/// nothing newer, or if it failed.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let Some(update) = latest(&app).await? else {
        return Ok(());
    };
    let mut received = 0;
    update
        .download_and_install(
            |chunk, total| {
                received += chunk as u64;
                if let Some(total) = total.filter(|total| *total > 0) {
                    let _ = app.emit("update-progress", (received * 100 / total).min(100));
                }
            },
            || {},
        )
        .await
        .map_err(explain)?;
    app.restart()
}

fn explain(error: Error) -> String {
    match error {
        Error::EmptyEndpoints => "This copy was built by hand, so it cannot update itself.".into(),
        Error::Reqwest(_) | Error::Network(_) => {
            "Could not reach GitHub. Check your internet connection.".into()
        }
        Error::ReleaseNotFound => "No published release was found.".into(),
        other => format!("The update did not work: {other}"),
    }
}
