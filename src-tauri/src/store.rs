//! Keeps the board in one JSON file.
//!
//! Every document carries the time and the device of its last change, and a
//! removed one leaves an entry without data. Two copies of a board can then
//! be merged in any order, any number of times: the newest change to each
//! document wins on every device.
//!
//! Every save writes a new file and then swaps it in, so a crash or a full
//! disk never leaves a half-written board. The file before the last save is
//! kept beside it as a backup.

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const VERSION: u32 = 2;

pub type Doc = Map<String, Value>;
pub type Entries = BTreeMap<String, Entry>;

/// A document, or the mark of a removed one, as it was last changed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    /// Milliseconds since 1970, but always later than any change seen before.
    at: u64,
    /// The device, which settles changes made at the same moment.
    by: String,
    data: Option<Doc>,
}

impl Entry {
    fn newer_than(&self, other: &Self) -> bool {
        (self.at, &self.by) > (other.at, &other.by)
    }
}

/// One change: a document to write, or to remove when `data` is `None`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub path: String,
    pub data: Option<Doc>,
}

#[derive(Debug)]
pub struct Store {
    file: PathBuf,
    device: String,
    entries: Entries,
    /// Something the person should know about how the board was opened.
    pub notice: Option<String>,
}

impl Store {
    /// Opens the board in `folder`, or starts an empty one.
    ///
    /// A damaged file is moved aside, never overwritten, and the backup is
    /// used in its place. A file from a newer version of Pure is refused.
    pub fn open(folder: &Path, device: &str) -> io::Result<Self> {
        fs::create_dir_all(folder)?;
        let mut store = Self {
            file: folder.join("board.json"),
            device: device.into(),
            entries: Entries::new(),
            notice: None,
        };
        match read(&store.file, device) {
            Ok(entries) => store.entries = entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                // The last save may have stopped between its two renames.
                store.entries = read(&store.backup(), device).unwrap_or_default();
            }
            Err(e) if e.kind() == io::ErrorKind::InvalidData => {
                let seconds = now() / 1000;
                fs::rename(
                    &store.file,
                    folder.join(format!("board.damaged-{seconds}.json")),
                )?;
                let backup = read(&store.backup(), device);
                store.notice = Some(
                    match backup {
                        Ok(_) => "Your board file was damaged, so the last backup was opened.",
                        Err(_) => "Your board file was damaged and had no backup. It was kept in Pure's data folder.",
                    }
                    .into(),
                );
                store.entries = backup.unwrap_or_default();
            }
            Err(e) => return Err(e),
        }
        Ok(store)
    }

    /// The documents that have not been removed.
    pub fn docs(&self) -> BTreeMap<String, Doc> {
        docs(&self.entries)
    }

    pub fn entries(&self) -> &Entries {
        &self.entries
    }

    /// Applies all of this device's changes and saves them, or changes nothing.
    pub fn apply(&mut self, changes: Vec<Change>) -> io::Result<()> {
        let latest = self.entries.values().map(|e| e.at).max().unwrap_or(0);
        let at = now().max(latest + 1);
        let mut entries = self.entries.clone();
        for Change { path, data } in changes {
            if !valid(&path) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    format!("not a document path: {path}"),
                ));
            }
            let by = self.device.clone();
            entries.insert(path, Entry { at, by, data });
        }
        self.replace(entries)
    }

    /// Takes in every newer change from another copy of the board and saves
    /// them. Returns what became different here.
    pub fn merge(&mut self, other: Entries) -> io::Result<Vec<Change>> {
        let mut entries = self.entries.clone();
        let mut changes = Vec::new();
        for (path, entry) in other {
            let mine = entries.get(&path);
            if !valid(&path) || mine.is_some_and(|mine| !entry.newer_than(mine)) {
                continue;
            }
            if mine.and_then(|mine| mine.data.as_ref()) != entry.data.as_ref() {
                changes.push(Change {
                    path: path.clone(),
                    data: entry.data.clone(),
                });
            }
            entries.insert(path, entry);
        }
        if entries != self.entries {
            self.replace(entries)?;
        }
        Ok(changes)
    }

    fn replace(&mut self, entries: Entries) -> io::Result<()> {
        let new = self.file.with_extension("json.new");
        write(&new, &entries)?;
        match fs::rename(&self.file, self.backup()) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        fs::rename(&new, &self.file)?;
        self.entries = entries;
        Ok(())
    }

    fn backup(&self) -> PathBuf {
        self.file.with_extension("backup.json")
    }
}

/// The documents that have not been removed.
pub fn docs(entries: &Entries) -> BTreeMap<String, Doc> {
    entries
        .iter()
        .filter_map(|(path, entry)| Some((path.clone(), entry.data.clone()?)))
        .collect()
}

/// Writes a board file completely before returning.
pub fn write(file: &Path, entries: &Entries) -> io::Result<()> {
    #[derive(Serialize)]
    struct Board<'a> {
        version: u32,
        docs: &'a Entries,
    }
    let mut out = File::create(file)?;
    out.write_all(&serde_json::to_vec_pretty(&Board {
        version: VERSION,
        docs: entries,
    })?)?;
    out.sync_all()
}

