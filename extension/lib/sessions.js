/*
 * Session model: pure functions with no browser APIs, shared by the service
 * worker, the popup and the options page, and unit-tested in Node.
 *
 * Session = {
 *   id, name, kind: 'manual' | 'auto', createdAt, updatedAt,
 *   windows: [{ tabs: [{ url, title, pinned, groupId }], groups: [{ id, title, color, collapsed }] }]
 * }
 * groupId on a tab refers to groups[].id in the same window (or null).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TabSessions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
  const BLANK_URLS = /^(about:blank|about:newtab|chrome:\/\/newtab\/?|edge:\/\/newtab\/?|brave:\/\/newtab\/?|chrome-search:\/\/local-ntp\/.*)$/i;
  const BLOCKED_SCHEMES = /^(javascript|data|blob|vbscript):/i;
  const MAX_NAME = 120;
  const MAX_TITLE = 500;
  const MAX_URL = 8192;

  // -------------------------------------------------------------------------
  // Small helpers
  // -------------------------------------------------------------------------

  function makeId(now, random) {
    const r = (random || Math.random)().toString(36).slice(2, 8).padEnd(6, '0');
    return 's' + Math.floor(now || Date.now()).toString(36) + r;
  }

  function cleanText(value, max) {
    return String(value == null ? '' : value)
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  /** True for URLs worth saving: not empty, not a blank or new-tab page. */
  function isSaveableUrl(url) {
    return typeof url === 'string' && url.length > 0 && url.length <= MAX_URL && !BLANK_URLS.test(url);
  }

  /** True for URLs an extension may open again. */
  function isRestorableUrl(url) {
    if (!isSaveableUrl(url) || BLOCKED_SCHEMES.test(url)) return false;
    try {
      new URL(url);
      return true;
    } catch (e) {
      return false;
    }
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const pad2 = (n) => String(n).padStart(2, '0');

  function formatDate(ts) {
    const d = new Date(ts);
    return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  /** "Wed 16 Dec 2026, 14:05" for manual saves, "Autosave · …" for automatic ones. */
  function defaultName(ts, kind) {
    return (kind === 'auto' ? 'Autosave · ' : '') + formatDate(ts);
  }

  /** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago" or a date. */
  function relativeTime(ts, now) {
    const diff = Math.max(0, (now || Date.now()) - ts);
    const min = Math.floor(diff / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days} days ago`;
    const d = new Date(ts);
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  /**
   * Turns chrome.windows.getAll({ populate: true }) results into session windows.
   * groupsById maps a browser tab group id to { title, color, collapsed }.
   * Incognito windows and blank tabs are left out; empty windows are dropped.
   */
  function snapshotWindows(browserWindows, groupsById) {
    const lookup = groupsById || {};
    const windows = [];
    for (const win of browserWindows || []) {
      if (!win || win.incognito || (win.type && win.type !== 'normal')) continue;
      const localIds = new Map();
      const groups = [];
      const tabs = [];
      for (const tab of win.tabs || []) {
        const url = tab.url || tab.pendingUrl;
        if (!isSaveableUrl(url)) continue;
        let groupId = null;
        if (Number.isInteger(tab.groupId) && tab.groupId >= 0 && !tab.pinned) {
          if (!localIds.has(tab.groupId)) {
            const info = lookup[tab.groupId] || {};
            localIds.set(tab.groupId, groups.length);
            groups.push({
              id: groups.length,
              title: cleanText(info.title, MAX_NAME),
              color: GROUP_COLORS.includes(info.color) ? info.color : 'grey',
              collapsed: !!info.collapsed
            });
          }
          groupId = localIds.get(tab.groupId);
        }
        tabs.push({ url, title: cleanText(tab.title, MAX_TITLE) || url, pinned: !!tab.pinned, groupId });
      }
      if (tabs.length) windows.push({ tabs, groups });
    }
    return windows;
  }

  function createSession({ name, windows, kind, now, id }) {
    const ts = now || Date.now();
    const type = kind === 'auto' ? 'auto' : 'manual';
    return {
      id: id || makeId(ts),
      name: cleanText(name, MAX_NAME) || defaultName(ts, type),
      kind: type,
      createdAt: ts,
      updatedAt: ts,
      windows: windows || []
    };
  }

  function countTabs(session) {
    return (session.windows || []).reduce((sum, w) => sum + w.tabs.length, 0);
  }

  function countGroups(session) {
    return (session.windows || []).reduce((sum, w) => sum + (w.groups ? w.groups.length : 0), 0);
  }

  /** "1 tab", "12 tabs" */
  function tabCount(n) {
    return `${n} tab${n === 1 ? '' : 's'}`;
  }

  /** What to tell the user after a restore that returned { opened, failed }. */
  function restoreText({ opened, failed }) {
    if (!opened) return failed === 1 ? 'The tab could not be opened.' : `None of the ${tabCount(failed)} could be opened.`;
    return `Opened ${tabCount(opened)}${failed ? `, ${failed} could not be opened` : ''}.`;
  }

  /** "12 tabs · 2 windows · 3 groups" */
  function summary(session) {
    const windows = session.windows.length;
    const groups = countGroups(session);
    const parts = [tabCount(countTabs(session))];
    if (windows > 1) parts.push(`${windows} windows`);
    if (groups) parts.push(`${groups} group${groups === 1 ? '' : 's'}`);
    return parts.join(' · ');
  }

  /** A string that is equal for sessions with the same tabs, pins and groups. */
  function fingerprint(session) {
    return JSON.stringify(
      (session.windows || []).map((w) => [
        w.tabs.map((t) => [t.url, t.pinned ? 1 : 0, t.groupId == null ? -1 : t.groupId]),
        (w.groups || []).map((g) => [g.title, g.color])
      ])
    );
  }

  // -------------------------------------------------------------------------
  // List operations (all return new arrays)
  // -------------------------------------------------------------------------

  function sortSessions(sessions) {
    return sessions.slice().sort((a, b) => b.createdAt - a.createdAt);
  }

  function addSession(sessions, session) {
    return sortSessions([session].concat(sessions.filter((s) => s.id !== session.id)));
  }

  /**
   * Renames a session. An autosave with a name of its own becomes a manual
   * session, so the rotation of old autosaves never deletes it.
   */
  function renameSession(sessions, id, name, now) {
    const clean = cleanText(name, MAX_NAME);
    if (!clean) return sessions;
    return sessions.map((s) =>
      s.id === id ? Object.assign({}, s, { name: clean, kind: 'manual', updatedAt: now || Date.now() }) : s
    );
  }

  function deleteSession(sessions, id) {
    return sessions.filter((s) => s.id !== id);
  }

  /** Removes one tab; a window left empty is removed, and so is a session left empty. */
  function removeTab(sessions, id, windowIndex, tabIndex, now) {
    const out = [];
    for (const s of sessions) {
      if (s.id !== id) {
        out.push(s);
        continue;
      }
      const windows = s.windows
        .map((w, wi) => (wi === windowIndex ? Object.assign({}, w, { tabs: w.tabs.filter((_, ti) => ti !== tabIndex) }) : w))
        .filter((w) => w.tabs.length)
        .map((w) => Object.assign({}, w, { groups: (w.groups || []).filter((g) => w.tabs.some((t) => t.groupId === g.id)) }));
      if (windows.length) out.push(Object.assign({}, s, { windows, updatedAt: now || Date.now() }));
    }
    return out;
  }

  /**
   * Adds an automatic snapshot. If it matches the newest autosave, only that
   * entry's time is refreshed. Older autosaves beyond `limit` are dropped;
   * manual sessions are never touched.
   */
  function addAutosave(sessions, snapshot, limit, now) {
    const ts = now || Date.now();
    const keep = Math.max(1, Math.floor(limit) || 1);
    const autos = sortSessions(sessions.filter((s) => s.kind === 'auto'));
    const latest = autos[0];
    if (latest && fingerprint(latest) === fingerprint(snapshot)) {
      return {
        sessions: sessions.map((s) => (s.id === latest.id ? Object.assign({}, s, { updatedAt: ts }) : s)),
        changed: false
      };
    }
    const keepIds = new Set([snapshot.id].concat(autos.slice(0, keep - 1).map((s) => s.id)));
    const next = [snapshot].concat(sessions).filter((s) => s.kind !== 'auto' || keepIds.has(s.id));
    return { sessions: sortSessions(next), changed: true };
  }

  /** Drops the oldest autosaves so at most `limit` remain. */
  function pruneAutosaves(sessions, limit) {
    const keep = Math.max(0, Math.floor(limit) || 0);
    const keepIds = new Set(sortSessions(sessions.filter((s) => s.kind === 'auto')).slice(0, keep).map((s) => s.id));
    return sessions.filter((s) => s.kind !== 'auto' || keepIds.has(s.id));
  }

  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------

  function terms(query) {
    return String(query || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  }

  /**
   * Every search word must appear in the session name or in one of its tabs
   * (title or URL). Returns the number of matching tabs, or -1 for no match.
   */
  function matchSession(session, query) {
    const words = terms(query);
    if (!words.length) return 0;
    const name = session.name.toLowerCase();
    const tabTexts = [];
    for (const w of session.windows) for (const t of w.tabs) tabTexts.push((t.title + ' ' + t.url).toLowerCase());
    const all = name + '\n' + tabTexts.join('\n');
    if (!words.every((word) => all.includes(word))) return -1;
    return tabTexts.filter((text) => words.some((word) => text.includes(word))).length;
  }

  function searchSessions(sessions, query) {
    if (!terms(query).length) return sessions.slice();
    return sessions.filter((s) => matchSession(s, query) >= 0);
  }

  function tabMatches(tab, query) {
    const words = terms(query);
    if (!words.length) return false;
    const text = (tab.title + ' ' + tab.url).toLowerCase();
    return words.some((word) => text.includes(word));
  }

  return {
    GROUP_COLORS,
    makeId,
    cleanText,
    isSaveableUrl,
    isRestorableUrl,
    formatDate,
    defaultName,
    relativeTime,
    snapshotWindows,
    createSession,
    countTabs,
    countGroups,
    tabCount,
    restoreText,
    summary,
    fingerprint,
    sortSessions,
    addSession,
    renameSession,
    deleteSession,
    removeTab,
    addAutosave,
    pruneAutosaves,
    matchSession,
    searchSessions,
    tabMatches
  };
});
