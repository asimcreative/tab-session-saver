'use strict';

(function () {
  const S = window.TabSessions;
  const Settings = window.TabSettings;
  const Browser = window.TabBrowser;
  const Theme = window.TabTheme;

  const $ = (id) => document.getElementById(id);
  const GROUP_HEX = {
    grey: '#5f6368',
    blue: '#1a73e8',
    red: '#d93025',
    yellow: '#e37400',
    green: '#188038',
    pink: '#d01884',
    purple: '#a142f4',
    cyan: '#007b83',
    orange: '#e8710a'
  };

  const state = {
    sessions: [],
    query: '',
    filter: 'all',
    expanded: new Set(),
    renaming: null,
    windowId: undefined
  };
  let toastTimer = 0;

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'text') node.textContent = value;
      else if (key === 'className') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children || [])) if (child) node.append(child);
    return node;
  }

  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', path);
    svg.append(p);
    return svg;
  }

  const ICONS = {
    chevron: 'M9 6l6 6-6 6',
    pencil: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3'
  };

  function hostOf(url) {
    try {
      return new URL(url).host || url;
    } catch (e) {
      return url;
    }
  }

  function toast(message, options) {
    const opts = options || {};
    const box = $('toast');
    $('toast-text').textContent = message;
    box.className = 'toast' + (opts.error ? ' error' : '');
    const action = $('toast-action');
    action.hidden = !opts.action;
    action.onclick = opts.action
      ? () => {
          box.hidden = true;
          opts.action();
        }
      : null;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (box.hidden = true), opts.action ? 6000 : 3500);
  }

  /** Shows (or hides) the warning about the last failed save. */
  function showStorageError(flag) {
    const text = Settings.storageErrorText(flag);
    $('storage-error-text').textContent = text;
    $('storage-error').hidden = !text;
  }

  async function refreshStorageError() {
    try {
      showStorageError(await Settings.getStorageError());
    } catch (e) {
      showStorageError(null);
    }
  }

  function send(message) {
    return chrome.runtime.sendMessage(message).then((reply) => {
      if (!reply || !reply.ok) throw new Error((reply && reply.error) || 'No reply from the extension.');
      return reply.result;
    });
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  function visibleSessions() {
    const filtered = state.filter === 'all' ? state.sessions : state.sessions.filter((s) => s.kind === state.filter);
    return S.searchSessions(filtered, state.query);
  }

  function renderCounts() {
    const counts = { all: state.sessions.length, manual: 0, auto: 0 };
    for (const s of state.sessions) counts[s.kind]++;
    for (const span of document.querySelectorAll('[data-count]')) {
      const n = counts[span.dataset.count];
      span.textContent = n ? String(n) : '';
    }
  }

  function renderTabs(session, searching) {
    const wrap = el('div', { className: 'session-tabs', id: `tabs-${session.id}` });
    session.windows.forEach((win, wi) => {
      const groups = new Map((win.groups || []).map((g) => [g.id, g]));
      const label = el('p', { className: 'window-label' }, [
        el('span', { text: session.windows.length > 1 ? `Window ${wi + 1} · ${win.tabs.length} tabs` : `${win.tabs.length} tabs` })
      ]);
      if (session.windows.length > 1) {
        label.append(
          el('button', {
            className: 'link-btn',
            type: 'button',
            text: 'Open this window',
            onclick: () => restoreWindow(session, wi)
          })
        );
      }
      wrap.append(label);
      const list = el('ul', { className: 'tabs' });
      win.tabs.forEach((tab, ti) => {
        const group = tab.groupId !== null && tab.groupId !== undefined ? groups.get(tab.groupId) : null;
        const color = group ? GROUP_HEX[group.color] || GROUP_HEX.grey : null;
        const dot = el('span', { className: 'dot', style: color ? `background:${color}` : null });
        const parts = [dot, el('span', { className: 'tab-title', text: tab.title })];
        if (tab.pinned) parts.push(el('span', { className: 'pin', text: 'Pinned' }));
        if (group && group.title && (ti === 0 || win.tabs[ti - 1].groupId !== tab.groupId)) {
          parts.push(el('span', { className: 'group-label', text: group.title, style: `background:${color}` }));
        }
        parts.push(el('span', { className: 'tab-host', text: hostOf(tab.url) }));
        const match = searching && S.tabMatches(tab, state.query);
        list.append(
          el('li', {}, [
            el(
              'button',
              {
                className: 'tab' + (match ? ' match' : ''),
                type: 'button',
                title: `Open ${tab.url}`,
                onclick: () => restoreTab(session, wi, ti)
              },
              parts
            )
          ])
        );
      });
      wrap.append(list);
    });
    return wrap;
  }

  function renderSession(session, now) {
    const searching = !!state.query.trim();
    const expanded = state.expanded.has(session.id) || (searching && S.matchSession(session, state.query) > 0);
    const item = el('li', { className: 'session', 'data-id': session.id });

    const expand = el(
      'button',
      {
        className: 'icon-btn expand',
        type: 'button',
        'aria-expanded': expanded ? 'true' : 'false',
        'aria-controls': `tabs-${session.id}`,
        'aria-label': `Show tabs in ${session.name}`,
        onclick: () => {
          if (state.expanded.has(session.id)) state.expanded.delete(session.id);
          else state.expanded.add(session.id);
          render();
        }
      },
      icon(ICONS.chevron)
    );

    let text;
    if (state.renaming === session.id) {
      const input = el('input', {
        className: 'field rename-input',
        type: 'text',
        value: session.name,
        maxlength: '120',
        'aria-label': 'New name'
      });
      let done = false;
      const finish = async (save) => {
        if (done) return;
        done = true;
        state.renaming = null;
        if (save && input.value.trim() && input.value.trim() !== session.name) {
          if (await commit((list) => S.renameSession(list, session.id, input.value))) {
            if (state.filter === 'auto') {
              // It is a normal session now; do not let it vanish from the list.
              state.filter = 'all';
              syncFilterButtons();
              render();
            }
            toast(session.kind === 'auto' ? 'Renamed. This session is now kept until you delete it.' : 'Renamed.');
          }
        } else {
          render();
        }
        const button = document.querySelector(`.session[data-id="${session.id}"] .rename`);
        if (button) button.focus();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      });
      input.addEventListener('blur', () => finish(true));
      text = el('div', { className: 'session-text' }, input);
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    } else {
      const when = S.relativeTime(session.kind === 'auto' ? session.updatedAt : session.createdAt, now);
      const meta = el('p', { className: 'session-meta' });
      if (session.kind === 'auto') meta.append(el('span', { className: 'badge', text: 'Auto' }));
      meta.append(`${S.summary(session)} · ${when}`);
      text = el('div', { className: 'session-text' }, [
        el('p', { className: 'session-name', title: session.name, text: session.name }),
        meta
      ]);
    }

    const head = el('div', { className: 'session-head' }, [
      expand,
      text,
      el('button', {
        className: 'btn btn-primary btn-small restore',
        type: 'button',
        text: 'Restore',
        title: 'Open in a new window',
        'aria-label': `Restore ${session.name} in a new window`,
        onclick: () => restoreSession(session)
      }),
      el(
        'button',
        {
          className: 'icon-btn rename',
          type: 'button',
          title: 'Rename',
          'aria-label': `Rename ${session.name}`,
          onclick: () => {
            state.renaming = session.id;
            render();
          }
        },
        icon(ICONS.pencil)
      ),
      el(
        'button',
        {
          className: 'icon-btn danger delete',
          type: 'button',
          title: 'Delete',
          'aria-label': `Delete ${session.name}`,
          onclick: () => removeSession(session)
        },
        icon(ICONS.trash)
      )
    ]);
    item.append(head);
    if (expanded) item.append(renderTabs(session, searching));
    return item;
  }

  function render() {
    const now = Date.now();
    const list = $('list');
    const sessions = visibleSessions();
    list.replaceChildren(...sessions.map((s) => renderSession(s, now)));
    const empty = $('empty');
    empty.hidden = sessions.length > 0;
    if (!sessions.length) {
      empty.firstElementChild.textContent = state.sessions.length ? 'No matches' : 'No sessions yet';
      empty.lastElementChild.textContent = state.sessions.length
        ? 'Try another word, or clear the search.'
        : 'Save this window to keep its tabs for later. Autosaves appear here too.';
    }
    renderCounts();
  }

  async function renderUsage() {
    try {
      const bytes = await chrome.storage.local.getBytesInUse(null);
      const quota = chrome.storage.local.QUOTA_BYTES || 10485760;
      const kb = bytes < 1024 ? '< 1 KB' : `${Math.round(bytes / 1024)} KB`;
      $('usage').textContent = `${kb} of ${Math.round(quota / 1048576)} MB used`;
    } catch (e) {
      $('usage').textContent = '';
    }
  }

  async function renderCounters() {
    try {
      const [own, all] = await Promise.all([
        chrome.tabs.query({ windowId: state.windowId }),
        chrome.tabs.query({ windowType: 'normal' })
      ]);
      const count = (tabs) => tabs.filter((t) => !t.incognito && S.isSaveableUrl(t.url || t.pendingUrl)).length;
      $('count-window').textContent = `(${count(own)})`;
      $('count-all').textContent = `(${count(all)})`;
    } catch (e) {
      /* counts are informational */
    }
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  /**
   * Saves a change to the session list. Returns false (after telling the
   * user why) when the write fails, for example because storage is full.
   */
  async function commit(fn) {
    try {
      state.sessions = await Settings.updateSessions(fn);
    } catch (error) {
      if (Settings.isStorageError(error)) {
        const flag = await Settings.recordStorageError(error, 'popup').catch(() => null);
        showStorageError(flag);
      }
      render();
      toast(error.message, { error: true });
      return false;
    }
    render();
    renderUsage();
    if (!$('storage-error').hidden) {
      await Settings.clearStorageError().catch(() => {});
      showStorageError(null);
    }
    return true;
  }

  async function save(event) {
    event.preventDefault();
    const scope = new FormData($('save-form')).get('scope');
    const button = $('save');
    button.disabled = true;
    try {
      const windows = await Browser.captureWindows(scope, state.windowId);
      if (!windows.length) throw new Error('There are no tabs to save here.');
      const session = S.createSession({ windows, name: $('name').value });
      if (!(await commit((list) => S.addSession(list, session)))) return;
      $('name').value = '';
      state.filter = state.filter === 'auto' ? 'all' : state.filter;
      syncFilterButtons();
      render();
      toast(`Saved "${session.name}" (${S.summary(session)}).`);
    } catch (error) {
      toast(error.message, { error: true });
    } finally {
      button.disabled = false;
    }
  }

  async function restoreSession(session) {
    try {
      // The popup may close as soon as the new window takes focus.
      const result = await send({ type: 'restore', id: session.id });
      toast(`Opened ${result.opened} tab${result.opened === 1 ? '' : 's'}${result.failed ? `, ${result.failed} could not be opened` : ''}.`);
    } catch (error) {
      toast(error.message, { error: true });
    }
  }

  async function restoreWindow(session, windowIndex) {
    try {
      const result = await send({ type: 'restoreWindow', id: session.id, windowIndex });
      toast(`Opened ${result.opened} tabs.`);
    } catch (error) {
      toast(error.message, { error: true });
    }
  }

  async function restoreTab(session, windowIndex, tabIndex) {
    try {
      await send({ type: 'restoreTab', id: session.id, windowIndex, tabIndex, windowId: state.windowId });
      toast('Tab opened.');
    } catch (error) {
      toast(error.message, { error: true });
    }
  }

  async function removeSession(session) {
    const nextFocus = document.querySelector(`.session[data-id="${session.id}"]`);
    const sibling = nextFocus && (nextFocus.nextElementSibling || nextFocus.previousElementSibling);
    const siblingId = sibling && sibling.dataset.id;
    if (!(await commit((list) => S.deleteSession(list, session.id)))) return;
    const target = siblingId && document.querySelector(`.session[data-id="${siblingId}"] .delete`);
    if (target) target.focus();
    else $('search').focus();
    toast(`Deleted "${session.name}".`, {
      action: () => commit((list) => S.addSession(list, session)).then((ok) => ok && toast('Restored to the list.'))
    });
  }

  function syncFilterButtons() {
    for (const chip of document.querySelectorAll('.chip')) {
      chip.setAttribute('aria-pressed', chip.dataset.filter === state.filter ? 'true' : 'false');
    }
  }

  function updateThemeButton(choice) {
    const label = `Theme: ${choice}`;
    $('theme').title = label;
    $('theme').setAttribute('aria-label', label);
  }

  function bind() {
    $('save-form').addEventListener('submit', save);
    $('search').addEventListener('input', (e) => {
      state.query = e.target.value;
      render();
    });
    $('search').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.target.value) {
        e.preventDefault();
        e.target.value = '';
        state.query = '';
        render();
      }
    });
    for (const chip of document.querySelectorAll('.chip')) {
      chip.addEventListener('click', () => {
        state.filter = chip.dataset.filter;
        syncFilterButtons();
        render();
      });
    }
    document.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (e.key === '/' && !typing) {
        e.preventDefault();
        $('search').focus();
      }
    });
    $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
    $('storage-error-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
    $('theme').addEventListener('click', () => updateThemeButton(Theme.next()));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && changes[Settings.ERROR_KEY]) showStorageError(changes[Settings.ERROR_KEY].newValue);
      if (area === 'local' && changes.sessions && state.renaming === null) {
        state.sessions = S.sortSessions(changes.sessions.newValue || []);
        render();
        renderUsage();
      }
    });
  }

  async function init() {
    updateThemeButton(Theme.get());
    bind();
    // ?windowId= lets tests open the popup as a page and still target a window.
    const param = Number(new URLSearchParams(location.search).get('windowId'));
    state.windowId = Number.isInteger(param) && param > 0 ? param : (await chrome.windows.getCurrent()).id;
    state.sessions = S.sortSessions(await Settings.getSessions());
    render();
    await Promise.all([renderUsage(), renderCounters(), refreshStorageError()]);
    document.body.dataset.ready = 'true';
  }

  init();
})();
