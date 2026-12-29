// No console window beside the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod images;
mod pdf;
mod settings;
mod store;
mod sync;
mod update;

use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{
        mpsc::{self, Receiver, Sender},
        Mutex, MutexGuard, PoisonError,
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Emitter, Manager, RunEvent, State, WindowEvent,
};

use settings::Settings;
use store::{Change, Doc, Store};
use sync::Syncer;

/// How often to look for changes from other Macs.
const LOOK_EVERY: Duration = Duration::from_secs(4);
/// How often to look whether the daily backup is due.
const CHECK_EVERY: Duration = Duration::from_secs(10);

struct Pure {
    folder: PathBuf,
    settings: Mutex<Settings>,
    /// The board, once the window has asked for it.
    store: Mutex<Option<Store>>,
    /// Present while sync is on. It is locked before the board, never after.
    syncer: Mutex<Option<Syncer>>,
    problem: Mutex<Option<String>>,
    /// Why the last backup failed. Locked while one is being saved.
    backup_problem: Mutex<Option<String>>,
    /// Asks the sync thread to look now.
    nudge: Sender<()>,
}

/// Every value here is replaced whole, so it is sound even if a thread
/// panicked while it held the lock.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Serialize)]
struct Loaded {
    docs: BTreeMap<String, Doc>,
    notice: Option<String>,
}

#[derive(Clone, PartialEq, Serialize)]
struct SyncState {
    available: bool,
    on: bool,
    problem: Option<String>,
}

#[derive(Clone, PartialEq, Serialize)]
struct BackupState {
    available: bool,
    on: bool,
    time: String,
    /// When the backup in iCloud Drive was saved.
    saved: Option<String>,
    problem: Option<String>,
}

impl Pure {
    fn backup_state(&self) -> BackupState {
        let problem = lock(&self.backup_problem).clone();
        let folder = sync::folder();
        let settings = lock(&self.settings);
        BackupState {
            available: folder.is_some(),
            on: settings.backup.on,
            time: settings.backup.time.clone(),
            saved: folder.as_deref().and_then(backup::saved),
            problem,
        }
    }

    /// Saves a backup now. An empty board is left out, so that a new Mac
    /// can't replace a good backup with nothing.
    fn back_up(&self) {
        let mut problem = lock(&self.backup_problem);
        let board = lock(&self.store)
            .as_ref()
            .map(|store| (store.entries().clone(), store.docs()))
            .filter(|(_, docs)| docs.keys().any(|path| path.starts_with("apps/")));
        let (Some((entries, docs)), Some(folder)) = (board, sync::folder()) else {
            return;
        };
        // The backup names the images, so they are kept beside it.
        *problem = backup::save(&folder, &entries, &docs)
            .and_then(|()| {
                images::share(&images::local(&self.folder), &folder, &images::used(&docs))
            })
            .err();
        if problem.is_none() {
            let mut settings = lock(&self.settings);
            settings.backup.last = backup::now();
            // If this isn't kept, the next start only saves it once more.
            let _ = settings.save();
        }
    }

    fn sync_state(&self) -> SyncState {
        SyncState {
            available: sync::folder().is_some(),
            on: lock(&self.settings).sync,
            problem: lock(&self.problem).clone(),
        }
    }

    /// Receives and sends once. Returns what changed on this board, and
    /// whether images arrived.
    fn sync(&self) -> Result<(Vec<Change>, Result<bool, String>), String> {
        let mut syncer = lock(&self.syncer);
        let Some(syncer) = syncer.as_mut() else {
            return Ok((Vec::new(), Ok(false)));
        };
        if lock(&self.store).is_none() {
            return Ok((Vec::new(), Ok(false)));
        }
        let received = syncer.receive()?;
        let (changes, entries, used) = {
            let mut store = lock(&self.store);
            let store = store.as_mut().expect("an open board stays open");
            (
                sync::merge(store, received)?,
                store.entries().clone(),
                images::used(&store.docs()),
            )
        };
        syncer.send(&entries)?;
        let shared = images::share(&images::local(&self.folder), &syncer.folder, &used);
        Ok((changes, shared))
    }
}

