'use strict';

// Capture and restore logic against a small in-memory fake of the
// windows, tabs and tabGroups APIs.

const test = require('node:test');
const assert = require('node:assert/strict');

globalThis.TabSessions = require('../extension/lib/sessions.js');
require('../extension/lib/browser.js');
const Browser = globalThis.TabBrowser;

function fakeChrome() {
  let nextId = 100;
  const windows = new Map();
  const tabs = new Map();
  const groups = new Map();
  const log = [];

  const tabsIn = (windowId) => [...tabs.values()].filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index);
  const reindex = (windowId) => tabsIn(windowId).forEach((t, i) => (t.index = i));

  function addTab(windowId, props) {
    const tab = { id: nextId++, windowId, index: tabsIn(windowId).length, url: props.url || 'chrome://newtab/', title: props.title || '', pinned: !!props.pinned, groupId: -1, active: false };
    if (/^file:/.test(tab.url)) throw new Error('Cannot open file URLs');
    tabs.set(tab.id, tab);
    return tab;
  }

  const api = {
    log,
    windows: {
      async create(props) {
        const win = { id: nextId++, type: 'normal', focused: !!props.focused };
        windows.set(win.id, win);
        const tab = addTab(win.id, { url: props.url });
        log.push(['windows.create', win.id]);
        return { ...win, tabs: [{ ...tab }] };
      },
      async get(id, opts) {
        const win = windows.get(id);
        return opts && opts.populate ? { ...win, tabs: tabsIn(id).map((t) => ({ ...t })) } : { ...win };
      },
      async getAll(opts) {
        return [...windows.values()].map((w) => (opts && opts.populate ? { ...w, tabs: tabsIn(w.id).map((t) => ({ ...t })) } : { ...w }));
      },
      async getLastFocused(opts) {
        const win = [...windows.values()].pop();
        return api.windows.get(win.id, opts);
      },
      async update(id, props) {
        Object.assign(windows.get(id), props);
        log.push(['windows.update', id, props]);
      }
    },
    tabs: {
      async create(props) {
        const tab = addTab(props.windowId, props);
        return { ...tab };
      },
      async update(id, props) {
        Object.assign(tabs.get(id), props);
      },
      async remove(id) {
        const tab = tabs.get(id);
        tabs.delete(id);
        reindex(tab.windowId);
        log.push(['tabs.remove', id]);
      },
      async group({ tabIds, createProperties }) {
        const id = nextId++;
        groups.set(id, { id, windowId: createProperties.windowId, title: '', color: 'grey', collapsed: false });
        for (const tabId of tabIds) tabs.get(tabId).groupId = id;
        return id;
      }
    },
    tabGroups: {
      async get(id) {
        return { ...groups.get(id) };
      },
      async update(id, props) {
        Object.assign(groups.get(id), props);
      }
    },
    // helpers for the tests
    seedWindow(list) {
      const win = { id: nextId++, type: 'normal' };
      windows.set(win.id, win);
      for (const t of list) {
        const tab = addTab(win.id, t);
        if (t.group) {
          let group = [...groups.values()].find((g) => g.title === t.group.title);
          if (!group) {
            group = { id: nextId++, windowId: win.id, ...t.group };
            groups.set(group.id, group);
          }
          tab.groupId = group.id;
        }
      }
      return win.id;
    },
    tabsIn,
    groups
  };
  return api;
}

test('captureWindows reads tabs and their groups from a window', async () => {
  const chrome = (globalThis.chrome = fakeChrome());
  const id = chrome.seedWindow([
    { url: 'https://a.dev/', title: 'A', pinned: true },
    { url: 'https://b.dev/', title: 'B', group: { title: 'Work', color: 'blue', collapsed: true } },
    { url: 'chrome://newtab/', title: 'New Tab' }
  ]);
  const windows = await Browser.captureWindows('window', id);
  assert.deepEqual(windows, [
    {
      tabs: [
        { url: 'https://a.dev/', title: 'A', pinned: true, groupId: null },
        { url: 'https://b.dev/', title: 'B', pinned: false, groupId: 0 }
      ],
      groups: [{ id: 0, title: 'Work', color: 'blue', collapsed: true }]
    }
  ]);
});

test('restoreWindow opens tabs in a new window, keeps pins and rebuilds groups', async () => {
  const chrome = (globalThis.chrome = fakeChrome());
  const win = {
    tabs: [
      { url: 'https://a.dev/', title: 'A', pinned: true, groupId: null },
      { url: 'https://b.dev/', title: 'B', pinned: false, groupId: 0 },
      { url: 'file:///C:/secret.txt', title: 'File', pinned: false, groupId: 0 },
      { url: 'https://c.dev/', title: 'C', pinned: false, groupId: 0 }
    ],
    groups: [{ id: 0, title: 'Work', color: 'blue', collapsed: false }]
  };
  const result = await Browser.restoreWindow(win, true);
  assert.equal(result.opened, 3);
  assert.equal(result.failed, 1);
  const opened = chrome.tabsIn(result.windowId);
  assert.deepEqual(opened.map((t) => t.url), ['https://a.dev/', 'https://b.dev/', 'https://c.dev/']);
  assert.equal(opened[0].pinned, true);
  const [group] = [...chrome.groups.values()];
  assert.deepEqual({ title: group.title, color: group.color }, { title: 'Work', color: 'blue' });
  assert.deepEqual(opened.filter((t) => t.groupId === group.id).map((t) => t.url), ['https://b.dev/', 'https://c.dev/']);
});

test('restoreSession opens one window per saved window and focuses the first', async () => {
  const chrome = (globalThis.chrome = fakeChrome());
  const session = {
    windows: [
      { tabs: [{ url: 'https://one.dev/', title: '1', pinned: false, groupId: null }], groups: [] },
      { tabs: [{ url: 'https://two.dev/', title: '2', pinned: false, groupId: null }], groups: [] }
    ]
  };
  const result = await Browser.restoreSession(session);
  assert.deepEqual(result, { windows: 2, opened: 2, failed: 0 });
  const creates = chrome.log.filter((e) => e[0] === 'windows.create');
  const focus = chrome.log.filter((e) => e[0] === 'windows.update');
  assert.equal(creates.length, 2);
  assert.deepEqual(focus, [['windows.update', creates[0][1], { focused: true }]]);
});

test('openTab refuses addresses an extension may not open', async () => {
  globalThis.chrome = fakeChrome();
  await assert.rejects(Browser.openTab({ url: 'javascript:alert(1)' }, 1), /cannot be opened/);
});

test('a saved window with nothing restorable does not open an empty window', async () => {
  const chrome = (globalThis.chrome = fakeChrome());
  const result = await Browser.restoreSession({
    windows: [
      { tabs: [{ url: 'file:///C:/a.txt', title: 'A', pinned: false, groupId: null }], groups: [] },
      { tabs: [{ url: 'https://ok.dev/', title: 'OK', pinned: false, groupId: null }], groups: [] }
    ]
  });
  assert.deepEqual(result, { windows: 1, opened: 1, failed: 1 });
  assert.equal(chrome.log.filter((e) => e[0] === 'windows.create').length, 1);
});
