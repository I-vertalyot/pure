// No console window beside the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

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

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

use settings::Settings;
use store::{Change, Doc, Store};
use sync::Syncer;

/// How often to look for changes from other Macs.
const LOOK_EVERY: Duration = Duration::from_secs(4);

struct Pure {
    folder: PathBuf,
    settings: Mutex<Settings>,
    /// The board, once the window has asked for it.
    store: Mutex<Option<Store>>,
    /// Present while sync is on. It is locked before the board, never after.
    syncer: Mutex<Option<Syncer>>,
    problem: Mutex<Option<String>>,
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

impl Pure {
    fn sync_state(&self) -> SyncState {
        SyncState {
            available: sync::folder().is_some(),
            on: lock(&self.settings).sync,
            problem: lock(&self.problem).clone(),
        }
    }

    /// Receives and sends once. Returns what changed on this board.
    fn sync(&self) -> Result<Vec<Change>, String> {
        let mut syncer = lock(&self.syncer);
        let Some(syncer) = syncer.as_mut() else {
            return Ok(Vec::new());
        };
        if lock(&self.store).is_none() {
            return Ok(Vec::new());
        }
        let received = syncer.receive()?;
        let (changes, entries) = {
            let mut store = lock(&self.store);
            let store = store.as_mut().expect("an open board stays open");
            (sync::merge(store, received)?, store.entries().clone())
        };
        syncer.send(&entries)?;
        Ok(changes)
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
            Ok(changes) => {
                if !changes.is_empty() {
                    let _ = app.emit("board-changed", changes);
                }
                None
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
                nudge,
            });
            let app = app.handle().clone();
            thread::spawn(move || keep_syncing(&app, &nudged));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_board,
            save_changes,
            sync_state,
            set_sync,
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