#[tauri::command(async)]
fn load_board(pure: State<'_, Pure>) -> Result<Loaded, String> {
    let mut store = lock(&pure.store);
    if store.is_none() {
        let device = lock(&pure.settings).device.clone();
        *store = Some(Store::open(&pure.folder, &device).map_err(|e| e.to_string())?);
        let _ = pure.nudge.send(());
    }
    let store = store.as_mut().expect("it was just opened");
    Ok(Loaded {
        docs: store.docs(),
        notice: store.notice.take(),
    })
}

#[tauri::command(async)]
fn save_changes(pure: State<'_, Pure>, changes: Vec<Change>) -> Result<(), String> {
    lock(&pure.store)
        .as_mut()
        .ok_or("the board is not open")?
        .apply(changes)
        .map_err(|e| e.to_string())?;
    let _ = pure.nudge.send(());
    Ok(())
}

/// Keeps an image that was added to a note. Returns its name.
#[tauri::command(async)]
fn save_image(pure: State<'_, Pure>, request: Request<'_>) -> Result<String, String> {
    let folder = images::local(&pure.folder);
    match request.body() {
        InvokeBody::Raw(bytes) => images::save(&folder, bytes),
        // Some systems can only pass on text.
        InvokeBody::Json(value) => {
            let bytes: Vec<u8> = Vec::deserialize(value).map_err(|e| e.to_string())?;
            images::save(&folder, &bytes)
        }
    }
}

#[tauri::command(async)]
fn load_image(pure: State<'_, Pure>, id: String) -> Result<Response, String> {
    images::load(&images::local(&pure.folder), &id).map(Response::new)
}

/// Opens a link from a note in the browser.
#[tauri::command(async)]
fn open_link(url: String) -> Result<(), String> {
    match tauri::Url::parse(&url) {
        Ok(url) if matches!(url.scheme(), "http" | "https") => {
            open::that_detached(url.as_str()).map_err(|e| e.to_string())
        }
        _ => Err("that is not a web address".into()),
    }
}

#[tauri::command(async)]
fn sync_state(pure: State<'_, Pure>) -> SyncState {
    pure.sync_state()
}

#[tauri::command(async)]
fn set_sync(pure: State<'_, Pure>, on: bool) -> Result<SyncState, String> {
    let device = {
        let mut settings = lock(&pure.settings);
        settings.sync = on;
        settings.save().map_err(|e| e.to_string())?;
        settings.device.clone()
    };
    *lock(&pure.problem) = None;
    *lock(&pure.syncer) = sync::folder()
        .filter(|_| on)
        .map(|folder| Syncer::new(folder, &device));
    let _ = pure.nudge.send(());
    Ok(pure.sync_state())
}

