# Pure

A calm, minimal board for apps, ideas and the rest of your life. Built with Rust and [Tauri](https://tauri.app).

![Pure, showing a page called Apps with two rows of cards moving through three columns](docs/screenshot.png)

- **Pages.** Each one is a separate board, with its own columns and background colour. Click the name of the open page to rename it or pick its colour.
- **Items and cards.** Every item is a row with its own colour, and its cards move through the columns.
- **Just click and type.** Click any name to rename it, clear it to remove it, or press + to add more. Deleting can be undone for 10 seconds.
- **On all your Macs.** Turn on iCloud sync in the options menu, and your board is the same everywhere.
- **Yours.** No account and no tracking. Your board stays on your computer, and in your own iCloud if you want sync.

## Install

Download the file for your computer from the repository's **Releases** page:

| Computer | File |
|---|---|
| Mac, macOS 12 or later | `.dmg` |
| Windows 10 or 11 | `-setup.exe` |
| Linux | `.AppImage` or `.deb` |

The downloads are not signed with a paid developer certificate, so your computer warns you the first time:

- **Mac:** try to open Pure once, then go to System Settings > Privacy & Security and choose **Open Anyway**.
- **Windows:** choose **More info**, then **Run anyway**.

## Sync between Macs

1. Sign in to the same Apple Account on each Mac, with iCloud Drive turned on.
2. In Pure, open the options menu at the top right and turn on **Sync with iCloud**. Do this on each Mac.

If both Macs already have a board, the two are put together. After that, changes usually arrive within a minute, whenever iCloud delivers them. You can work without a connection: the newest change to each card, item, page or board's columns wins.

Pure keeps one file for each Mac in a folder called `Pure` in iCloud Drive. Please leave them there. Turning sync off on a Mac keeps its board but stops sharing changes.

## Update

When there is a new version, the options button turns teal. Open the menu and press **Update**: Pure downloads the update, checks its signature, installs it and opens again. On a Mac, keep Pure in the Applications folder, or it can't replace itself.

To do this, Pure asks GitHub for the newest version number each time it starts. It sends nothing about you or your board.

## Where your board is kept

In `board.json`, with the version before the last change beside it in `board.backup.json`:

| Computer | Folder |
|---|---|
| Mac | `~/Library/Application Support/life.pure.desktop` |
| Windows | `%APPDATA%\life.pure.desktop` |
| Linux | `~/.local/share/life.pure.desktop` |

To back up your board, close Pure and copy `board.json`.

## Build it yourself

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) for the Tauri command, and [Tauri's system packages](https://v2.tauri.app/start/prerequisites/).

```sh
npx @tauri-apps/cli@2 dev      # run it while you change it
npx @tauri-apps/cli@2 build    # make the app and its installer
```

The tests are in Rust: `cd src-tauri && cargo test`.

| Folder | What is in it |
|---|---|
| `ui/` | The board: plain HTML, CSS and JavaScript, with no build step |
| `src-tauri/src/store.rs` | Loading and saving the board safely |
| `src-tauri/src/sync.rs` | Sharing it through iCloud Drive |
| `src-tauri/src/update.rs` | Updating the app |
| `src-tauri/src/main.rs` | The window and its commands |

To try sync without iCloud, set `PURE_SYNC_FOLDER` to any folder that your computers share.

## Publish a release

Once, before the first release, make the key that signs updates and give it to GitHub. Without it, the installers are still made, but Pure can't update itself. You need the [GitHub command-line tool](https://cli.github.com):

```sh
scripts/setup-updates.sh
```

Then, for each release:

1. Set the new version in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, run `cargo check` in `src-tauri`, then commit and push. Skip this for the very first release.
2. On GitHub, open **Actions > Release** and press **Run workflow**. Pushing a tag with the same version, such as `v0.2.0`, does the same.
3. GitHub builds the Mac, Windows and Linux files and puts them in a draft release. Check it, then press **Publish release**. Installed apps find it the next time they start.

The repository must be public, or installed apps can't download updates.

## Licence

[MIT](LICENSE). The fonts, Saira and Exo 2, are under the SIL Open Font License; see `ui/fonts`.
