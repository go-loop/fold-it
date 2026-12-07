/* app.js: switches views, runs the single animation loop, saves, and handles
   the header, keyboard shortcuts and files. Loaded last. */
(function (SF) {
  'use strict';

  const U = SF.ui;
  const { $, $$ } = U;
  const VIEWS = {
    construct: SF.viewConstruct,
    fold: SF.viewFold,
    solid: SF.viewSolid,
    axioms: SF.viewAxioms
  };

  const s = { view: 'fold', theme: null, ready: false, saveTimer: 0, raf: 0 };
  const view = () => VIEWS[s.view];

  /* ---------- drawing, only when something asks for it ---------- */
  function tick(now) {
    s.raf = 0;
    if (view().frame(now)) redraw();
  }
  function redraw() {
    if (!s.raf && s.ready) s.raf = requestAnimationFrame(tick);
  }

  /* ---------- saving ---------- */
  const snapshot = () => ({
    version: 2,
    view: s.view,
    theme: s.theme,
    construct: SF.viewConstruct.snapshot(),
    fold: SF.viewFold.snapshot(),
    solid: SF.viewSolid.snapshot()
  });
  function save() {
    clearTimeout(s.saveTimer);
    s.saveTimer = 0;
    if (s.ready) U.storage.write(snapshot());
  }
  /* Called by the views after any change. While restoring, nothing is written back. */
  function changed() {
    if (!s.ready) return;
    updateHeader();
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(save, 250);
    redraw();
  }

  /* ---------- header and tabs ---------- */
  function updateHeader() {
    const editable = s.view === 'construct' || s.view === 'fold';
    for (const [id, can, name, keys] of [['#undo', 'canUndo', 'Undo', 'Ctrl+Z'], ['#redo', 'canRedo', 'Redo', 'Ctrl+Shift+Z']]) {
      const button = $(id);
      button.disabled = !editable || !view()[can]();
      button.title = editable ? `${name} (${keys})` : `${name} works on the Fold and Geometry screens`;
    }
  }

  /* "chosen" means the caller has already decided what the 3D view should replay. */
  function go(name, { chosen = false } = {}) {
    if (!VIEWS[name]) name = 'construct';
    const from = s.view;
    if (from === 'solid' && name !== 'solid') SF.viewSolid.hide();
    if (name === 'solid' && !chosen && (from === 'construct' || from === 'fold')) {
      SF.viewSolid.prefer(from === 'fold' ? 'fold' : 'construction');
    }
    s.view = name;
    for (const key of Object.keys(VIEWS)) $('#view-' + key).hidden = key !== name;
    for (const tab of $$('.tabs button')) {
      if (tab.dataset.view === name) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    $('#app').dataset.view = name;
    if (s.ready) view().show();
    changed();
  }

  function watch(source) {
    SF.viewSolid.watch(source);
    go('solid', { chosen: true });
    $$('.tabs button').find(b => b.dataset.view === 'solid').focus({ preventScroll: true });
  }

  /* ---------- theme ---------- */
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : darkQuery.matches);
  let imposed = false; /* a page that embeds this one may set the theme itself: leave that be */
  function applyTheme() {
    if (s.theme) {
      root.dataset.theme = s.theme;
      imposed = true;
    } else if (imposed) {
      delete root.dataset.theme;
      imposed = false;
    }
    U.forgetColours();
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', U.colour('bench'));
    redraw();
  }

  /* ---------- files ---------- */
  function saveFile() {
    const data = {
      app: 'fold-it', version: 2,
      construct: SF.viewConstruct.snapshot(),
      fold: SF.viewFold.snapshot()
    };
    U.download('fold-it.json', JSON.stringify(data, null, 1), 'application/json');
  }

  async function openFile(file) {
    let data = null;
    try {
      if (file.size > 2e6) throw new Error('too large');
      data = JSON.parse(await file.text());
    } catch (error) {
      data = null;
    }
    /* version 1 files held the construction at the top level */
    const construct = data && (data.construct || (Array.isArray(data.steps) ? data : null));
    const folds = data && data.fold;
    if (!construct && !folds) {
      U.toast('That file is not a Fold It sheet.');
      return;
    }
    const before = snapshot();
    try {
      let dropped = 0;
      if (construct) dropped += SF.viewConstruct.load(construct).dropped;
      if (folds) dropped += SF.viewFold.load(folds).dropped;
      go(construct ? 'construct' : 'fold', { chosen: true });
      U.toast(dropped ? `Opened, but ${dropped} damaged ${dropped === 1 ? 'step was' : 'steps were'} left out.` : 'File opened.');
    } catch (error) {
      console.warn('Fold It could not open that file', error);
      SF.viewConstruct.load(before.construct);
      SF.viewFold.load(before.fold);
      go('construct', { chosen: true });
      U.toast('That file is damaged and could not be opened.');
    }
    changed();
  }

  /* ---------- starting ---------- */
  function restore(data) {
    const d = data && typeof data === 'object' ? data : {};
    s.theme = d.theme === 'light' || d.theme === 'dark' ? d.theme : null;
    applyTheme();
    let dropped = 0;
    dropped += SF.viewConstruct.load(d.construct).dropped;
    dropped += SF.viewFold.load(d.fold).dropped;
    SF.viewSolid.load(d.solid);
    s.view = 'fold';
    go(typeof d.view === 'string' && Object.prototype.hasOwnProperty.call(VIEWS, d.view) ? d.view : 'fold', { chosen: true });
    return dropped;
  }

  function bind() {
    $('.tabs').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b && b.dataset.view !== s.view) go(b.dataset.view);
    });
    const history = what => {
      if (s.view !== 'construct' && s.view !== 'fold') return;
      view()[what]();
      updateHeader();
      redraw();
    };
    $('#undo').addEventListener('click', () => history('undo'));
    $('#redo').addEventListener('click', () => history('redo'));
    $('#theme').addEventListener('click', () => {
      s.theme = isDark() ? 'light' : 'dark';
      applyTheme();
      changed();
      U.announce(s.theme === 'dark' ? 'Dark colours.' : 'Light colours.');
    });
    darkQuery.addEventListener('change', applyTheme);
    new MutationObserver(() => {
      U.forgetColours();
      redraw();
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    const help = $('#help');
    const openHelp = () => { if (!help.open) help.showModal(); };
    $('#help-open').addEventListener('click', openHelp);
    $('#help-close').addEventListener('click', () => help.close());
    help.addEventListener('click', e => { if (e.target === help) help.close(); });

    for (const group of $$('[data-zoom]')) {
      group.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (b) view().zoom(b.dataset.step);
      });
    }

    $('#file-save').addEventListener('click', saveFile);
    $('#file-open').addEventListener('click', () => $('#file-input').click());
    $('#file-input').addEventListener('change', e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) openFile(file);
    });

    document.addEventListener('keydown', e => {
      if (e.defaultPrevented || help.open || e.altKey) return;
      const target = e.target;
      const typing = target.matches('input:not([type="range"]), textarea, select');
      if (typing) return;
      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') history(e.shiftKey ? 'redo' : 'undo');
        else if (k === 'y') history('redo');
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === '?') {
        openHelp();
        e.preventDefault();
        return;
      }
      /* single keys belong to the paper, not to whatever button has focus */
      if (target !== document.body && target.tagName !== 'CANVAS') return;
      const sheet = { construct: '#sheet', fold: '#table' }[s.view];
      if (sheet && target === document.body && /^(Arrow|\[|\]| $)/.test(e.key)) $(sheet).focus({ preventScroll: true });
      if (view().key(e)) {
        e.preventDefault();
        updateHeader();
        redraw();
      }
    });

    const observer = new ResizeObserver(() => {
      if (!s.ready) return;
      view().resize();
      redraw();
    });
    for (const stage of $$('.stage')) observer.observe(stage);
    window.addEventListener('pagehide', () => { if (s.saveTimer) save(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && s.saveTimer) save(); });
    if (document.fonts) {
      Promise.all(["500 16px 'SF Sans'", "700 18px 'SF Serif'"].map(f => document.fonts.load(f).catch(() => null)))
        .then(() => redraw());
    }
  }

  function boot() {
    SF.viewConstruct.init();
    SF.viewFold.init();
    SF.viewSolid.init();
    SF.viewAxioms.init();
    bind();
    const stored = U.storage.read();
    if (!stored.data && !stored.damaged) {
      const old = U.storage.readVersion1();
      if (old) {
        try { stored.data = { construct: SF.construction.fromVersion1(old) }; } catch (error) { /* unreadable: start fresh */ }
      }
    }
    let damaged = stored.damaged;
    let dropped = 0;
    s.ready = false;
    try {
      dropped = restore(stored.data);
    } catch (error) {
      /* nothing saved may stop the app from opening */
      console.warn('Fold It could not read its saved work', error);
      U.storage.clear();
      damaged = true;
      dropped = 0;
      restore(null);
    }
    s.ready = true;
    view().show();
    updateHeader();
    save();
    redraw();
    if (damaged) U.toast('Your saved work could not be read, so Fold It started fresh.');
    else if (dropped) U.toast(`Some saved steps were damaged. ${dropped} left out.`);
  }

  SF.app = { redraw, changed, go, watch };
  boot();
})(globalThis.SF || (globalThis.SF = {}));
