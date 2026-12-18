'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../extension/lib/sessions.js');
const T = require('../extension/lib/transfer.js');

const NOW = new Date(2026, 11, 16, 9, 30).getTime();

const saved = S.createSession({
  id: 'abc',
  name: 'Research',
  now: NOW - 5000,
  windows: [
    {
      tabs: [
        { url: 'https://a.dev/', title: 'A', pinned: true, groupId: null },
        { url: 'https://b.dev/', title: 'B', pinned: false, groupId: 0 }
      ],
      groups: [{ id: 0, title: 'Reading', color: 'green', collapsed: false }]
    }
  ]
});

test('export wraps sessions with format, version and date', () => {
  const data = T.exportData([saved], NOW);
  assert.equal(data.format, 'tab-session-saver');
  assert.equal(data.version, 1);
  assert.equal(data.exportedAt, new Date(NOW).toISOString());
  assert.deepEqual(data.sessions, [saved]);
  assert.equal(T.exportFileName(NOW), 'tab-sessions-2026-12-16.json');
});

test('an export file round-trips through import unchanged', () => {
  const text = JSON.stringify(T.exportData([saved], NOW));
  const result = T.parseImport(text, NOW);
  assert.deepEqual(result.sessions, [saved]);
  assert.equal(result.skippedTabs, 0);
});

test('a bare array of sessions and the flat { tabs } shape are accepted', () => {
  const result = T.parseImport(JSON.stringify([{ name: 'Flat', tabs: [{ url: 'https://x.dev/' }] }]), NOW);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].name, 'Flat');
  assert.deepEqual(result.sessions[0].windows[0].tabs, [{ url: 'https://x.dev/', title: 'https://x.dev/', pinned: false, groupId: null }]);
});

test('dangerous or broken tabs are dropped and fields are cleaned', () => {
  const evil = {
    sessions: [
      {
        id: '../../etc',
        name: '<b>Bad</b>\u0000',
        kind: 'root',
        createdAt: 'yesterday',
        windows: [
          {
            tabs: [
              { url: 'javascript:alert(1)', title: 'x' },
              { url: 'data:text/html,<script>', title: 'y' },
              { url: 42 },
              { url: 'https://ok.dev/', title: 'OK', pinned: 'yes', groupId: 9 },
              { url: 'https://grouped.dev/', groupId: 1 }
            ],
            groups: [
              { id: 1, title: 'G', color: 'rainbow', collapsed: 'no' },
              { id: 1, title: 'dup' },
              { id: 'x' },
              { id: 5, title: 'unused' }
            ]
          },
          { tabs: [{ url: 'vbscript:msgbox' }] }
        ]
      },
      { name: 'Empty', windows: [] },
      'nonsense'
    ]
  };
  const result = T.parseImport(JSON.stringify(evil), NOW);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.skippedTabs, 4);
  assert.equal(result.skippedSessions, 2);
  const s = result.sessions[0];
  assert.match(s.id, /^s[0-9a-z]+$/);
  assert.equal(s.name, '<b>Bad</b>');
  assert.equal(s.kind, 'manual');
  assert.equal(s.createdAt, NOW);
  assert.equal(s.windows.length, 1);
  assert.deepEqual(s.windows[0].tabs, [
    { url: 'https://ok.dev/', title: 'OK', pinned: false, groupId: null },
    { url: 'https://grouped.dev/', title: 'https://grouped.dev/', pinned: false, groupId: 1 }
  ]);
  assert.deepEqual(s.windows[0].groups, [{ id: 1, title: 'G', color: 'grey', collapsed: false }]);
});

test('plain URL lists import as one session, blank lines split windows', () => {
  const text = 'https://one.dev/ | One\nhttps://two.dev/\nnot a url\n\nhttps://three.dev/ | Three | with bar\n';
  const result = T.parseImport(text, NOW);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.skippedTabs, 1);
  const s = result.sessions[0];
  assert.equal(s.name, 'Imported list · Wed 16 Dec 2026, 09:30');
  assert.deepEqual(s.windows.map((w) => w.tabs.map((t) => t.title)), [['One', 'https://two.dev/'], ['Three | with bar']]);
});

test('readable errors for unusable input', () => {
  assert.throws(() => T.parseImport('', NOW), /empty/);
  assert.throws(() => T.parseImport('{ nope', NOW), /not valid JSON/);
  assert.throws(() => T.parseImport('{"hello": 1}', NOW), /No sessions/);
  assert.throws(() => T.parseImport('[{"tabs":[{"url":"javascript:x"}]}]', NOW), /No tabs/);
});

test('mergeImport skips exact duplicates and renames clashing ids', () => {
  const sameAgain = JSON.parse(JSON.stringify(saved));
  const clash = Object.assign(JSON.parse(JSON.stringify(saved)), { name: 'Other name' });
  const fresh = S.createSession({ id: 'new1', name: 'Fresh', now: NOW, windows: [{ tabs: [{ url: 'https://f.dev/', title: 'F', pinned: false, groupId: null }], groups: [] }] });
  const result = T.mergeImport([saved], [sameAgain, clash, fresh], NOW);
  assert.equal(result.added, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(result.sessions.length, 3);
  const ids = result.sessions.map((s) => s.id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.includes('abc') && ids.includes('new1'));
  assert.equal(result.sessions[0].id, 'new1', 'newest first');
});

test('imported dates in the future or out of range fall back to the import time', () => {
  const tabs = [{ url: 'https://a.dev/' }];
  const text = JSON.stringify([
    { name: 'From the future', createdAt: NOW + 365 * 86400000, windows: [{ tabs }] },
    { createdAt: 9e15, updatedAt: 9e15, windows: [{ tabs }] },
    { name: 'Old', createdAt: NOW - 1000, updatedAt: NOW + 1000, windows: [{ tabs }] }
  ]);
  const [future, huge, old] = T.parseImport(text, NOW).sessions;
  assert.equal(future.createdAt, NOW);
  assert.equal(huge.createdAt, NOW);
  assert.equal(huge.updatedAt, NOW);
  assert.equal(huge.name, S.defaultName(NOW, 'manual'));
  assert.doesNotMatch(huge.name, /NaN|undefined/);
  assert.equal(old.createdAt, NOW - 1000);
  assert.equal(old.updatedAt, NOW - 1000);
});
