'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../extension/lib/settings.js');

function memoryArea() {
  const data = {};
  return {
    data,
    async get(defaults) {
      const out = {};
      for (const key of Object.keys(defaults)) out[key] = key in data ? structuredClone(data[key]) : defaults[key];
      return out;
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value);
    }
  };
}

test('defaults: autosave on, every 15 minutes, keep 5, current window', () => {
  assert.deepEqual(T.normalizeSettings(null), { autosave: true, autosaveMinutes: 15, autosaveLimit: 5, autosaveScope: 'window' });
});

test('values are validated and clamped', () => {
  assert.deepEqual(T.normalizeSettings({ autosave: false, autosaveMinutes: '30', autosaveLimit: '12.4', autosaveScope: 'all' }), {
    autosave: false,
    autosaveMinutes: 30,
    autosaveLimit: 12,
    autosaveScope: 'all'
  });
  const odd = T.normalizeSettings({ autosave: 'yes', autosaveMinutes: 7, autosaveLimit: 500, autosaveScope: 'tabs' });
  assert.deepEqual(odd, { autosave: true, autosaveMinutes: 15, autosaveLimit: 50, autosaveScope: 'window' });
  assert.equal(T.normalizeSettings({ autosaveLimit: -3 }).autosaveLimit, 1);
  assert.equal(T.normalizeSettings({ autosaveLimit: 'x' }).autosaveLimit, 5);
});

test('settings round-trip through storage', async () => {
  const area = memoryArea();
  assert.deepEqual(await T.getSettings(area), T.normalizeSettings({}));
  await T.setSettings({ autosaveMinutes: 60, autosaveLimit: 3 }, area);
  assert.equal((await T.getSettings(area)).autosaveMinutes, 60);
});

test('updateSessions serialises concurrent updates', async () => {
  const area = memoryArea();
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      T.updateSessions(async (list) => {
        await new Promise((r) => setTimeout(r, Math.random() * 5));
        return list.concat({ id: `s${i}` });
      }, area)
    )
  );
  const saved = await T.getSessions(area);
  assert.equal(saved.length, 20);
});

test('a failed update does not block later ones', async () => {
  const area = memoryArea();
  await assert.rejects(T.updateSessions(() => { throw new Error('boom'); }, area), /boom/);
  await T.updateSessions((list) => list.concat({ id: 'ok' }), area);
  assert.deepEqual(await T.getSessions(area), [{ id: 'ok' }]);
});
