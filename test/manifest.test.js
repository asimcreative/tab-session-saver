'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
const pkg = require('../package.json');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

test('manifest version matches package.json and has a changelog entry', () => {
  assert.equal(manifest.version, pkg.version);
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## ${pkg.version} - `), 'changelog has an entry for this version');
});

test('"save window" uses Alt+Shift+V, so it no longer clashes with Dark Mode Everywhere Lite (Alt+Shift+D)', () => {
  assert.equal(manifest.commands['save-window'].suggested_key.default, 'Alt+Shift+V');
  assert.equal(manifest.commands._execute_action.suggested_key.default, 'Alt+Shift+S');
  const keys = Object.values(manifest.commands).map((c) => c.suggested_key && c.suggested_key.default).filter(Boolean);
  assert.equal(new Set(keys).size, keys.length, 'no duplicate shortcuts');
});

test('the README documents the shortcuts the manifest declares', () => {
  assert.match(readme, /<kbd>Alt<\/kbd>\+<kbd>Shift<\/kbd>\+<kbd>V<\/kbd> saves the current window/);
  assert.match(readme, /<kbd>Alt<\/kbd>\+<kbd>Shift<\/kbd>\+<kbd>S<\/kbd>/);
  assert.doesNotMatch(readme, /<kbd>Alt<\/kbd>\+<kbd>Shift<\/kbd>\+<kbd>D<\/kbd>/);
});

test('popup and options credit the developer', () => {
  for (const page of ['popup/popup.html', 'options/options.html']) {
    const html = fs.readFileSync(path.join(root, 'extension', page), 'utf8');
    assert.match(html, /Developed by <a href="https:\/\/www\.asimsaleem\.dev"[^>]*>Asim Saleem<\/a>/, page);
  }
});

test('the popup has a place to show storage errors', () => {
  const html = fs.readFileSync(path.join(root, 'extension', 'popup', 'popup.html'), 'utf8');
  assert.match(html, /id="storage-error"[^>]*role="alert"/);
});
