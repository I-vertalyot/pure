//! Syncs the board between Macs through a folder in iCloud Drive.
//!
//! Each device writes only its own file there, so iCloud never has two
//! versions of a file to choose from. Every device reads all the files and
//! merges them.

use std::{
    collections::HashMap,
    env, fs, io,
    path::{Path, PathBuf},
    time::SystemTime,
};

use crate::store::{self, Change, Entries, Store};

/// The folder that holds the shared files, if this computer can have one.
pub fn folder() -> Option<PathBuf> {
    // Lets the tests, and people with another synced folder, choose their own.
    if let Some(folder) = env::var_os("PURE_SYNC_FOLDER") {
        return Some(folder.into());
    }
    if cfg!(target_os = "macos") {
        let home = PathBuf::from(env::var_os("HOME")?);
        return Some(home.join("Library/Mobile Documents/com~apple~CloudDocs/Pure"));
    }
    None
}

pub struct Syncer {
    pub folder: PathBuf,
    device: String,
    /// The files already merged, as they were then.
    seen: HashMap<PathBuf, (SystemTime, u64)>,
    /// What this device's own file holds.
    shared: Option<Entries>,
}

impl Syncer {
    pub fn new(folder: PathBuf, device: &str) -> Self {
        Self {
            folder,
            device: device.into(),
            seen: HashMap::new(),
            shared: None,
        }
    }

    /// Reads the files that changed since the last time. This can wait for
    /// iCloud to download one, so the board must not be locked meanwhile.
    pub fn receive(&mut self) -> Result<Vec<Entries>, String> {
        prepare(&self.folder)?;
        let own = self.own_file();
        let (mut received, mut found_own, mut too_new) = (Vec::new(), false, false);
        for item in fs::read_dir(&self.folder).map_err(explain)? {
            let path = item.map_err(explain)?.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.starts_with('.') {
                // Older versions of macOS leave ".name.json.icloud" in place
                // of a file that is not downloaded yet.
                if name.ends_with(".json.icloud") {
                    download(&path);
                }
                continue;
            }
            if !name.ends_with(".json") {
                continue;
            }
            found_own |= path == own;
            let Ok(info) = fs::metadata(&path) else {
                continue;
            };
            let state = (info.modified().map_err(explain)?, info.len());
            if self.seen.get(&path) == Some(&state) {
                continue;
            }
            match store::read(&path, name) {
                Ok(entries) => {
                    if path == own {
                        self.shared = Some(entries.clone());
                    }
                    received.push(entries);
                    self.seen.insert(path, state);
                }
                Err(e) if e.kind() == io::ErrorKind::Unsupported => too_new = true,
                // Not complete yet, or gone again: the next round tries again.
                Err(_) => {}
            }
        }
        if !found_own {
            self.shared = None;
        }
        if too_new && received.is_empty() {
            return Err("Another Mac has a newer version of Pure. Update this one too.".into());
        }
        Ok(received)
    }

    /// Writes this device's file, if the board has something that it lacks.
    pub fn send(&mut self, entries: &Entries) -> Result<(), String> {
        if self.shared.as_ref() == Some(entries) {
            return Ok(());
        }
        prepare(&self.folder)?;
        let (own, new) = (
            self.own_file(),
            self.folder.join(format!(".{}.new", self.device)),
        );
        store::write(&new, entries).map_err(explain)?;
        fs::rename(&new, own).map_err(explain)?;
        self.shared = Some(entries.clone());
        Ok(())
    }

    fn own_file(&self) -> PathBuf {
        self.folder.join(format!("{}.json", self.device))
    }
}

/// Makes the shared folder, if iCloud Drive is there to hold it.
pub fn prepare(folder: &Path) -> Result<(), String> {
    if !folder.parent().is_some_and(Path::is_dir) {
        return Err(
            "iCloud Drive is off on this Mac. Turn it on in System Settings, under your name."
                .into(),
        );
    }
    fs::create_dir_all(folder).map_err(explain)
}

