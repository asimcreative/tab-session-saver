'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../extension/lib/sessions.js');

const NOW = new Date(2026, 11, 16, 14, 5).getTime();

const browserWindows = [
  {
    id: 1,
    type: 'normal',
    tabs: [
      { url: 'https://mail.example.com/', title: 'Inbox', pinned: true, groupId: -1 },
      { url: 'chrome://newtab/', title: 'New Tab', groupId: -1 },
      { url: 'https://docs.example.com/a', title: 'Docs A', groupId: 77 },
      { url: 'https://docs.example.com/b', title: '  Docs\nB ', groupId: 77 },
      { url: 'https://news.example.com/', title: '', groupId: 12 },
      { url: '', pendingUrl: 'https://loading.example.com/', title: 'Loading', groupId: -1 }
    ]
  },
  { id: 2, type: 'normal', incognito: true, tabs: [{ url: 'https://secret.example.com/', title: 'Secret' }] },
  { id: 3, type: 'popup', tabs: [{ url: 'https://popup.example.com/', title: 'Popup' }] },
  { id: 4, type: 'normal', tabs: [{ url: 'about:blank', title: '' }] }
];

const groups = {
  77: { title: 'Docs', color: 'blue', collapsed: true },
  12: { title: 'News', color: 'not-a-color', collapsed: false }
};

test('snapshotWindows keeps normal windows, skips blank tabs, incognito and empty windows', () => {
  const windows = S.snapshotWindows(browserWindows, groups);
  assert.equal(windows.length, 1);
  assert.deepEqual(windows[0].tabs.map((t) => t.url), [
    'https://mail.example.com/',
    'https://docs.example.com/a',
    'https://docs.example.com/b',
    'https://news.example.com/',
    'https://loading.example.com/'
  ]);
});

test('snapshotWindows maps tab groups to local ids and cleans titles', () => {
  const [win] = S.snapshotWindows(browserWindows, groups);
  assert.deepEqual(win.groups, [
    { id: 0, title: 'Docs', color: 'blue', collapsed: true },
    { id: 1, title: 'News', color: 'grey', collapsed: false }
  ]);
  assert.deepEqual(win.tabs.map((t) => t.groupId), [null, 0, 0, 1, null]);
  assert.equal(win.tabs[0].pinned, true);
  assert.equal(win.tabs[2].title, 'Docs B');
  assert.equal(win.tabs[3].title, 'https://news.example.com/', 'empty titles fall back to the URL');
});

test('createSession fills defaults and a readable name', () => {
  const windows = S.snapshotWindows(browserWindows, groups);
  const s = S.createSession({ windows, now: NOW, id: 'fixed' });
  assert.equal(s.name, 'Wed 16 Dec 2026, 14:05');
  assert.equal(s.kind, 'manual');
  assert.equal(s.createdAt, NOW);
  assert.equal(S.countTabs(s), 5);
  assert.equal(S.summary(s), '5 tabs · 2 groups');
  assert.equal(S.createSession({ windows, now: NOW, kind: 'auto' }).name, 'Autosave · Wed 16 Dec 2026, 14:05');
  assert.equal(S.createSession({ windows, name: '  Research\n', now: NOW }).name, 'Research');
});

test('summary pluralises and mentions windows only when there are several', () => {
  const one = { windows: [{ tabs: [{ url: 'https://a.dev' }], groups: [] }] };
  assert.equal(S.summary(one), '1 tab');
  const two = { windows: [one.windows[0], { tabs: [{ url: 'https://b.dev' }, { url: 'https://c.dev' }], groups: [{ id: 0 }] }] };
  assert.equal(S.summary(two), '3 tabs · 2 windows · 1 group');
});

test('makeId is unique-ish and sortable by time', () => {
  const a = S.makeId(NOW, () => 0.123456);
  const b = S.makeId(NOW + 1000, () => 0.123456);
  assert.match(a, /^s[0-9a-z]+$/);
  assert.notEqual(a, b);
});

test('URL checks', () => {
  assert.equal(S.isSaveableUrl('https://a.dev'), true);
  assert.equal(S.isSaveableUrl('about:blank'), false);
  assert.equal(S.isSaveableUrl('edge://newtab/'), false);
  assert.equal(S.isRestorableUrl('chrome://settings/'), true);
  assert.equal(S.isRestorableUrl('javascript:alert(1)'), false);
  assert.equal(S.isRestorableUrl('data:text/html,hi'), false);
  assert.equal(S.isRestorableUrl('not a url'), false);
});

test('relativeTime', () => {
  assert.equal(S.relativeTime(NOW - 10 * 1000, NOW), 'just now');
  assert.equal(S.relativeTime(NOW - 5 * 60000, NOW), '5 min ago');
  assert.equal(S.relativeTime(NOW - 3 * 3600000, NOW), '3 h ago');
  assert.equal(S.relativeTime(NOW - 30 * 3600000, NOW), 'yesterday');
  assert.equal(S.relativeTime(NOW - 4 * 86400000, NOW), '4 days ago');
  assert.equal(S.relativeTime(new Date(2026, 0, 2).getTime(), NOW), '2 Jan 2026');
});

function session(id, kind, createdAt, urls, name) {
  return S.createSession({
    id,
    kind,
    now: createdAt,
    name: name || id,
    windows: [{ tabs: urls.map((url) => ({ url, title: url.replace('https://', ''), pinned: false, groupId: null })), groups: [] }]
  });
}

