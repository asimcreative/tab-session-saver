# Tab Session Saver: save and restore Chrome tab sessions and tab groups

Tab Session Saver is a free, open-source Chrome extension for anyone with too many tabs that saves the tabs of one window or all windows as a named session, then lets you search, restore, export or autosave them, with pinned tabs and tab groups kept. Built by [Muhammad Asim Saleem](https://www.asimsaleem.dev).

**Install:** `git clone https://github.com/asimcreative/tab-session-saver.git`, then load the `extension` folder unpacked ([steps below](#install)). It is not on the Chrome Web Store yet.

[![CI](https://github.com/asimcreative/tab-session-saver/actions/workflows/ci.yml/badge.svg)](https://github.com/asimcreative/tab-session-saver/actions/workflows/ci.yml)
![Manifest V3](https://img.shields.io/badge/manifest-v3-00a67d)
![License: MIT](https://img.shields.io/badge/license-MIT-00a67d)
![No tracking](https://img.shields.io/badge/tracking-none-00a67d)

Too many tabs for today, but you will need them tomorrow? Save the window, close it, and bring it back later exactly as it was: same order, same pinned tabs, same tab groups with their names and colours.

| Light | Dark |
| --- | --- |
| ![Tab Session Saver popup in light mode with a saved session and its tabs, the search box and the Save button](docs/popup-light.png) | ![Tab Session Saver popup in dark mode](docs/popup-dark.png) |

## Features

- **Save** the current window or all windows as a named session (the name is optional; a date is used otherwise). Shortcut: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> saves the current window without opening the popup. You can change both shortcuts at `chrome://extensions/shortcuts`.
- **Restore** a session into new windows, one browser window per saved window, with pinned tabs and **tab groups** (title, colour, collapsed state).
- **Restore a single tab** into the current window, or one window of a multi-window session.
- **Search** across session names, tab titles and URLs; matching tabs are highlighted. Press <kbd>/</kbd> to jump to the search box.
- **Filter** saved sessions and autosaves, **rename** inline (<kbd>Enter</kbd> saves, <kbd>Esc</kbd> cancels) and **delete with undo**.
- **Periodic autosave** with the alarms API: every 5 minutes to 2 hours, of the last used window or all windows, keeping only the last N autosaves (1 to 50). Identical snapshots are not stored twice. Rename an autosave to keep it: it becomes a normal session and is no longer removed.
- **Export** all sessions to JSON and **import** them back. Plain text lists of URLs (`url` or `url | title` per line, blank lines between windows) import too.
- Storage usage at a glance, plus one-click cleanup of autosaves. Chrome gives extension storage about 10 MB; if a save or an autosave does not fit, the toolbar icon shows a red **!** and the popup explains that storage is full and that deleting old sessions (or keeping fewer autosaves) frees space.
- Light, dark or system theme, full keyboard support. Open the popup with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>.

### Why autosave instead of "save on close"?

Extensions are not given a reliable moment to run while the browser shuts down, so a save-on-exit feature would silently lose data. Tab Session Saver takes a snapshot on a timer instead, which is predictable and survives crashes too.

## Install

The extension is not in a store yet. Load it unpacked:

1. Download or clone this repository.
2. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and pick the `extension` folder.
5. Pin **Tab Session Saver** to the toolbar.

![Tab Session Saver options page with autosave interval, number of autosaves to keep, export and import](docs/options.png)

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `tabs` | Read the address, title and pinned state of your tabs when you save a session or an autosave runs, and open them again on restore. This is the core of the extension. |
| `tabGroups` | Read the name, colour and collapsed state of tab groups when saving, and set them again when restoring. Without it, groups would be lost. |
| `storage` | Keep your sessions and settings in the browser's local extension storage on this device. |
| `alarms` | Run the periodic autosave, even when the popup is closed. |

No host permissions, no content scripts, no remote code and no network requests. Incognito windows are never saved.

## Privacy

Sessions never leave your device unless you export them yourself. There are no analytics and no servers. See [PRIVACY.md](PRIVACY.md).

## FAQ

### How do I save all open tabs in Chrome and restore them later?

Open the popup and save the current window or all windows as a session, or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> to save the current window straight away. Restore opens each saved window again with the same tab order, pinned tabs and tab groups.

### What data does the extension read, and does it send anything?

It reads the address, title and pinned state of your tabs, and the name and colour of tab groups, when you save a session or an autosave runs. Sessions are stored in the browser's local extension storage on this device and never leave it unless you export them; there are no analytics, servers or network requests, and incognito windows are never saved.

### How do I install it from GitHub?

It is not on the Chrome Web Store yet. Clone or download this repository, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder. Full steps are in [Install](#install).

### What are the keyboard shortcuts?

<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> opens the popup and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> saves the current window without opening it. In the popup, <kbd>/</kbd> jumps to the search box. Change the shortcuts at `chrome://extensions/shortcuts`.

### Which browsers are supported?

Chrome, Edge and Brave version 102 or newer (Manifest V3). Firefox and Safari are not supported.

### Does it save tabs automatically when the browser closes?

No, because extensions are not given a reliable moment to run during shutdown. Instead it can autosave on a timer, every 5 minutes to 2 hours, keeping the last 1 to 50 autosaves.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm test        # unit tests (node:test) for the session model, import/export and settings
npm run smoke   # loads the extension in Chromium with Playwright and runs the full save/restore flow
npm run zip     # packs extension/ into dist/tab-session-saver-1.0.2.zip
npm run icons   # re-renders the PNG icons from assets/icon.svg
```

The smoke test uses Playwright's Chromium (`npx playwright install chromium`) or any Chromium set with `CHROMIUM_PATH`. Branded Chrome no longer loads unpacked extensions from the command line. `SMOKE_SCREENSHOTS=.smoke npm run smoke` also saves screenshots.

### Project layout

```
extension/
  manifest.json
  background.js        autosave alarm, restores, keyboard shortcut
  lib/sessions.js      session model: snapshots, search, autosave rotation (pure, tested)
  lib/transfer.js      export and validated import (pure, tested)
  lib/settings.js      settings validation and storage helpers (tested)
  lib/browser.js       the only code that calls the tabs, windows and tab groups APIs
  popup/               toolbar popup
  options/             autosave, backup and storage page
  ui/                  shared theme script and styles
scripts/               icon build, zip packer, smoke test
test/                  unit tests
```

Data format: `chrome.storage.local` holds `sessions` (an array) and `settings`. Each session stores windows, each window stores tabs (`url`, `title`, `pinned`, `groupId`) and groups (`id`, `title`, `color`, `collapsed`). Exports wrap the same array as `{ "format": "tab-session-saver", "version": 1, "exportedAt", "sessions" }`.

## Roadmap

- Update a saved session from the current window
- Lazy restore (open tabs unloaded until clicked)
- Drag tabs between sessions, merge sessions
- Optional sync of small sessions with `chrome.storage.sync`
- Firefox build

## License

[MIT](LICENSE) © 2026 Muhammad Asim Saleem

Developed by [Asim Saleem](https://www.asimsaleem.dev).
