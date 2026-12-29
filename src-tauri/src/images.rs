//! Keeps the images of the notes, each in a file of its own.
//!
//! An image is named after what is in it, so a file never changes and two
//! Macs can never disagree about one. A card holds only the names. With sync
//! on, the files are also kept in the shared folder.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};

use crate::{store::Doc, sync};

const MOST: usize = 20 * 1024 * 1024;

/// The images on this computer, inside Pure's own folder.
pub fn local(folder: &Path) -> PathBuf {
    folder.join("images")
}

/// Keeps an image and returns its name.
pub fn save(folder: &Path, bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MOST {
        return Err("the image is too big".into());
    }
    let id = name(bytes).ok_or("this kind of image is not supported")?;
    if !folder.join(&id).is_file() {
        write(folder, &id, bytes).map_err(|e| e.to_string())?;
    }
    Ok(id)
}

pub fn load(folder: &Path, id: &str) -> Result<Vec<u8>, String> {
    if !valid(id) {
        return Err("not an image".into());
    }
    fs::read(folder.join(id)).map_err(|e| e.to_string())
}

/// The names of the images that the board's cards hold.
pub fn used(docs: &BTreeMap<String, Doc>) -> BTreeSet<String> {
    docs.values()
        .filter_map(|doc| doc.get("images")?.as_array())
        .flatten()
        .filter_map(|image| image.get("id")?.as_str())
        .filter(|id| valid(id))
        .map(Into::into)
        .collect()
}

/// Copies the images in use that only one side has to the other side.
/// Returns whether any came to this computer. This can wait for iCloud to
/// download one, so the board must not be locked meanwhile.
pub fn share(folder: &Path, shared: &Path, used: &BTreeSet<String>) -> Result<bool, String> {
    if used.is_empty() {
        return Ok(false);
    }
    sync::prepare(shared)?;
    let shared = shared.join("Images");
    let (here, there) = (files(folder), files(&shared));
    let mut arrived = false;
    for id in used {
        match (here.contains(id), there.contains(id)) {
            (true, false) => {
                let hidden = shared.join(format!(".{id}.icloud"));
                if !hidden.exists() {
                    let bytes = fs::read(folder.join(id)).map_err(|e| e.to_string())?;
                    write(&shared, id, &bytes).map_err(sync::explain)?;
                }
            }
            (false, true) => {
                // A file that is still on its way is left for the next round.
                let whole = fs::read(shared.join(id))
                    .ok()
                    .filter(|bytes| name(bytes).as_ref() == Some(id));
                if let Some(bytes) = whole {
                    write(folder, id, &bytes).map_err(|e| e.to_string())?;
                    arrived = true;
                }
            }
            (false, false) => sync::download(&shared.join(format!(".{id}.icloud"))),
            (true, true) => {}
        }
    }
    Ok(arrived)
}

fn files(folder: &Path) -> BTreeSet<String> {
    fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(|file| file.ok()?.file_name().into_string().ok())
        .collect()
}

/// Writes the file completely before it gets its name.
fn write(folder: &Path, id: &str, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let new = folder.join(format!(".{id}.new"));
    let mut file = File::create(&new)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(new, folder.join(id))
}

/// The start of the content's SHA-256 and the kind of image, told by its
/// first bytes.
fn name(bytes: &[u8]) -> Option<String> {
    let kind = match bytes {
        [0xFF, 0xD8, 0xFF, ..] => "jpg",
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1A, b'\n', ..] => "png",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
        _ => return None,
    };
    let hash: String = Sha256::digest(bytes)
        .iter()
        .take(16)
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Some(format!("{hash}.{kind}"))
}

fn valid(id: &str) -> bool {
    id.split_once('.').is_some_and(|(hash, kind)| {
        hash.len() == 32
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && matches!(kind, "jpg" | "png" | "gif" | "webp")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nnot much of one";

    #[test]
    fn keeps_images_by_their_content() {
        let home = tempfile::tempdir().unwrap();
        let folder = local(home.path());
        let id = save(&folder, PNG).unwrap();
        assert!(valid(&id) && id.ends_with(".png"));
        assert_eq!(save(&folder, PNG).unwrap(), id);
        assert_eq!(load(&folder, &id).unwrap(), PNG);
        assert_eq!(files(&folder).len(), 1);
        assert!(save(&folder, b"<svg onload=alert(1)>").is_err());
        fs::write(home.path().join("board.json"), "secret").unwrap();
        assert!(load(&folder, "../board.json").is_err());
    }

    #[test]
    fn shares_the_images_in_use() {
        let (a, b, cloud) = (
            tempfile::tempdir().unwrap(),
            tempfile::tempdir().unwrap(),
            tempfile::tempdir().unwrap(),
        );
        let shared = cloud.path().join("Pure");
        let (used_one, loose) = (
            save(a.path(), PNG).unwrap(),
            save(a.path(), b"GIF89a").unwrap(),
        );
        let doc = json!({"title": "One", "images": [{"id": used_one, "w": 1, "h": 1}, {"id": "../x"}, 5]});
        let docs = BTreeMap::from([("items/1".to_string(), doc.as_object().cloned().unwrap())]);
        let ids = used(&docs);
        assert_eq!(ids.iter().collect::<Vec<_>>(), [&used_one]);

        assert!(!share(a.path(), &shared, &ids).unwrap());
        assert_eq!(files(&shared.join("Images")).len(), 1);
        assert!(!files(&shared.join("Images")).contains(&loose));

        // Half a file is not taken. It is once it is whole.
        let file = shared.join("Images").join(&used_one);
        fs::write(&file, &PNG[..12]).unwrap();
        assert!(!share(b.path(), &shared, &ids).unwrap());
        assert!(load(b.path(), &used_one).is_err());
        fs::write(&file, PNG).unwrap();
        assert!(share(b.path(), &shared, &ids).unwrap());
        assert!(!share(b.path(), &shared, &ids).unwrap());
        assert_eq!(load(b.path(), &used_one).unwrap(), PNG);

        // A lost shared file comes back from a Mac that has it.
        fs::remove_file(&file).unwrap();
        share(b.path(), &shared, &ids).unwrap();
        assert_eq!(fs::read(&file).unwrap(), PNG);
    }
}
