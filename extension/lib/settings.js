/*
 * Autosave settings and the storage helpers used by every extension page.
 * Everything lives in chrome.storage.local under two keys:
 *   sessions: Session[]   settings: Settings
 * The last failed write is flagged in chrome.storage.session (storageError),
 * so the popup can show it even when the failure happened in the background.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TabSettings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const INTERVALS = [5, 10, 15, 30, 60, 120];
  const MIN_LIMIT = 1;
  const MAX_LIMIT = 50;

  const DEFAULT_SETTINGS = Object.freeze({
    autosave: true, // periodic snapshots with chrome.alarms
    autosaveMinutes: 15,
    autosaveLimit: 5, // autosaves kept; the oldest are removed
    autosaveScope: 'window' // 'window' = last focused window, 'all' = every normal window
  });

  function normalizeSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const limit = Math.round(Number(input.autosaveLimit));
    return {
      autosave: typeof input.autosave === 'boolean' ? input.autosave : DEFAULT_SETTINGS.autosave,
      autosaveMinutes: INTERVALS.includes(Number(input.autosaveMinutes))
        ? Number(input.autosaveMinutes)
        : DEFAULT_SETTINGS.autosaveMinutes,
      autosaveLimit: Number.isFinite(limit) ? Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, limit)) : DEFAULT_SETTINGS.autosaveLimit,
      autosaveScope: input.autosaveScope === 'all' ? 'all' : 'window'
    };
  }

  // -------------------------------------------------------------------------
  // chrome.storage.local helpers (area can be swapped in tests)
  // -------------------------------------------------------------------------

  function area(storage) {
    return storage || chrome.storage.local;
  }

  // -------------------------------------------------------------------------
  // Write errors. chrome.storage.local holds about 10 MB (QUOTA_BYTES); a
  // write over it rejects with "QUOTA_BYTES quota exceeded", the same text
  // callback-style code would find in chrome.runtime.lastError.
  // -------------------------------------------------------------------------

  const STORAGE_FULL_MESSAGE =
    'Storage is full, so this could not be saved. Delete old sessions or keep fewer autosaves (Options), then try again.';
  const ERROR_KEY = 'storageError';

  function errorText(error) {
    if (!error) return '';
    if (typeof error === 'string') return error;
    return String(error.message || error);
  }

  function isQuotaError(error) {
    return /quota/i.test(errorText(error));
  }

  /** Wraps a storage failure in an Error with a message people can act on. */
  function toStorageError(error) {
    const quota = isQuotaError(error);
    const wrapped = new Error(quota ? STORAGE_FULL_MESSAGE : `Could not save to browser storage: ${errorText(error) || 'unknown error'}.`);
    wrapped.quota = quota;
    wrapped.cause = error;
    return wrapped;
  }

  /** True for errors that came from a storage write (see write below). */
  function isStorageError(error) {
    return !!error && typeof error.quota === 'boolean';
  }

  async function write(values, storage) {
    try {
      await area(storage).set(values);
    } catch (error) {
      throw toStorageError(error);
    }
  }

  // The flag lives in session storage (memory only, its own quota), so it can
  // still be written when local storage is full.
  function flagArea(storage) {
    return storage || chrome.storage.session || chrome.storage.local;
  }

  async function recordStorageError(error, source, now, storage) {
    const flag = { message: errorText(error), quota: !!(error && error.quota), source, at: now || Date.now() };
    await flagArea(storage).set({ [ERROR_KEY]: flag });
    return flag;
  }

  async function getStorageError(storage) {
    const result = await flagArea(storage).get({ [ERROR_KEY]: null });
    return result[ERROR_KEY] || null;
  }

  async function clearStorageError(storage) {
    await flagArea(storage).remove(ERROR_KEY);
  }

  function storageErrorText(flag) {
    if (!flag) return '';
    const what = flag.source === 'autosave' ? 'Autosave failed.' : flag.source === 'shortcut' ? 'Saving with the shortcut failed.' : 'Saving failed.';
    return `${what} ${flag.message}`;
  }

  async function getSessions(storage) {
    const { sessions } = await area(storage).get({ sessions: [] });
    return Array.isArray(sessions) ? sessions : [];
  }

  async function setSessions(sessions, storage) {
    await write({ sessions }, storage);
    return sessions;
  }

  // Serialises read-modify-write updates made from the same page or worker.
  let queue = Promise.resolve();

  /** Applies fn(sessions) -> sessions and saves the result. Returns the saved list. */
  function updateSessions(fn, storage) {
    const job = queue.then(async () => setSessions(await fn(await getSessions(storage)), storage));
    queue = job.catch(() => {});
    return job;
  }

  async function getSettings(storage) {
    const { settings } = await area(storage).get({ settings: {} });
    return normalizeSettings(settings);
  }

  async function setSettings(values, storage) {
    const settings = normalizeSettings(values);
    await write({ settings }, storage);
    return settings;
  }

  return {
    INTERVALS,
    MIN_LIMIT,
    MAX_LIMIT,
    DEFAULT_SETTINGS,
    normalizeSettings,
    getSessions,
    setSessions,
    updateSessions,
    getSettings,
    setSettings,
    STORAGE_FULL_MESSAGE,
    ERROR_KEY,
    isQuotaError,
    isStorageError,
    toStorageError,
    recordStorageError,
    getStorageError,
    clearStorageError,
    storageErrorText
  };
});
