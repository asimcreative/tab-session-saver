# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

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
