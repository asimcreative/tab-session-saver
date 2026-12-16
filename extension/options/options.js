'use strict';

(function () {
  const S = window.TabSessions;
  const Settings = window.TabSettings;
  const Transfer = window.TabTransfer;
  const Theme = window.TabTheme;

  const $ = (id) => document.getElementById(id);
  const form = $('form');
  let savedTimer = 0;
  let confirmTimer = 0;

  function flashSaved() {
    $('saved').textContent = 'Saved';
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => ($('saved').textContent = ''), 1600);
  }

  function fillForm(settings) {
    form.elements.autosave.checked = settings.autosave;
    form.elements.autosaveMinutes.value = String(settings.autosaveMinutes);
    form.elements.autosaveLimit.value = String(settings.autosaveLimit);
    form.querySelector(`input[name="autosaveScope"][value="${settings.autosaveScope}"]`).checked = true;
    form.querySelector('.fields').disabled = !settings.autosave;
  }

  function readForm() {
    return {
      autosave: form.elements.autosave.checked,
      autosaveMinutes: Number(form.elements.autosaveMinutes.value),
      autosaveLimit: Number(form.elements.autosaveLimit.value),
      autosaveScope: new FormData(form).get('autosaveScope')
    };
  }

  async function onChange() {
    let settings;
    try {
      settings = await Settings.setSettings(readForm());
    } catch (error) {
      clearTimeout(savedTimer);
      $('saved').textContent = error.message;
      return;
    }
    fillForm(settings);
    flashSaved();
    // The service worker reschedules the alarm; give it a moment.
    setTimeout(showNextRun, 300);
  }

  async function showNextRun() {
    const alarm = await chrome.alarms.get('autosave');
    const text = alarm
      ? `Next autosave around ${new Date(alarm.scheduledTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
      : 'Autosave is off.';
    $('next-run').textContent = text;
  }

  async function showUsage() {
    const [bytes, sessions] = await Promise.all([chrome.storage.local.getBytesInUse(null), Settings.getSessions()]);
    const quota = chrome.storage.local.QUOTA_BYTES || 10485760;
    const autos = sessions.filter((s) => s.kind === 'auto').length;
    const tabs = sessions.reduce((sum, s) => sum + S.countTabs(s), 0);
    $('usage').textContent =
      `${sessions.length} session${sessions.length === 1 ? '' : 's'} (${autos} autosave${autos === 1 ? '' : 's'}), ` +
      `${tabs} tabs, ${Math.max(1, Math.round(bytes / 1024))} KB of ${Math.round(quota / 1048576)} MB.`;
  }

  async function autosaveNow() {
    const button = $('autosave-now');
    button.disabled = true;
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'autosaveNow' });
      if (!reply || !reply.ok) throw new Error((reply && reply.error) || 'No reply.');
      $('next-run').textContent = reply.result.saved ? 'Snapshot saved.' : reply.result.reason;
      showUsage();
    } catch (error) {
      $('next-run').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function exportSessions() {
    const sessions = await Settings.getSessions();
    const data = JSON.stringify(Transfer.exportData(sessions), null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = Transfer.exportFileName();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('import-result').textContent = `Exported ${sessions.length} session${sessions.length === 1 ? '' : 's'}.`;
    $('import-result').className = 'small status-on';
  }

  async function importFile(file) {
    const out = $('import-result');
    try {
      const parsed = Transfer.parseImport(await file.text());
      let summary;
      await Settings.updateSessions((list) => {
        const merged = Transfer.mergeImport(list, parsed.sessions);
        summary = merged;
        return merged.sessions;
      });
      const notes = [];
      if (summary.duplicates) notes.push(`${summary.duplicates} already saved`);
      if (parsed.skippedSessions) notes.push(`${parsed.skippedSessions} empty session${parsed.skippedSessions === 1 ? '' : 's'} skipped`);
      if (parsed.skippedTabs) notes.push(`${parsed.skippedTabs} unusable tab${parsed.skippedTabs === 1 ? '' : 's'} skipped`);
      out.textContent = `Imported ${summary.added} session${summary.added === 1 ? '' : 's'}${notes.length ? ` (${notes.join(', ')})` : ''}.`;
      out.className = 'small status-on';
      showUsage();
    } catch (error) {
      out.textContent = `Import failed: ${error.message}`;
      out.className = 'small error-text';
    }
  }

  /** Destructive buttons need a second click within a few seconds. */
  function confirmClick(button, label, action) {
    button.addEventListener('click', async () => {
      if (button.dataset.confirm !== 'true') {
        button.dataset.confirm = 'true';
        button.textContent = 'Click again to confirm';
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          button.dataset.confirm = '';
          button.textContent = label;
        }, 4000);
        return;
      }
      button.dataset.confirm = '';
      button.textContent = label;
      try {
        await action();
        // There is room again, so drop the "storage is full" warning.
        await Settings.clearStorageError().catch(() => {});
      } catch (error) {
        $('clear-result').textContent = error.message;
      }
      showUsage();
    });
  }

  async function init() {
    fillForm(await Settings.getSettings());
    form.addEventListener('change', onChange);
    form.addEventListener('submit', (e) => e.preventDefault());

    $('autosave-now').addEventListener('click', autosaveNow);
    $('export').addEventListener('click', exportSessions);
    $('import-file').addEventListener('change', (e) => {
      const [file] = e.target.files;
      if (file) importFile(file);
      e.target.value = '';
    });

    confirmClick($('clear-auto'), 'Delete autosaves', async () => {
      await Settings.updateSessions((list) => list.filter((s) => s.kind !== 'auto'));
      $('clear-result').textContent = 'Autosaves deleted.';
    });
    confirmClick($('clear-all'), 'Delete everything', async () => {
      await Settings.setSessions([]);
      $('clear-result').textContent = 'All sessions deleted.';
    });

    const theme = $('theme');
    theme.value = Theme.get();
    theme.addEventListener('change', () => Theme.set(theme.value));

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.sessions) showUsage();
    });

    await Promise.all([showNextRun(), showUsage()]);
    document.body.dataset.ready = 'true';
  }

  init();
})();