/// Asks iCloud for a file that is not on this Mac yet, by its placeholder.
pub fn download(placeholder: &Path) {
    if placeholder.exists() {
        let _ = std::process::Command::new("/usr/bin/brctl")
            .arg("download")
            .arg(placeholder)
            .status();
    }
}

/// Merges what was received and returns what changed on this board.
pub fn merge(store: &mut Store, received: Vec<Entries>) -> Result<Vec<Change>, String> {
    let mut changes = Vec::new();
    for entries in received {
        changes.extend(store.merge(entries).map_err(explain)?);
    }
    Ok(changes)
}

pub fn explain(error: io::Error) -> String {
    if error.kind() == io::ErrorKind::PermissionDenied {
        return "Pure may not open iCloud Drive. Allow it in System Settings > Privacy & Security > Files and Folders.".into();
    }
    format!("iCloud Drive could not be used: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::tests::{remove, set, title};
    use tempfile::TempDir;

    struct Mac {
        store: Store,
        syncer: Syncer,
        _home: TempDir,
    }

    impl Mac {
        fn new(cloud: &TempDir, device: &str) -> Self {
            let home = tempfile::tempdir().unwrap();
            Self {
                store: Store::open(home.path(), device).unwrap(),
                syncer: Syncer::new(cloud.path().join("Pure"), device),
                _home: home,
            }
        }

        fn sync(&mut self) -> usize {
            let received = self.syncer.receive().unwrap();
            let changes = merge(&mut self.store, received).unwrap();
            self.syncer.send(self.store.entries()).unwrap();
            changes.len()
        }
    }

    #[test]
    fn two_macs_end_up_the_same() {
        let cloud = tempfile::tempdir().unwrap();
        let (mut a, mut b) = (Mac::new(&cloud, "a"), Mac::new(&cloud, "b"));
        a.store
            .apply(vec![set("items/1", "One"), set("items/2", "Two")])
            .unwrap();
        b.store.apply(vec![set("items/3", "Three")]).unwrap();
        a.sync();
        assert_eq!(b.sync(), 2);
        assert_eq!(a.sync(), 1);

        // Both change the board before either has synced.
        a.store.apply(vec![remove("items/1")]).unwrap();
        b.store.apply(vec![set("items/2", "Two, later")]).unwrap();
        for mac in [&mut a, &mut b] {
            mac.sync();
        }
        a.sync();
        assert_eq!(a.store.entries(), b.store.entries());
        assert_eq!(title(&a.store, "items/1"), None);
        assert_eq!(title(&a.store, "items/2").as_deref(), Some("Two, later"));

        // With nothing new, nothing is read or written.
        assert_eq!((a.sync(), b.sync()), (0, 0));
        assert!(a.syncer.receive().unwrap().is_empty());
    }

    #[test]
    fn a_new_mac_gets_everything_and_lost_files_come_back() {
        let cloud = tempfile::tempdir().unwrap();
        let mut a = Mac::new(&cloud, "a");
        a.store.apply(vec![set("items/1", "One")]).unwrap();
        a.sync();
        fs::remove_dir_all(cloud.path().join("Pure")).unwrap();
        a.sync();
        let mut b = Mac::new(&cloud, "b");
        assert_eq!(b.sync(), 1);
        assert_eq!(title(&b.store, "items/1").as_deref(), Some("One"));
    }

    #[test]
    fn other_files_and_unfinished_ones_are_skipped() {
        let cloud = tempfile::tempdir().unwrap();
        let mut a = Mac::new(&cloud, "a");
        a.sync();
        let folder = cloud.path().join("Pure");
        fs::write(folder.join("half.json"), r#"{"version":2,"do"#).unwrap();
        fs::write(folder.join("notes.txt"), "hello").unwrap();
        assert_eq!(a.sync(), 0);
        fs::write(folder.join("newer.json"), r#"{"version":9,"docs":{}}"#).unwrap();
        assert!(a.syncer.receive().unwrap_err().contains("newer version"));
    }

    #[test]
    fn says_when_icloud_drive_is_off() {
        let mut syncer = Syncer::new("/no such place/Pure".into(), "a");
        assert!(syncer.receive().unwrap_err().contains("is off"));
    }
}