/// Makes everything in the window bigger or smaller, as a browser does.
#[tauri::command]
fn set_zoom(window: tauri::WebviewWindow, percent: u32) -> Result<(), String> {
    window
        .set_zoom(f64::from(percent.clamp(50, 300)) / 100.0)
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn backup_state(pure: State<'_, Pure>) -> BackupState {
    pure.backup_state()
}

/// Turning backups on also saves the first one.
#[tauri::command(async)]
fn set_backup(pure: State<'_, Pure>, on: bool, time: String) -> Result<BackupState, String> {
    if !backup::valid(&time) {
        return Err("that is not a time of day".into());
    }
    let first = {
        let mut settings = lock(&pure.settings);
        let first = on && !settings.backup.on;
        settings.backup.on = on;
        settings.backup.time = time;
        settings.save().map_err(|e| e.to_string())?;
        first
    };
    if first {
        pure.back_up();
    } else if !on {
        *lock(&pure.backup_problem) = None;
    }
    Ok(pure.backup_state())
}

/// Returns the changes that would undo it.
#[tauri::command(async)]
fn restore_backup(pure: State<'_, Pure>) -> Result<Vec<Change>, String> {
    let folder = sync::folder().ok_or("this computer has no iCloud Drive")?;
    let (undo, used) = {
        let mut store = lock(&pure.store);
        let store = store.as_mut().ok_or("the board is not open")?;
        let undo = backup::restore(&folder, store)?;
        (undo, images::used(&store.docs()))
    };
    // The board is back already. An image that can't be reached now is
    // looked for again by the next sync.
    let _ = images::share(&images::local(&pure.folder), &folder, &used);
    let _ = pure.nudge.send(());
    Ok(undo)
}

/// Saves the daily backup when its time has come.
fn keep_backing_up(app: &AppHandle) {
    let pure = app.state::<Pure>();
    let mut shown = None;
    loop {
        thread::sleep(CHECK_EVERY);
        if !lock(&pure.settings).backup.due() {
            continue;
        }
        pure.back_up();
        let state = pure.backup_state();
        if shown.as_ref() != Some(&state) {
            let _ = app.emit("backup-state", &state);
            shown = Some(state);
        }
    }
}

/// Syncs whenever it is asked to, and every few seconds besides.
fn keep_syncing(app: &AppHandle, nudged: &Receiver<()>) {
    let pure = app.state::<Pure>();
    loop {
        if let Err(mpsc::RecvTimeoutError::Disconnected) = nudged.recv_timeout(LOOK_EVERY) {
            return;
        }
        while nudged.try_recv().is_ok() {}
        let before = pure.sync_state();
        let problem = match pure.sync() {
            Ok((changes, images)) => {
                if !changes.is_empty() {
                    let _ = app.emit("board-changed", changes);
                }
                if images == Ok(true) {
                    let _ = app.emit("images-arrived", ());
                }
                images.err()
            }
            Err(problem) => Some(problem),
        };
        *lock(&pure.problem) = problem;
        let after = pure.sync_state();
        if after != before {
            let _ = app.emit("sync-state", after);
        }
    }
}

fn main() {
    let app = tauri::Builder::default()
        // A second copy of the app would overwrite the first one's changes.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let folder = app.path().app_data_dir()?;
            let settings = Settings::open(&folder);
            let syncer = sync::folder()
                .filter(|_| settings.sync)
                .map(|shared| Syncer::new(shared, &settings.device));
            let (nudge, nudged) = mpsc::channel();
            app.manage(Pure {
                folder,
                settings: Mutex::new(settings),
                store: Mutex::new(None),
                syncer: Mutex::new(syncer),
                problem: Mutex::new(None),
                backup_problem: Mutex::new(None),
                nudge,
            });
            let app = app.handle().clone();
            let backups = app.clone();
            thread::spawn(move || keep_syncing(&app, &nudged));
            thread::spawn(move || keep_backing_up(&backups));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_board,
            save_changes,
            save_image,
            load_image,
            open_link,
            sync_state,
            set_sync,
            set_zoom,
            backup_state,
            set_backup,
            restore_backup,
            update::app_version,
            update::find_update,
            update::install_update
        ])
        .build(tauri::generate_context!())
        .expect("Pure could not start");

    app.run(|app, event| {
        let Some(pure) = app.try_state::<Pure>() else {
            return;
        };
        match event {
            RunEvent::WindowEvent {
                event: WindowEvent::Focused(true),
                ..
            } => {
                let _ = pure.nudge.send(());
            }
            // The last change may not have been shared yet. If the sync
            // thread is waiting for iCloud, the next start shares it.
            RunEvent::Exit => {
                if let Ok(mut syncer) = pure.syncer.try_lock() {
                    if let (Some(syncer), Some(store)) =
                        (syncer.as_mut(), lock(&pure.store).as_ref())
                    {
                        let _ = syncer.send(store.entries());
                    }
                }
            }
            _ => {}
        }
    });
}
