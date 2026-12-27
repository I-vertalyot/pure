//! What this computer remembers besides the board. It is never synced.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::backup::Backup;

#[derive(Debug, Serialize, Deserialize)]
pub struct Settings {
    /// Names this computer's changes and its file in the shared folder.
    pub device: String,
    pub sync: bool,
    #[serde(default)]
    pub backup: Backup,
    #[serde(skip)]
    file: PathBuf,
}

impl Settings {
    pub fn open(folder: &Path) -> Self {
        let file = folder.join("settings.json");
        let saved = fs::read(&file)
            .ok()
            .and_then(|text| serde_json::from_slice::<Self>(&text).ok());
        match saved {
            Some(saved) => Self { file, ..saved },
            None => {
                let new = Self {
                    device: new_id(),
                    sync: false,
                    backup: Backup::default(),
                    file,
                };
                // Without a saved id, the next start simply makes another.
                let _ = new.save();
                new
            }
        }
    }

    pub fn save(&self) -> io::Result<()> {
        if let Some(folder) = self.file.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::write(&self.file, serde_json::to_vec_pretty(self)?)
    }
}

/// Different on every computer: the standard library seeds its hashers with
/// random numbers, and the time is added to be sure.
fn new_id() -> String {
    use std::hash::{BuildHasher, RandomState};
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!("mac-{:016x}", RandomState::new().hash_one(time))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_same_device_and_choice() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("new");
        let mut first = Settings::open(&folder);
        assert!(!first.sync);
        first.sync = true;
        first.save().unwrap();
        let second = Settings::open(&folder);
        assert_eq!(second.device, first.device);
        assert!(second.sync);
        assert_ne!(new_id(), new_id());
    }

    #[test]
    fn opens_settings_from_before_backups() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("settings.json"),
            r#"{"device":"mac-1","sync":true}"#,
        )
        .unwrap();
        let settings = Settings::open(dir.path());
        assert_eq!(settings.device, "mac-1");
        assert!(settings.sync && !settings.backup.on);
    }
}
