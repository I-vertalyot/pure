//! Once a day, saves the board to iCloud Drive as a PDF to read and as a file
//! that Pure can restore. Each day's files take the place of the day before's.

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};

use chrono::{DateTime, Local, NaiveDateTime, NaiveTime, TimeDelta};
use serde::{Deserialize, Serialize};

use crate::{
    pdf,
    store::{self, Change, Doc, Entries, Store},
    sync,
};

type Docs = BTreeMap<String, Doc>;

const PDF: &str = "Pure.pdf";
const BOARD: &str = "Pure backup.json";

/// What this computer remembers about its backups.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Backup {
    pub on: bool,
    /// The time of day, such as 23:59.
    pub time: String,
    /// When the last one was saved, in seconds since 1970.
    pub last: i64,
}

impl Default for Backup {
    fn default() -> Self {
        Self {
            on: false,
            time: "23:59".into(),
            last: 0,
        }
    }
}

impl Backup {
    /// Whether the time of day has passed since the last backup. If the
    /// computer was off or asleep then, this stays true until one is saved.
    pub fn due(&self) -> bool {
        let last = DateTime::from_timestamp(self.last, 0).unwrap_or_default();
        self.on
            && passed(
                Local::now().naive_local(),
                &self.time,
                last.with_timezone(&Local).naive_local(),
            )
    }
}

pub fn now() -> i64 {
    Local::now().timestamp()
}

pub fn valid(time: &str) -> bool {
    NaiveTime::parse_from_str(time, "%H:%M").is_ok()
}

fn passed(now: NaiveDateTime, time: &str, last: NaiveDateTime) -> bool {
    let Ok(time) = NaiveTime::parse_from_str(time, "%H:%M") else {
        return false;
    };
    let today = now.date().and_time(time);
    let latest = if today <= now {
        today
    } else {
        today - TimeDelta::days(1)
    };
    last < latest
}

fn folder(shared: &Path) -> PathBuf {
    shared.join("Backup")
}

/// Saves both files. They are written completely before they take the place
/// of the old ones, so there is always one whole backup.
pub fn save(shared: &Path, store: &Entries, docs: &Docs) -> Result<(), String> {
    sync::prepare(shared)?;
    let folder = folder(shared);
    fs::create_dir_all(&folder).map_err(sync::explain)?;
    let pdf = pdf::render(docs, &Local::now().format("%-d %B %Y, %H:%M").to_string())?;
    let (new_pdf, new_board) = (folder.join(".Pure.pdf.new"), folder.join(".board.new"));
    let written = || -> io::Result<()> {
        let mut file = File::create(&new_pdf)?;
        file.write_all(&pdf)?;
        file.sync_all()?;
        store::write(&new_board, store)?;
        fs::rename(&new_pdf, folder.join(PDF))?;
        fs::rename(&new_board, folder.join(BOARD))
    };
    written().map_err(sync::explain)
}

/// When the backup in iCloud was saved, if there is one.
pub fn saved(shared: &Path) -> Option<String> {
    let changed = fs::metadata(folder(shared).join(BOARD))
        .ok()?
        .modified()
        .ok()?;
    Some(
        DateTime::<Local>::from(changed)
            .format("%-d %B, %H:%M")
            .to_string(),
    )
}

/// Makes the board what it was in the backup. The changes count as new ones,
/// so they reach other Macs too. Returns the changes that would undo it.
pub fn restore(shared: &Path, store: &mut Store) -> Result<Vec<Change>, String> {
    let entries = store::read(&folder(shared).join(BOARD), "backup").map_err(|e| match e.kind() {
        io::ErrorKind::NotFound => "There is no backup in iCloud Drive yet.".into(),
        io::ErrorKind::InvalidData => "The backup could not be read. It may still be downloading from iCloud. Try again in a minute.".into(),
        io::ErrorKind::Unsupported => e.to_string(),
        _ => sync::explain(e),
    })?;
    let (now, then) = (store.docs(), store::docs(&entries));
    let differ = |from: &Docs, to: &Docs| -> Vec<Change> {
        let mut paths: Vec<&String> = from.keys().chain(to.keys()).collect();
        paths.sort();
        paths.dedup();
        paths
            .into_iter()
            .filter(|path| from.get(*path) != to.get(*path))
            .map(|path| Change {
                path: path.clone(),
                data: to.get(path).cloned(),
            })
            .collect()
    };
    let changes = differ(&now, &then);
    if !changes.is_empty() {
        store.apply(changes).map_err(|e| e.to_string())?;
    }
    Ok(differ(&then, &now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::tests::{remove, set, title};

    fn at(text: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M").unwrap()
    }

    #[test]
    fn is_due_once_a_day_and_after_a_missed_time() {
        let due = |now, last| passed(at(now), "23:59", at(last));
        // Saved yesterday at 23:59: not again until tonight.
        assert!(!due("2026-12-27 15:00", "2026-12-26 23:59"));
        assert!(!due("2026-12-27 23:58", "2026-12-26 23:59"));
        assert!(due("2026-12-27 23:59", "2026-12-26 23:59"));
        assert!(!due("2026-12-28 00:00", "2026-12-27 23:59"));
        // The Mac was asleep at 23:59, so it is saved in the morning.
        assert!(due("2026-12-28 08:00", "2026-12-26 23:59"));
        assert!(!due("2026-12-28 08:01", "2026-12-28 08:00"));
        assert!(!passed(
            at("2026-12-28 08:00"),
            "what",
            at("2020-01-01 00:00")
        ));
        assert!(!Backup::default().due());
        assert!(valid("07:05") && !valid("24:00") && !valid(""));
    }

    #[test]
    fn saves_replaces_and_restores() {
        let (cloud, home) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let shared = cloud.path().join("Pure");
        let mut store = Store::open(home.path(), "a").unwrap();
        assert!(saved(&shared).is_none());
        assert!(restore(&shared, &mut store)
            .unwrap_err()
            .contains("no backup"));

        store
            .apply(vec![set("items/1", "One"), set("items/2", "Two")])
            .unwrap();
        for _ in 0..2 {
            save(&shared, store.entries(), &store.docs()).unwrap();
        }
        let mut files: Vec<_> = fs::read_dir(shared.join("Backup"))
            .unwrap()
            .map(|f| f.unwrap().file_name().into_string().unwrap())
            .collect();
        files.sort();
        assert_eq!(files, [BOARD, PDF]);
        assert!(saved(&shared).is_some());

        store
            .apply(vec![
                remove("items/1"),
                set("items/2", "Other"),
                set("items/3", "New"),
            ])
            .unwrap();
        let undo = restore(&shared, &mut store).unwrap();
        assert_eq!(title(&store, "items/1").as_deref(), Some("One"));
        assert_eq!(title(&store, "items/2").as_deref(), Some("Two"));
        assert_eq!(title(&store, "items/3"), None);
        store.apply(undo).unwrap();
        assert_eq!(title(&store, "items/1"), None);
        assert_eq!(title(&store, "items/3").as_deref(), Some("New"));
    }

    #[test]
    fn the_sync_folder_does_not_read_the_backup() {
        let (cloud, home) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let shared = cloud.path().join("Pure");
        let mut store = Store::open(home.path(), "a").unwrap();
        store.apply(vec![set("items/1", "One")]).unwrap();
        save(&shared, store.entries(), &store.docs()).unwrap();
        let mut syncer = sync::Syncer::new(shared, "b");
        assert!(syncer.receive().unwrap().is_empty());
    }
}