test('add, rename and delete return new sorted arrays', () => {
  let list = [];
  list = S.addSession(list, session('old', 'manual', NOW - 1000, ['https://a.dev']));
  list = S.addSession(list, session('new', 'manual', NOW, ['https://b.dev']));
  assert.deepEqual(list.map((s) => s.id), ['new', 'old']);
  const renamed = S.renameSession(list, 'old', 'Renamed', NOW + 5);
  assert.equal(renamed.find((s) => s.id === 'old').name, 'Renamed');
  assert.equal(list.find((s) => s.id === 'old').name, 'old', 'original untouched');
  assert.equal(S.renameSession(list, 'old', '   '), list, 'blank names are ignored');
  assert.deepEqual(S.deleteSession(list, 'new').map((s) => s.id), ['old']);
});

test('a renamed autosave is kept when old autosaves are removed', () => {
  let list = [session('research', 'auto', NOW, ['https://thesis.dev'])];
  list = S.renameSession(list, 'research', 'Thesis', NOW + 1);
  assert.equal(list[0].kind, 'manual');
  for (let i = 1; i <= 3; i++) {
    list = S.addAutosave(list, session(`auto${i}`, 'auto', NOW + i * 1000, [`https://${i}.dev`]), 2, NOW + i * 1000).sessions;
  }
  assert.deepEqual(list.map((s) => s.id), ['auto3', 'auto2', 'research']);
  assert.deepEqual(S.pruneAutosaves(list, 0).map((s) => s.name), ['Thesis']);
});

test('removeTab drops the tab, then empty windows and sessions', () => {
  const s = session('x', 'manual', NOW, ['https://a.dev', 'https://b.dev']);
  let list = S.removeTab([s], 'x', 0, 0, NOW);
  assert.deepEqual(list[0].windows[0].tabs.map((t) => t.url), ['https://b.dev']);
  list = S.removeTab(list, 'x', 0, 0, NOW);
  assert.deepEqual(list, []);
});

test('addAutosave keeps at most `limit` autosaves and never touches manual sessions', () => {
  let list = [session('manual', 'manual', NOW - 99999, ['https://keep.dev'])];
  for (let i = 0; i < 6; i++) {
    const snap = session(`auto${i}`, 'auto', NOW + i * 1000, [`https://site${i}.dev`]);
    list = S.addAutosave(list, snap, 3, NOW + i * 1000).sessions;
  }
  assert.deepEqual(list.map((s) => s.id), ['auto5', 'auto4', 'auto3', 'manual']);
});

test('addAutosave skips a snapshot identical to the newest autosave', () => {
  const first = session('a1', 'auto', NOW, ['https://same.dev']);
  let result = S.addAutosave([], first, 5, NOW);
  assert.equal(result.changed, true);
  const again = session('a2', 'auto', NOW + 60000, ['https://same.dev']);
  result = S.addAutosave(result.sessions, again, 5, NOW + 60000);
  assert.equal(result.changed, false);
  assert.deepEqual(result.sessions.map((s) => s.id), ['a1']);
  assert.equal(result.sessions[0].updatedAt, NOW + 60000);
});

test('pruneAutosaves trims to a new limit', () => {
  const list = [
    session('a', 'auto', NOW, ['https://a.dev']),
    session('b', 'auto', NOW - 1, ['https://b.dev']),
    session('m', 'manual', NOW - 2, ['https://m.dev'])
  ];
  assert.deepEqual(S.pruneAutosaves(list, 1).map((s) => s.id), ['a', 'm']);
  assert.deepEqual(S.pruneAutosaves(list, 0).map((s) => s.id), ['m']);
});

test('search matches every word against the name, tab titles and URLs', () => {
  const list = [
    session('work', 'manual', NOW, ['https://github.com/asimcreative', 'https://jira.example.com/board'], 'Work stuff'),
    session('trip', 'manual', NOW - 1, ['https://maps.example.com/lahore', 'https://hotels.example.com/'], 'Trip plan')
  ];
  assert.deepEqual(S.searchSessions(list, 'github').map((s) => s.id), ['work']);
  assert.deepEqual(S.searchSessions(list, 'TRIP lahore').map((s) => s.id), ['trip']);
  assert.deepEqual(S.searchSessions(list, 'trip github').map((s) => s.id), []);
  assert.deepEqual(S.searchSessions(list, '  ').map((s) => s.id), ['work', 'trip']);
  assert.equal(S.matchSession(list[1], 'example'), 2);
  assert.equal(S.tabMatches(list[1].windows[0].tabs[0], 'lahore'), true);
});

test('fingerprint ignores names and times but not URLs, pins or groups', () => {
  const a = session('a', 'auto', NOW, ['https://a.dev']);
  const b = session('b', 'manual', NOW + 5, ['https://a.dev']);
  assert.equal(S.fingerprint(a), S.fingerprint(b));
  const c = JSON.parse(JSON.stringify(b));
  c.windows[0].tabs[0].pinned = true;
  assert.notEqual(S.fingerprint(a), S.fingerprint(c));
});

test('the message after a restore reports tabs that did not open', () => {
  assert.equal(S.restoreText({ opened: 3, failed: 0 }), 'Opened 3 tabs.');
  assert.equal(S.restoreText({ opened: 1, failed: 0 }), 'Opened 1 tab.');
  assert.equal(S.restoreText({ opened: 1, failed: 2 }), 'Opened 1 tab, 2 could not be opened.');
  assert.equal(S.restoreText({ opened: 0, failed: 1 }), 'The tab could not be opened.');
  assert.equal(S.restoreText({ opened: 0, failed: 4 }), 'None of the 4 tabs could be opened.');
});