/// Reads a board file. Documents from version 1, which had no times, count as
/// the oldest changes of `device`.
pub fn read(file: &Path, device: &str) -> io::Result<Entries> {
    #[derive(Deserialize)]
    struct Board {
        version: u32,
        docs: Value,
    }
    let bad = |e| io::Error::new(io::ErrorKind::InvalidData, e);
    let board: Board = serde_json::from_slice(&fs::read(file)?).map_err(bad)?;
    match board.version {
        1 => {
            let docs: BTreeMap<String, Doc> = serde_json::from_value(board.docs).map_err(bad)?;
            let entry = |data| Entry {
                at: 0,
                by: device.into(),
                data: Some(data),
            };
            Ok(docs.into_iter().map(|(p, d)| (p, entry(d))).collect())
        }
        VERSION => serde_json::from_value(board.docs).map_err(bad),
        _ => Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "it was saved by a newer version of Pure. Update the app, then open it again.",
        )),
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// A path is a known collection and an id, such as `items/abc`.
fn valid(path: &str) -> bool {
    path.split_once('/').is_some_and(|(collection, id)| {
        matches!(collection, "apps" | "items" | "board" | "pages")
            && !id.is_empty()
            && id.len() <= 64
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    pub fn set(path: &str, title: &str) -> Change {
        Change {
            path: path.into(),
            data: json!({ "title": title }).as_object().cloned(),
        }
    }

    pub fn remove(path: &str) -> Change {
        Change {
            path: path.into(),
            data: None,
        }
    }

    pub fn title(store: &Store, path: &str) -> Option<String> {
        store
            .docs()
            .get(path)
            .map(|d| d["title"].as_str().unwrap().into())
    }

    #[test]
    fn starts_empty_and_keeps_changes() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("new folder");
        let mut store = Store::open(&folder, "a").unwrap();
        assert!(store.docs().is_empty());
        store
            .apply(vec![set("items/a", "Кобзар"), set("items/b", "Two")])
            .unwrap();
        store.apply(vec![remove("items/b")]).unwrap();

        let again = Store::open(&folder, "a").unwrap();
        assert_eq!(title(&again, "items/a").as_deref(), Some("Кобзар"));
        assert_eq!(again.docs().len(), 1);
        assert!(again.notice.is_none());
    }

    #[test]
    fn opens_a_board_from_version_1() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("board.json"),
            r#"{"version":1,"docs":{"items/a":{"title":"Old"}}}"#,
        )
        .unwrap();
        let mut store = Store::open(dir.path(), "a").unwrap();
        assert_eq!(title(&store, "items/a").as_deref(), Some("Old"));
        store.apply(vec![set("items/b", "New")]).unwrap();
        let store = Store::open(dir.path(), "a").unwrap();
        assert_eq!(store.docs().len(), 2);
    }

    #[test]
    fn a_bad_change_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path(), "a").unwrap();
        for bad in ["items", "items/", "other/a", "items/../x", "items/a/b", ""] {
            assert!(store
                .apply(vec![set("items/a", "One"), set(bad, "No")])
                .is_err());
        }
        assert!(store.docs().is_empty());
        assert!(!dir.path().join("board.json").exists());
    }

    #[test]
    fn a_damaged_file_is_kept_and_the_backup_opens() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path(), "a").unwrap();
        store.apply(vec![set("items/a", "First")]).unwrap();
        store.apply(vec![set("items/a", "Second")]).unwrap();
        fs::write(dir.path().join("board.json"), "{ half a fi").unwrap();

        let mut store = Store::open(dir.path(), "a").unwrap();
        assert_eq!(title(&store, "items/a").as_deref(), Some("First"));
        assert!(store.notice.is_some());
        let kept = fs::read_dir(dir.path())
            .unwrap()
            .filter(|f| {
                let name = f.as_ref().unwrap().file_name();
                name.to_string_lossy().starts_with("board.damaged-")
            })
            .count();
        assert_eq!(kept, 1);

        store.apply(vec![set("items/a", "Third")]).unwrap();
        let store = Store::open(dir.path(), "a").unwrap();
        assert_eq!(title(&store, "items/a").as_deref(), Some("Third"));
    }

    #[test]
    fn a_save_that_stopped_halfway_opens_the_backup() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path(), "a").unwrap();
        store.apply(vec![set("items/a", "First")]).unwrap();
        fs::rename(
            dir.path().join("board.json"),
            dir.path().join("board.backup.json"),
        )
        .unwrap();
        let store = Store::open(dir.path(), "a").unwrap();
        assert_eq!(title(&store, "items/a").as_deref(), Some("First"));
    }

    #[test]
    fn a_newer_file_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("board.json");
        let newer = r#"{"version":3,"docs":[]}"#;
        fs::write(&file, newer).unwrap();
        let error = Store::open(dir.path(), "a").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::Unsupported);
        assert_eq!(fs::read_to_string(&file).unwrap(), newer);
    }

    #[test]
    fn merging_keeps_the_newest_change_whatever_the_order() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut a = Store::open(one.path(), "a").unwrap();
        let mut b = Store::open(two.path(), "b").unwrap();
        a.apply(vec![set("items/x", "From a"), set("items/y", "Gone")])
            .unwrap();
        b.merge(a.entries().clone()).unwrap();
        // b has seen a's change, so its own is later, even with a slow clock.
        b.apply(vec![set("items/x", "From b"), remove("items/y")])
            .unwrap();
        a.apply(vec![set("items/z", "Also a")]).unwrap();

        let from_a = a.entries().clone();
        let changes = a.merge(b.entries().clone()).unwrap();
        assert_eq!(changes, [set("items/x", "From b"), remove("items/y")]);
        assert_eq!(b.merge(from_a).unwrap(), [set("items/z", "Also a")]);
        assert_eq!(a.entries(), b.entries());
        assert!(a.merge(b.entries().clone()).unwrap().is_empty());
    }
}
