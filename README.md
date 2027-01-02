# Pure

A calm, minimal board for apps, ideas and the rest of your life. Built with Rust and [Tauri](https://tauri.app).

![Pure, showing a page called Apps with two rows of numbered cards, each row with its own columns](docs/screenshot.png)

- **Pages.** Each one is a separate board with its own background: a colour or your own image. Double-click the name of the open page to rename it or change these.
- **Rows and cards.** Every row has its own colour and its own columns. A column numbers its cards and shows the first five until you press **Show more**. A long card shows three lines until you select it. Columns stay wide enough to read, and a row with many of them slides sideways.
- **Links and images in notes.** A web address in a note becomes a link by itself. Paste an image into a note, drop it on a card or press **Add image**, and click it to see it large.
- **Click, double-click, type.** A click selects a card, and a double-click edits any name or card. Enter saves, and Command+Enter (Ctrl+Enter on Windows and Linux) starts a new line.
- **Many at once.** Drag from an empty spot to draw a lasso around cards, or Command-click them. Drag them together, and a line shows where they will land. One button copies their text, with the numbers.
- **From the keyboard.** The arrow keys go from card to card and to every plus, where Enter starts something new. With fn held down, they move the selected cards, or a row when its name has the focus. A keyboard without fn has Page Up, Page Down, Home and End for this.
- **Three styles.** Soft grey, or two in watercolour: Morning hills and Evening sky. Choose one in the options menu.
- **Folding and order.** Click beside a row's name to fold it into one line, or click a column's title to fold its cards, on all your Macs. Click again to open it. Drag a row by its name to move it up or down.
- **Your size and fonts.** Command with +, − or 0 changes the size. The options menu has ten fonts for titles. Each brings a text font that goes with it, and you can choose another.
- **Safe to tidy up.** Pure asks before it deletes a page, a row or a column, and every deletion can be undone for 10 seconds.
- **A copy every day.** On a Mac, Pure can save your board to iCloud Drive as a PDF at the same time each day.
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

Pure keeps one file for each Mac in a folder called `Pure` in iCloud Drive. The images from your notes and pages are in its `Images` folder. Please leave the folder as it is. Turning sync off on a Mac keeps its board but stops sharing changes.

## Daily backup

In the options menu on a Mac, turn on **Daily PDF backup** and choose the time. Do this on one Mac only. Pure then saves two files in iCloud Drive, in `Pure/Backup`, and replaces them every day:

- `Pure.pdf`, with every page of your board, to read or print. It shows Latin and Cyrillic letters. Other signs, such as emoji, become a dot, and images are left out.
- `Pure backup.json`, which **Restore from backup** in the same menu puts back. It uses the images in `Pure/Images`.

If the Mac is asleep or Pure is closed at that time, the backup is saved the next time Pure is running.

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

The images from your notes and pages are in the `images` folder beside it. Large photos are made smaller, to at most 2000 pixels, or 2880 for a background. An image that you remove stays in this folder and in iCloud Drive, so that undo and backups can bring it back.

To back up your board, close Pure and copy `board.json` and `images`.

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
| `src-tauri/src/images.rs` | Keeping the images of the notes and pages |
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
2. On GitHub, open **Actions > Release** and press **Run workflow**.
3. GitHub builds the Mac, Windows and Linux files and puts them in a draft release. Check it, then press **Publish release**. Installed apps find it the next time they start.

The repository must be public, or installed apps can't download updates.

## Licence

[MIT](LICENSE). The fonts are under the SIL Open Font License; see `ui/fonts`.
