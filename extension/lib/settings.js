/*
 * Autosave settings and the storage helpers used by every extension page.
 * Everything lives in chrome.storage.local under two keys:
 *   sessions: Session[]   settings: Settings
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

  async function getSessions(storage) {
    const { sessions } = await area(storage).get({ sessions: [] });
    return Array.isArray(sessions) ? sessions : [];
  }

  async function setSessions(sessions, storage) {
    await area(storage).set({ sessions });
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
    await area(storage).set({ settings });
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
    setSettings
  };
});
