/* sheet-picker.js: the "which paper?" chooser, used on the Construct and Free fold screens.

   mount(root, {get, choose}) draws a grid of shapes and a form for your own corners.
   get() says which spec is in use now; choose(spec) is called when another is picked.
   The picker only chooses: what happens to work already on the table is up to the screen. */
(function (SF) {
  'use strict';

  const S = SF.sheet;
  const { $, escapeHTML: esc } = SF.ui;

  /* A little picture of a sheet on its bench. The sheet's y runs up; the picture's runs down. */
  function thumbnail(spec) {
    const sheet = S.make(spec);
    const side = Math.max(sheet.width, sheet.height) * 1.2;
    const x = sheet.centre[0] - side / 2;
    const y = sheet.centre[1] - side / 2;
    const flip = v => 2 * sheet.centre[1] - v;
    const points = sheet.poly.map(p => `${+p[0].toFixed(4)},${+flip(p[1]).toFixed(4)}`).join(' ');
    return `<svg viewBox="${x} ${y} ${side} ${side}" aria-hidden="true"><polygon points="${points}" style="fill:var(--paper);stroke:var(--paper-ink)" stroke-width="${side * 0.018}" stroke-linejoin="round"/></svg>`;
  }

  const TEMPLATE = '0, 0\n2, 0\n2, 1\n0.5, 1.5';

  function mount(root, { get, choose }) {
    root.classList.add('picker');
    let formText = null;

    function draw() {
      const now = S.make(get());
      const tile = (spec, name, size, extra = '') =>
        `<li><button type="button" class="shape" data-shape="${spec.id}" aria-pressed="${spec.id === now.id}" data-key="shape-${spec.id}">${thumbnail(spec)}<strong>${esc(name)}</strong><small>${esc(size)}</small></button></li>`;
      const preset = S.PRESETS.map(p => tile({ id: p.id }, p.name, p.size)).join('');
      const custom = now.id === 'custom' ? now.spec : { id: 'custom', pts: S.checkCorners([[0, 0], [2, 0], [2, 1], [0.5, 1.5]]).pts };
      const typed = formText !== null ? formText : (now.id === 'custom' ? now.spec.pts.map(p => p.join(', ')).join('\n') : TEMPLATE);
      root.innerHTML = `<ul class="shapes">${preset}${tile(custom, S.CUSTOM.name, now.id === 'custom' ? `${now.n} corners` : S.CUSTOM.size)}</ul>
        <form class="corners" novalidate>
          <label for="${root.id}-corners"><strong>Your own corners</strong><span>One corner per line, as x, y. Fractions are fine.</span></label>
          <textarea id="${root.id}-corners" name="pts" rows="5" spellcheck="false" autocomplete="off" data-key="${root.id}-pts">${esc(typed)}</textarea>
          <p class="say soft">Three to eight corners, going round the edge, with no dents.</p>
          <div class="row"><button type="submit" class="button primary" data-key="${root.id}-use">Use these corners</button></div>
          <p class="say problem" role="alert" hidden></p>
        </form>`;
    }

    root.addEventListener('click', e => {
      const b = e.target.closest('button.shape');
      if (!b) return;
      const id = b.dataset.shape;
      if (id === 'custom') {
        root.querySelector('textarea').focus();
        const current = S.make(get());
        if (current.id === 'custom') return;
        /* picking the tile alone uses the example corners shown in the box */
        const checked = S.parseCorners(root.querySelector('textarea').value);
        if (checked.ok) choose({ id: 'custom', pts: checked.pts });
        return;
      }
      choose({ id });
    });

    root.addEventListener('input', e => {
      if (e.target.matches('textarea')) formText = e.target.value;
    });

    root.addEventListener('submit', e => {
      e.preventDefault();
      const checked = S.parseCorners(root.querySelector('textarea').value);
      const problem = $('.problem', root);
      if (!checked.ok) {
        problem.textContent = checked.why;
        problem.hidden = false;
        SF.ui.announce(checked.why);
        return;
      }
      problem.hidden = true;
      formText = null;
      choose({ id: 'custom', pts: checked.pts });
    });

    let drawn = null;
    const key = () => JSON.stringify(S.make(get()).spec);

    function refresh() {
      const now = key();
      if (now === drawn) return;
      const typing = root.contains(document.activeElement) && document.activeElement.matches('textarea');
      if (typing) {
        /* only the highlighted tile changes while you are typing */
        for (const b of root.querySelectorAll('button.shape')) b.setAttribute('aria-pressed', b.dataset.shape === S.make(get()).id);
        return;
      }
      const focused = root.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
      formText = null;
      draw();
      drawn = now;
      if (focused) {
        const again = root.querySelector(`[data-key="${focused}"]`);
        if (again) again.focus({ preventScroll: true });
      }
    }

    draw();
    drawn = key();
    return { refresh };
  }

  SF.sheetPicker = { mount, thumbnail };
})(globalThis.SF || (globalThis.SF = {}));
