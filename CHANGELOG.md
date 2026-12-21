# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## 1.0.2 - 2026-12-21

### Fixed

- Import: a session whose `createdAt` or `updatedAt` lies in the future now gets the import time instead. A future date kept the session at the top of the list for good, and a value past the largest date JavaScript can hold produced the name "undefined NaN undefined NaN, NaN:NaN".
- A renamed autosave is no longer deleted by the autosave rotation. It kept counting as an autosave, so a session named "Thesis sources" disappeared after the next few autosaves. Renaming now turns it into a normal session, and the popup says so.
- "Open this window" said "Opened 2 tabs." without mentioning the tabs that could not be opened, such as `file://` pages without file access; only "Restore" reported them. Both now use the same message, and it is shown as an error when nothing opened. A window with one tab is no longer labelled "1 tabs".

## 1.0.1 - 2026-12-16

### Fixed

- Saves that went over the `chrome.storage.local` quota (`QUOTA_BYTES quota exceeded`) were not handled: autosave errors were swallowed, so snapshots stopped without any sign. Failed writes now become a clear "Storage is full" error. Autosave and the save-window shortcut record it and mark the toolbar icon with a red **!**; the popup shows the message with a link to the storage options, and clears it once a save works again or sessions are deleted.
- Errors from saving in the popup (save, rename, delete, undo), from changing settings and from deleting sessions on the options page are shown instead of being left as unhandled promise rejections.

### Changed

- The "save the current window" shortcut is now <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd>. <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> is also used by Dark Mode Everywhere Lite, and Chrome gives a suggested key to only one extension. Existing installs keep whatever key Chrome already assigned; change it at `chrome://extensions/shortcuts`.

### Added

- Tests for the storage-full path (a fake storage area that rejects with the quota error) and a manifest test for the version and shortcuts.

## [1.0.0] - 2026-12-16

### Added

- Save the current window or all windows as a named session, from the popup or with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>.
- Restore a session into new windows with pinned tabs and tab groups (title, colour, collapsed state); restore a single window or a single tab.
- Search across session names, tab titles and URLs with highlighted matches; filter saved sessions and autosaves.
- Inline rename and delete with undo.
- Periodic autosave with `chrome.alarms` (5 minutes to 2 hours, current or all windows, keep the last 1 to 50), skipping unchanged snapshots.
- JSON export and validated import, including plain URL lists and `url | title` lists.
- Storage usage and cleanup on the options page, light/dark/system theme.
- Unit tests, a Playwright smoke test and a dependency-free `npm run zip`.
