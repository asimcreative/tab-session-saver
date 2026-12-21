'use strict';

// End-to-end smoke test: loads the unpacked extension in Chromium, opens a
// few local pages (one pinned, two in a tab group), then saves, searches,
// renames, restores, deletes, autosaves, exports and imports sessions
// through the real popup, options page and service worker.
// Usage: npm run smoke   (SMOKE_SCREENSHOTS=<dir> saves screenshots, HEADED=1 shows the browser)

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const extDir = path.join(root, 'extension');
const shotDir = process.env.SMOKE_SCREENSHOTS || '';

function startServer() {
  const server = http.createServer((req, res) => {
    const name = req.url.replace(/[^a-z]/g, '') || 'home';
    const title = name.charAt(0).toUpperCase() + name.slice(1);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>${title} page</title><h1>${title}</h1>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Playwright's own Chromium if installed, else any Playwright-managed build on this machine. */
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  try {
    if (fs.existsSync(chromium.executablePath())) return undefined;
  } catch (e) {
    /* fall through */
  }
  const cache =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
      : path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright'));
  if (!fs.existsSync(cache)) return undefined;
  const builds = fs
    .readdirSync(cache)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const build of builds) {
    const hit = [
      path.join(cache, build, 'chrome-win64', 'chrome.exe'),
      path.join(cache, build, 'chrome-win', 'chrome.exe'),
      path.join(cache, build, 'chrome-linux', 'chrome'),
      path.join(cache, build, 'chrome-linux64', 'chrome'),
      path.join(cache, build, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
    ].find((p) => fs.existsSync(p));
    if (hit) return hit;
  }
  return undefined;
}

async function shot(page, name) {
  if (!shotDir) return;
  fs.mkdirSync(shotDir, { recursive: true });
  await page.bringToFront();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shotDir, name), fullPage: true });
}

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tss-profile-'));
  const executablePath = findChromium();

  const context = await chromium.launchPersistentContext(profile, {
    headless: !process.env.HEADED,
    executablePath,
    acceptDownloads: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`]
  });

  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    const extensionId = new URL(worker.url()).host;
    console.log(`browser: Chromium ${context.browser() ? context.browser().version() : ''} (${executablePath || 'playwright default'})`);
    console.log(`extension id: ${extensionId}`);

    const commands = await worker.evaluate(() => chrome.commands.getAll());
    for (const c of commands) assert.ok(c.shortcut, `shortcut for ${c.name}`);
    console.log(`shortcuts: ${commands.map((c) => `${c.name}=${c.shortcut}`).join(', ')}`);

    for (const name of ['alpha', 'beta', 'gamma']) await (await context.newPage()).goto(`${base}/${name}`);

    // Pin one tab and group two, like a real window.
    const windowId = await worker.evaluate(async (origin) => {
      const tabs = (await chrome.tabs.query({})).filter((t) => t.url.startsWith(origin));
      const byName = (n) => tabs.find((t) => t.url.endsWith(n));
      await chrome.tabs.update(byName('alpha').id, { pinned: true });
      const groupId = await chrome.tabs.group({ tabIds: [byName('beta').id, byName('gamma').id] });
      await chrome.tabGroups.update(groupId, { title: 'Reading', color: 'green' });
      return tabs[0].windowId;
    }, base);

    // Open the popup in its own window so it is not part of the saved window.
    const popupUrl = `chrome-extension://${extensionId}/popup/popup.html?windowId=${windowId}`;
    const [popup] = await Promise.all([
      context.waitForEvent('page', (p) => p.url().startsWith(`chrome-extension://${extensionId}/popup/`)),
      worker.evaluate((url) => chrome.windows.create({ url, width: 440, height: 720 }), popupUrl)
    ]);
    await popup.setViewportSize({ width: 430, height: 720 });
    await popup.waitForSelector('body[data-ready="true"]');
    assert.equal(await popup.textContent('#count-window'), '(3)');
    assert.equal(await popup.isVisible('#empty'), true);

    // Save
    await popup.fill('#name', 'Research');
    await popup.click('#save');
    await popup.waitForSelector('.session');
    assert.equal(await popup.textContent('.session-name'), 'Research');
    assert.match(await popup.textContent('.session-meta'), /^3 tabs · 1 group · just now$/);
    console.log(`saved: ${await popup.textContent('.session-meta')}`);

    // Search
    await popup.fill('#search', 'gamma');
    await popup.waitForSelector('.tab.match');
    assert.equal(await popup.locator('.tab.match').count(), 1);
    await popup.fill('#search', 'nothing-like-this');
    await popup.waitForSelector('#empty:not([hidden])');
    assert.equal(await popup.textContent('.empty-title'), 'No matches');
    await popup.fill('#search', '');
    console.log('search: tab match highlighted, empty state shown for no match');

    // Rename with the keyboard
    await popup.click('.session .rename');
    await popup.fill('.rename-input', 'Weekend research');
    await popup.press('.rename-input', 'Enter');
    await popup.waitForFunction(() => document.querySelector('.session-name').textContent === 'Weekend research');
    const stored = await worker.evaluate(() => chrome.storage.local.get('sessions'));
    assert.equal(stored.sessions[0].name, 'Weekend research');
    const groups = stored.sessions[0].windows[0].groups;
    assert.deepEqual(groups, [{ id: 0, title: 'Reading', color: 'green', collapsed: false }]);
    console.log('rename: stored');

    // Expand and open a single tab into the original window
    await popup.click('.session .expand');
    await popup.waitForSelector('.session-tabs .tab');
    await shot(popup, 'popup-light.png');
    const before = await worker.evaluate((id) => chrome.tabs.query({ windowId: id }).then((t) => t.length), windowId);
    await popup.click('.session-tabs .tab >> nth=2');
    await popup.waitForFunction(() => document.getElementById('toast-text').textContent === 'Tab opened.');
    const after = await worker.evaluate((id) => chrome.tabs.query({ windowId: id }).then((t) => t.length), windowId);
    assert.equal(after, before + 1);
    console.log('restore single tab: opened in the original window');

    // Restore the whole session into a new window
    const windowsBefore = await worker.evaluate(() => chrome.windows.getAll().then((w) => w.length));
    await popup.click('.session .restore');
    await popup.waitForFunction(() => /^Opened 3 tabs/.test(document.getElementById('toast-text').textContent));
    const restored = await worker.evaluate(async (count) => {
      const windows = await chrome.windows.getAll({ populate: true });
      const win = windows[windows.length - 1];
      const groupsInWin = await chrome.tabGroups.query({ windowId: win.id });
      return {
        windows: windows.length - count,
        urls: win.tabs.map((t) => (t.url || t.pendingUrl).replace(/^http:\/\/127\.0\.0\.1:\d+/, '')),
        pinned: win.tabs.filter((t) => t.pinned).length,
        groups: groupsInWin.map((g) => `${g.title}/${g.color}`)
      };
    }, windowsBefore);
    assert.deepEqual(restored, { windows: 1, urls: ['/alpha', '/beta', '/gamma'], pinned: 1, groups: ['Reading/green'] });
    console.log(`restore session: ${JSON.stringify(restored)}`);

    // Autosave through the service worker, twice (second run sees no change)
    const first = await worker.evaluate(() => autosave());
    const second = await worker.evaluate(() => autosave());
    assert.equal(first.saved, true);
    assert.equal(second.saved, false);
    const alarm = await worker.evaluate(() => chrome.alarms.get('autosave'));
    assert.equal(alarm.periodInMinutes, 15);
    await popup.waitForSelector('.badge');
    console.log(`autosave: first saved, second skipped (${second.reason}); alarm every ${alarm.periodInMinutes} min`);

    // Delete and undo
    await popup.click('.chip[data-filter="manual"]');
    await popup.click('.session .delete');
    await popup.waitForSelector('#toast-action:not([hidden])');
    assert.equal(await popup.locator('.session').count(), 0);
    await popup.click('#toast-action');
    await popup.waitForSelector('.session');
    await popup.click('.chip[data-filter="all"]');
    assert.equal(await popup.locator('.session').count(), 2);
    console.log('delete + undo: ok');

    // One window of a session: tabs that cannot be opened are reported
    await worker.evaluate(async (origin) => {
      const tab = (url) => ({ url, title: url, pinned: false, groupId: null });
      const bad = tab('javascript:void 0');
      const windows = [[tab(`${origin}/alpha`), bad], [bad]].map((tabs) => ({ tabs, groups: [] }));
      const session = self.TabSessions.createSession({ name: 'Blocked tabs', windows });
      await self.TabSettings.updateSessions((list) => self.TabSessions.addSession(list, session));
    }, base);
    const blocked = popup.locator('.session', { hasText: 'Blocked tabs' });
    await blocked.locator('.expand').click();
    assert.deepEqual(await blocked.locator('.window-label span').allTextContents(), ['Window 1 · 2 tabs', 'Window 2 · 1 tab']);
    for (const [index, message] of ['Opened 1 tab, 1 could not be opened.', 'The tab could not be opened.'].entries()) {
      await blocked.locator('.window-label button').nth(index).click();
      await popup.waitForFunction((text) => document.getElementById('toast-text').textContent === text, message);
    }
    await worker.evaluate(async () => {
      const windows = await chrome.windows.getAll();
      await chrome.windows.remove(windows[windows.length - 1].id);
      await self.TabSettings.updateSessions((list) => list.filter((s) => s.name !== 'Blocked tabs'));
    });
    console.log('open one window: tabs that could not be opened are reported');

    // Storage full: make local writes fail the way Chrome does over the quota
    const failed = await worker.evaluate(async () => {
      const area = chrome.storage.local;
      self.realSet = area.set;
      area.set = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
      try {
        await autosave();
        return 'saved';
      } catch (error) {
        return error.message;
      }
    });
    assert.match(failed, /^Storage is full/);
    await popup.waitForSelector('#storage-error:not([hidden])');
    assert.match(await popup.textContent('#storage-error-text'), /^Autosave failed\. Storage is full/);
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '!');
    await worker.evaluate(async () => {
      chrome.storage.local.set = self.realSet;
      await autosave();
    });
    await popup.waitForSelector('#storage-error', { state: 'hidden' });
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '');
    console.log('storage full: autosave error shown in the popup and on the icon, cleared after the next save');

    // Renaming an autosave keeps it as a normal session
    await popup.click('.chip[data-filter="auto"]');
    await popup.click('.session .rename');
    await popup.fill('.rename-input', 'Kept autosave');
    await popup.press('.rename-input', 'Enter');
    await popup.waitForFunction(() => /kept until you delete it/.test(document.getElementById('toast-text').textContent));
    assert.equal(await popup.locator('.session').count(), 2, 'the list shows all sessions again');
    const kinds = await worker.evaluate(() => chrome.storage.local.get('sessions').then((r) => r.sessions.map((s) => s.kind)));
    assert.deepEqual(kinds, ['manual', 'manual']);
    console.log('rename an autosave: stored as a normal session');

    // Options: interval and limit, export, import
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options/options.html`);
    await options.waitForSelector('body[data-ready="true"]');
    await options.selectOption('#autosaveMinutes', '30');
    await options.waitForFunction(() => document.getElementById('next-run').textContent.startsWith('Next autosave'));
    await options.waitForTimeout(400);
    const rescheduled = await worker.evaluate(() => chrome.alarms.get('autosave'));
    assert.equal(rescheduled.periodInMinutes, 30);

    const [download] = await Promise.all([options.waitForEvent('download'), options.click('#export')]);
    const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(exported.format, 'tab-session-saver');
    assert.equal(exported.sessions.length, 2);
    assert.match(download.suggestedFilename(), /^tab-sessions-\d{4}-\d{2}-\d{2}\.json$/);

    const listFile = path.join(profile, 'links.txt');
    fs.writeFileSync(listFile, `${base}/delta | Delta\n${base}/epsilon\njavascript:alert(1)\n`);
    await options.setInputFiles('#import-file', listFile);
    await options.waitForFunction(() => document.getElementById('import-result').textContent.startsWith('Imported'));
    const importText = await options.textContent('#import-result');
    assert.equal(importText, 'Imported 1 session (1 unusable tab skipped).');
    await options.setInputFiles('#import-file', await download.path());
    await options.waitForFunction((t) => document.getElementById('import-result').textContent !== t, importText);
    assert.equal(await options.textContent('#import-result'), 'Imported 0 sessions (2 already saved).');
    console.log('options: alarm rescheduled to 30 min, export has 2 sessions, imports merged without duplicates');
    await shot(options, 'options-light.png');

    // Dark theme
    await popup.click('#theme');
    await popup.click('#theme');
    assert.equal(await popup.getAttribute('html', 'data-theme'), 'dark');
    await shot(popup, 'popup-dark.png');

    console.log('smoke test passed');
  } finally {
    await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
    server.close();
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    } catch (e) {
      /* Chromium may still hold files on Windows; the OS temp cleanup removes them */
    }
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
