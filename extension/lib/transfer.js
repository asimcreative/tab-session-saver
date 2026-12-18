/*
 * Export and import of sessions. Imports are treated as untrusted input:
 * every field is validated and anything unusable is dropped.
 */
(function (root, factory) {
  const sessions = typeof module === 'object' && module.exports ? require('./sessions.js') : root.TabSessions;
  const api = factory(sessions);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TabTransfer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (S) {
  'use strict';

  const FORMAT = 'tab-session-saver';
  const VERSION = 1;
  const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

  function exportData(sessions, now) {
    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: new Date(now || Date.now()).toISOString(),
      sessions
    };
  }

  function exportFileName(now) {
    const d = new Date(now || Date.now());
    const pad = (n) => String(n).padStart(2, '0');
    return `tab-sessions-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
  }

  function sanitizeGroups(rawGroups) {
    const groups = [];
    const seen = new Set();
    for (const g of Array.isArray(rawGroups) ? rawGroups : []) {
      if (!g || !Number.isInteger(g.id) || seen.has(g.id)) continue;
      seen.add(g.id);
      groups.push({
        id: g.id,
        title: S.cleanText(g.title, 120),
        color: S.GROUP_COLORS.includes(g.color) ? g.color : 'grey',
        collapsed: g.collapsed === true
      });
    }
    return groups;
  }

  function sanitizeWindow(raw, stats) {
    const groups = sanitizeGroups(raw && raw.groups);
    const groupIds = new Set(groups.map((g) => g.id));
    const tabs = [];
    for (const t of Array.isArray(raw && raw.tabs) ? raw.tabs : []) {
      const url = t && typeof t.url === 'string' ? t.url.trim() : '';
      if (!S.isRestorableUrl(url)) {
        stats.skippedTabs++;
        continue;
      }
      const pinned = t.pinned === true;
      tabs.push({
        url,
        title: S.cleanText(t.title, 500) || url,
        pinned,
        groupId: !pinned && Number.isInteger(t.groupId) && groupIds.has(t.groupId) ? t.groupId : null
      });
    }
    const used = new Set(tabs.map((t) => t.groupId));
    return { tabs, groups: groups.filter((g) => used.has(g.id)) };
  }

  function sanitizeSession(raw, now, stats) {
    if (!raw || typeof raw !== 'object') return null;
    // Accept a flat { tabs: [...] } shape as a single window.
    const rawWindows = Array.isArray(raw.windows) ? raw.windows : Array.isArray(raw.tabs) ? [{ tabs: raw.tabs }] : [];
    const windows = rawWindows.map((w) => sanitizeWindow(w, stats)).filter((w) => w.tabs.length);
    if (!windows.length) return null;
    // A date in the future (or past what Date can hold) would sort the session
    // above every real one forever and give it a broken "undefined NaN ..." name.
    const pastTime = (value) => Number.isFinite(value) && value > 0 && value <= now;
    const createdAt = pastTime(raw.createdAt) ? raw.createdAt : now;
    const updatedAt = pastTime(raw.updatedAt) && raw.updatedAt >= createdAt ? raw.updatedAt : createdAt;
    const kind = raw.kind === 'auto' ? 'auto' : 'manual';
    return {
      id: typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : S.makeId(now + stats.counter++),
      name: S.cleanText(raw.name, 120) || S.defaultName(createdAt, kind),
      kind,
      createdAt,
      updatedAt,
      windows
    };
  }

  /** Plain text lists: one URL per line, optionally "url | title" (OneTab); blank lines split windows. */
  function parseTextList(text, now, stats) {
    const windows = [];
    let current = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (current.length) windows.push({ tabs: current });
        current = [];
        continue;
      }
      const bar = trimmed.indexOf(' | ');
      const url = (bar >= 0 ? trimmed.slice(0, bar) : trimmed).trim();
      const title = bar >= 0 ? trimmed.slice(bar + 3) : '';
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
        stats.skippedTabs++;
        continue;
      }
      current.push({ url, title });
    }
    if (current.length) windows.push({ tabs: current });
    if (!windows.length) return [];
    return [{ name: 'Imported list · ' + S.formatDate(now), kind: 'manual', createdAt: now, windows }];
  }

  /**
   * Reads an export file (or a bare array of sessions, or a plain list of
   * URLs). Returns { sessions, skippedTabs, skippedSessions }.
   * Throws an Error with a readable message when nothing can be used.
   */
  function parseImport(text, now) {
    const ts = now || Date.now();
    const source = String(text || '');
    if (!source.trim()) throw new Error('The file is empty.');
    if (source.length > MAX_IMPORT_BYTES) throw new Error('The file is larger than 8 MB.');
    const stats = { skippedTabs: 0, skippedSessions: 0, counter: 0 };
    let rawSessions;
    const looksJson = /^\s*[[{]/.test(source);
    if (looksJson) {
      let data;
      try {
        data = JSON.parse(source);
      } catch (e) {
        throw new Error('The file is not valid JSON.');
      }
      if (Array.isArray(data)) rawSessions = data;
      else if (data && Array.isArray(data.sessions)) rawSessions = data.sessions;
      else throw new Error('No sessions found in this file.');
    } else {
      rawSessions = parseTextList(source, ts, stats);
    }
    const sessions = [];
    for (const raw of rawSessions) {
      const clean = sanitizeSession(raw, ts, stats);
      if (clean) sessions.push(clean);
      else stats.skippedSessions++;
    }
    if (!sessions.length) throw new Error('No tabs with a usable address were found.');
    return { sessions, skippedTabs: stats.skippedTabs, skippedSessions: stats.skippedSessions };
  }

  /**
   * Adds imported sessions to the saved ones. A session with the same name
   * and the same tabs as an existing one is skipped; clashing ids get new ones.
   */
  function mergeImport(existing, incoming, now) {
    const ts = now || Date.now();
    const ids = new Set(existing.map((s) => s.id));
    const keys = new Set(existing.map((s) => s.name + '\n' + S.fingerprint(s)));
    const added = [];
    let duplicates = 0;
    incoming.forEach((s, i) => {
      const key = s.name + '\n' + S.fingerprint(s);
      if (keys.has(key)) {
        duplicates++;
        return;
      }
      keys.add(key);
      const copy = Object.assign({}, s);
      while (ids.has(copy.id)) copy.id = S.makeId(ts + i + added.length + 1);
      ids.add(copy.id);
      added.push(copy);
    });
    return { sessions: S.sortSessions(existing.concat(added)), added: added.length, duplicates };
  }

  return { FORMAT, VERSION, exportData, exportFileName, parseImport, mergeImport };
});
