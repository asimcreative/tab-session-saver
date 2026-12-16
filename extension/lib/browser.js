/*
 * The only module that touches the tabs, windows and tab groups APIs:
 * capturing windows into sessions and opening them again.
 */
(function (root) {
  'use strict';

  const S = root.TabSessions;

  /** Title, colour and collapsed state for every tab group used by these windows. */
  async function groupInfo(browserWindows) {
    const info = {};
    if (!chrome.tabGroups) return info;
    const ids = new Set();
    for (const win of browserWindows) for (const tab of win.tabs || []) if (tab.groupId >= 0) ids.add(tab.groupId);
    await Promise.all(
      Array.from(ids).map(async (id) => {
        try {
          const group = await chrome.tabGroups.get(id);
          info[id] = { title: group.title || '', color: group.color, collapsed: group.collapsed };
        } catch (e) {
          /* the group closed meanwhile */
        }
      })
    );
    return info;
  }

  /**
   * Snapshot of one window (windowId, or the last focused normal window) or,
   * with scope 'all', of every normal window.
   */
  async function captureWindows(scope, windowId) {
    let browserWindows;
    if (scope === 'all') {
      browserWindows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
    } else if (Number.isInteger(windowId)) {
      browserWindows = [await chrome.windows.get(windowId, { populate: true })];
    } else {
      browserWindows = [await chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] })];
    }
    return S.snapshotWindows(browserWindows, await groupInfo(browserWindows));
  }

  async function regroup(win, createdIds, windowId) {
    if (!chrome.tabGroups || !win.groups || !win.groups.length) return;
    for (const group of win.groups) {
      const tabIds = win.tabs
        .map((tab, i) => (tab.groupId === group.id && !tab.pinned ? createdIds[i] : null))
        .filter((id) => Number.isInteger(id));
      if (!tabIds.length) continue;
      try {
        const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
        await chrome.tabGroups.update(groupId, { title: group.title, color: group.color, collapsed: group.collapsed });
      } catch (e) {
        /* grouping is best effort */
      }
    }
  }

  /** Opens one saved window as a new browser window. Returns { windowId, opened, failed }. */
  async function restoreWindow(win, focused) {
    const tabs = win.tabs;
    const created = await chrome.windows.create({ focused, type: 'normal' });
    const windowId = created.id;
    const blankTabId = created.tabs && created.tabs[0] ? created.tabs[0].id : null;
    const createdIds = [];
    let failed = 0;
    for (const tab of tabs) {
      if (!S.isRestorableUrl(tab.url)) {
        createdIds.push(null);
        failed++;
        continue;
      }
      try {
        const opened = await chrome.tabs.create({ windowId, url: tab.url, pinned: !!tab.pinned, active: false });
        createdIds.push(opened.id);
      } catch (e) {
        createdIds.push(null);
        failed++;
      }
    }
    const opened = createdIds.filter((id) => id !== null);
    if (opened.length && blankTabId !== null) {
      await chrome.tabs.update(opened[0], { active: true });
      await chrome.tabs.remove(blankTabId).catch(() => {});
    }
    await regroup(win, createdIds, windowId);
    return { windowId, opened: opened.length, failed };
  }

  /** Opens every window of a session; the first one gets focus. */
  async function restoreSession(session) {
    const result = { windows: 0, opened: 0, failed: 0 };
    let firstWindowId = null;
    for (const [i, win] of session.windows.entries()) {
      const r = await restoreWindow(win, i === 0);
      if (firstWindowId === null) firstWindowId = r.windowId;
      result.windows++;
      result.opened += r.opened;
      result.failed += r.failed;
    }
    if (firstWindowId !== null && session.windows.length > 1) {
      await chrome.windows.update(firstWindowId, { focused: true }).catch(() => {});
    }
    return result;
  }

  /** Opens a single saved tab in the given (or last focused) window. */
  async function openTab(tab, windowId) {
    if (!S.isRestorableUrl(tab.url)) throw new Error('This address cannot be opened by an extension.');
    const target = Number.isInteger(windowId) ? windowId : (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id;
    const opened = await chrome.tabs.create({ windowId: target, url: tab.url, active: true });
    await chrome.windows.update(target, { focused: true }).catch(() => {});
    return { tabId: opened.id };
  }

  root.TabBrowser = { captureWindows, restoreSession, restoreWindow, openTab };
})(typeof globalThis !== 'undefined' ? globalThis : this);
