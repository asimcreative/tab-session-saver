'use strict';

// chrome.storage.local has a quota (QUOTA_BYTES, 10 MB). When a write goes
// over it, Chrome rejects with "QUOTA_BYTES quota exceeded". These tests use
// fake storage areas that reject that way and check the error reaches the user.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const T = require('../extension/lib/settings.js');

const QUOTA_MESSAGE = 'QUOTA_BYTES quota exceeded';

function memoryArea(options) {
  const opts = options || {};
  const data = {};
  return {
    data,
    full: !!opts.full,
    async get(defaults) {
      const out = {};
      for (const key of Object.keys(defaults)) out[key] = key in data ? structuredClone(data[key]) : defaults[key];
      return out;
    },
    async set(values) {
      if (this.full) throw new Error(QUOTA_MESSAGE);
      for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value);
    },
    async remove(keys) {
      for (const key of [].concat(keys)) delete data[key];
    }
  };
}

// ---------------------------------------------------------------------------
// lib/settings.js
// ---------------------------------------------------------------------------

test('a quota error from storage.set becomes a clear "storage is full" error', async () => {
  const area = memoryArea({ full: true });
  await assert.rejects(T.setSessions([{ id: 'a' }], area), (error) => {
    assert.equal(error.quota, true);
    assert.match(error.message, /storage is full/i);
    assert.match(error.message, /delete old sessions/i);
    assert.match(error.cause.message, /QUOTA_BYTES/);
    return true;
  });
  await assert.rejects(T.updateSessions((list) => list.concat({ id: 'b' }), area), /storage is full/i);
  await assert.rejects(T.setSettings({ autosave: false }, area), /storage is full/i);
});

test('other storage errors are reported, not hidden', async () => {
  const area = memoryArea();
  area.set = async () => {
    throw new Error('IO error: disk');
  };
  await assert.rejects(T.setSessions([], area), (error) => {
    assert.equal(error.quota, false);
    assert.match(error.message, /could not save.*IO error: disk/i);
    return true;
  });
});

test('isQuotaError recognises the messages Chrome uses', () => {
  assert.equal(T.isQuotaError(new Error('QUOTA_BYTES quota exceeded')), true);
  assert.equal(T.isQuotaError({ message: 'Resource::kQuotaBytes quota exceeded' }), true);
  assert.equal(T.isQuotaError('QUOTA_BYTES_PER_ITEM quota exceeded'), true);
  assert.equal(T.isQuotaError(new Error('No tabs')), false);
  assert.equal(T.isQuotaError(null), false);
});

test('the storage error flag can be recorded, read and cleared', async () => {
  const flags = memoryArea();
  assert.equal(await T.getStorageError(flags), null);
  const error = T.toStorageError(new Error(QUOTA_MESSAGE));
  await T.recordStorageError(error, 'autosave', 1000, flags);
  assert.deepEqual(await T.getStorageError(flags), { message: error.message, quota: true, source: 'autosave', at: 1000 });
  await T.clearStorageError(flags);
  assert.equal(await T.getStorageError(flags), null);
});

test('storageErrorText says what failed and what to do', () => {
  assert.equal(T.storageErrorText(null), '');
  const message = T.toStorageError(new Error(QUOTA_MESSAGE)).message;
  assert.equal(T.storageErrorText({ source: 'autosave', message }), `Autosave failed. ${message}`);
  assert.equal(T.storageErrorText({ source: 'shortcut', message }), `Saving with the shortcut failed. ${message}`);
  assert.equal(T.storageErrorText({ source: 'popup', message }), `Saving failed. ${message}`);
});

// ---------------------------------------------------------------------------
// background.js: autosave and the save-window shortcut
// ---------------------------------------------------------------------------

