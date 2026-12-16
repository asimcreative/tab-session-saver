'use strict';

// Service worker: periodic autosave with chrome.alarms, restoring sessions
// (the popup closes as soon as a new window takes focus, so restores run
// here) and the "save window" keyboard shortcut.

importScripts('lib/sessions.js', 'lib/settings.js', 'lib/browser.js');

const S = self.TabSessions;
const Settings = self.TabSettings;
const Browser = self.TabBrowser;

const ALARM = 'autosave';
const TITLE = 'Tab Session Saver';
const ERROR_COLOR = '#d93025';

/**
 * Records a failed save (for example "storage is full") so the popup can
 * explain it, and marks the toolbar icon with "!" so it is noticed even when
 * the failure came from a background autosave.
 */
async function reportSaveError(error, source) {
  console.warn(`${TITLE}: ${source} failed:`, error && error.message);
  if (!Settings.isStorageError(error)) return false;
  try {
    const flag = await Settings.recordStorageError(error, source);
    await chrome.action.setBadgeBackgroundColor({ color: ERROR_COLOR });
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setTitle({ title: `${TITLE}: ${Settings.storageErrorText(flag)}` });
  } catch (e) {
    console.error(`${TITLE}: could not record the save error`, e);
  }
  return true;
}

/** Clears the warning after a save went through. */
async function clearSaveError() {
  try {
    if (!(await Settings.getStorageError())) return;
    await Settings.clearStorageError();
    await chrome.action.setBadgeText({ text: '' });
    await chrome.action.setTitle({ title: TITLE });
  } catch (e) {
    /* nothing to clear */
  }
}

async function syncAlarm() {
  const settings = await Settings.getSettings();
  if (!settings.autosave) {
    await chrome.alarms.clear(ALARM);
    return null;
  }
  const existing = await chrome.alarms.get(ALARM);
  if (!existing || existing.periodInMinutes !== settings.autosaveMinutes) {
    await chrome.alarms.create(ALARM, {
      delayInMinutes: settings.autosaveMinutes,
      periodInMinutes: settings.autosaveMinutes
    });
  }
  return chrome.alarms.get(ALARM);
}

/**
 * Saves an automatic snapshot unless nothing changed since the last one.
 * A failure (such as a full storage quota) is reported, then rethrown.
 */
async function autosave(now) {
  try {
    const ts = now || Date.now();
    const settings = await Settings.getSettings();
    const windows = await Browser.captureWindows(settings.autosaveScope);
    if (!windows.length) return { saved: false, reason: 'No tabs to save.' };
    const snapshot = S.createSession({ windows, kind: 'auto', now: ts });
    let changed = false;
    await Settings.updateSessions((list) => {
      const result = S.addAutosave(list, snapshot, settings.autosaveLimit, ts);
      changed = result.changed;
      return result.sessions;
    });
    await clearSaveError();
    return { saved: changed, reason: changed ? '' : 'Nothing changed since the last autosave.' };
  } catch (error) {
    await reportSaveError(error, 'autosave');
    throw error;
  }
}

async function saveWindow(windowId, name) {
  const windows = await Browser.captureWindows('window', windowId);
  if (!windows.length) throw new Error('This window has no tabs to save.');
  const session = S.createSession({ windows, name });
  await Settings.updateSessions((list) => S.addSession(list, session));
  await clearSaveError();
  return { id: session.id };
}

async function findSession(id) {
  const session = (await Settings.getSessions()).find((s) => s.id === id);
  if (!session) throw new Error('That session no longer exists.');
  return session;
}

async function handle(message) {
  switch (message && message.type) {
    case 'restore':
      return Browser.restoreSession(await findSession(message.id));
    case 'restoreWindow': {
      const session = await findSession(message.id);
      const win = session.windows[message.windowIndex];
      if (!win) throw new Error('That window is not in the session.');
      return Browser.restoreWindow(win, true);
    }
    case 'restoreTab': {
      const session = await findSession(message.id);
      const win = session.windows[message.windowIndex];
      const tab = win && win.tabs[message.tabIndex];
      if (!tab) throw new Error('That tab is not in the session.');
      return Browser.openTab(tab, message.windowId);
    }
    case 'autosaveNow':
      return autosave();
    default:
      throw new Error('Unknown request.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(message).then(
    (result) => sendResponse({ ok: true, result }),
    (error) => sendResponse({ ok: false, error: error.message })
  );
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  syncAlarm();
});
chrome.runtime.onStartup.addListener(() => {
  syncAlarm();
});

chrome.storage.onChanged.addListener((changes, area) => {
  // The popup or options page cleared the warning (sessions were deleted).
  if (area === 'session' && changes[Settings.ERROR_KEY] && !changes[Settings.ERROR_KEY].newValue) {
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
    chrome.action.setTitle({ title: TITLE }).catch(() => {});
  }
  if (area !== 'local' || !changes.settings) return;
  syncAlarm();
  const limit = Settings.normalizeSettings(changes.settings.newValue).autosaveLimit;
  Settings.updateSessions((list) => S.pruneAutosaves(list, limit)).catch((error) => reportSaveError(error, 'options'));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  // autosave() has already recorded and flagged the error; nothing to add.
  if (alarm.name === ALARM) autosave().catch(() => {});
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'save-window') return;
  saveWindow(tab ? tab.windowId : undefined).then(
    () => flash(tab, true),
    // A storage error keeps its "!" on the icon until a save works again.
    (error) => reportSaveError(error, 'shortcut').then((flagged) => flagged || flash(tab, false))
  );
});

async function flash(tab, ok) {
  const details = tab && Number.isInteger(tab.id) ? { tabId: tab.id } : {};
  try {
    await chrome.action.setBadgeBackgroundColor({ ...details, color: ok ? '#00a67d' : '#d93025' });
    await chrome.action.setBadgeText({ ...details, text: ok ? '✓' : '!' });
    setTimeout(() => chrome.action.setBadgeText({ ...details, text: '' }).catch(() => {}), 1500);
  } catch (e) {
    /* the tab may have closed */
  }
}