function loadBackground() {
  const extDir = path.join(__dirname, '..', 'extension');
  const listeners = {};
  const on = (name) => ({ addListener: (fn) => (listeners[name] = fn) });
  const local = memoryArea();
  const session = memoryArea();
  const badge = {};
  const window = {
    id: 1,
    type: 'normal',
    tabs: [{ id: 7, windowId: 1, index: 0, url: 'https://example.com/', title: 'Example', pinned: false, groupId: -1 }]
  };
  const chrome = {
    runtime: { id: 'self', onMessage: on('message'), onInstalled: on('installed'), onStartup: on('startup') },
    storage: { local, session, onChanged: on('changed') },
    alarms: { onAlarm: on('alarm'), get: async () => undefined, create: async () => {}, clear: async () => true },
    commands: { onCommand: on('command') },
    windows: {
      get: async () => structuredClone(window),
      getAll: async () => [structuredClone(window)],
      getLastFocused: async () => structuredClone(window)
    },
    action: {
      setBadgeText: async (details) => {
        if (details.tabId === undefined) badge.text = details.text;
      },
      setBadgeBackgroundColor: async (details) => {
        if (details.tabId === undefined) badge.color = details.color;
      },
      setTitle: async (details) => {
        badge.title = details.title;
      }
    }
  };
  const quiet = { ...console, warn() {}, error() {} };
  const context = vm.createContext({ chrome, console: quiet, setTimeout, clearTimeout, structuredClone, URL });
  context.self = context;
  context.importScripts = (...files) => {
    for (const file of files) vm.runInContext(fs.readFileSync(path.join(extDir, file), 'utf8'), context, { filename: file });
  };
  vm.runInContext(fs.readFileSync(path.join(extDir, 'background.js'), 'utf8'), context, { filename: 'background.js' });
  return { listeners, local, session, badge, chrome };
}

async function waitFor(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail('timed out waiting for the background script');
}

test('a failed autosave is recorded and flagged on the toolbar icon instead of swallowed', async () => {
  const bg = loadBackground();
  bg.local.full = true;
  bg.listeners.alarm({ name: 'autosave' });
  await waitFor(() => bg.session.data.storageError);

  const flag = bg.session.data.storageError;
  assert.equal(flag.source, 'autosave');
  assert.equal(flag.quota, true);
  assert.match(flag.message, /storage is full/i);
  assert.equal(bg.badge.text, '!');
  assert.match(bg.badge.title, /storage is full/i);

  // Once there is room again, the next autosave clears the warning.
  bg.local.full = false;
  bg.listeners.alarm({ name: 'autosave' });
  await waitFor(() => !bg.session.data.storageError);
  assert.equal(bg.badge.text, '');
  assert.equal(bg.local.data.sessions.length, 1);
});

test('"Autosave now" replies with the storage-full message', async () => {
  const bg = loadBackground();
  bg.local.full = true;
  const reply = await new Promise((resolve) => bg.listeners.message({ type: 'autosaveNow' }, { id: 'self' }, resolve));
  assert.equal(reply.ok, false);
  assert.match(reply.error, /storage is full/i);
  assert.equal(bg.session.data.storageError.source, 'autosave');
});

test('a failed save from the keyboard shortcut is recorded too', async () => {
  const bg = loadBackground();
  bg.local.full = true;
  bg.listeners.command('save-window', { id: 7, windowId: 1 });
  await waitFor(() => bg.session.data.storageError);
  assert.equal(bg.session.data.storageError.source, 'shortcut');
  assert.match(bg.session.data.storageError.message, /storage is full/i);
});

test('an autosave that fails for another reason does not raise the storage warning', async () => {
  const bg = loadBackground();
  bg.chrome.windows.getLastFocused = async () => {
    throw new Error('No current window');
  };
  const reply = await new Promise((resolve) => bg.listeners.message({ type: 'autosaveNow' }, { id: 'self' }, resolve));
  assert.equal(reply.ok, false);
  assert.match(reply.error, /No current window/);
  assert.equal(bg.session.data.storageError, undefined);
  assert.equal(bg.badge.text, undefined);
});
