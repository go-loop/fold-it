/* view-axioms.js: the seven axioms as diagrams, drawn from the same solver that folds
   the paper, and the classic constructions they make possible. */
(function (SF) {
  'use strict';

  const { geometry: G, axioms: A, library: Lib, ui: U } = SF;
  const { $ } = U;

  const X = v => (v * 100).toFixed(2);
  const Y = v => ((1 - v) * 100).toFixed(2);
  const SUB = ['₁', '₂'];
  const SERIF = "font:700 7.5px 'SF Serif',Georgia,serif";

  const line = (p, q, ink, width, dash = '') =>
    `<line x1="${X(p[0])}" y1="${Y(p[1])}" x2="${X(q[0])}" y2="${Y(q[1])}" style="stroke:${ink}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>`;

  const text = (p, label, ink, dx, dy) =>
    `<text x="${Number(X(p[0])) + dx}" y="${Number(Y(p[1])) + dy}" style="fill:${ink};stroke:var(--paper);stroke-width:2.4px;paint-order:stroke;${SERIF}">${label}</text>`;

  /* A fold-and-unfold arrow from p to q. */
  function arrow(p, q) {
    const a = [p[0] * 100, (1 - p[1]) * 100];
    const b = [q[0] * 100, (1 - q[1]) * 100];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 8) return '';
    let n = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    if (n[1] > 0) n = [-n[0], -n[1]];
    const bow = Math.min(15, length * 0.25);
    const mid = [(a[0] + b[0]) / 2 + n[0] * bow, (a[1] + b[1]) / 2 + n[1] * bow];
    const toward = (from, to, d) => {
      const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      return [from[0] + (to[0] - from[0]) / l * d, from[1] + (to[1] - from[1]) / l * d];
    };
    const start = toward(a, mid, 3);
    const end = toward(b, mid, 3.4);
    const head = (tip, filled) => {
      const base = toward(tip, mid, 4.6);
      const side = [-(base[1] - tip[1]) * 0.45, (base[0] - tip[0]) * 0.45];
      return `<path d="M${tip} L${[base[0] + side[0], base[1] + side[1]]} L${toward(tip, mid, 3.4)} L${[base[0] - side[0], base[1] - side[1]]}Z" style="fill:${filled ? 'var(--fold)' : 'var(--paper)'};stroke:var(--fold)" stroke-width="0.6" stroke-linejoin="round"/>`;
    };
    return `<path d="M${start} Q${mid} ${end}" style="fill:none;stroke:var(--fold)" stroke-width="0.9"/>${head(end, true)}${head(start, false)}`;
  }

  /* The example for axiom k, solved. */
  function plate(k) {
    const axiom = A.LIST[k - 1];
    let n = 0;
    const inputs = [...axiom.slots].map(type => {
      const v = axiom.example[n++];
      return type === 'p' ? { t: 'p', x: v[0], y: v[1] } : { t: 'l', ...G.lineThrough([v[0], v[1]], [v[2], v[3]]) };
    });
    const folds = A.solve(k, inputs).filter(L => G.clipLineToSquare(L));
    let chosen = 0;
    if (axiom.prefer) {
      const wanted = folds.findIndex(L => G.sameLine(L, G.line(axiom.prefer.a, axiom.prefer.b, axiom.prefer.c), 1e-2));
      if (wanted >= 0) chosen = wanted;
    }
    const fold = folds[chosen];
    const parts = ['<rect width="100" height="100" style="fill:var(--paper)"/>'];

    const count = { p: 0, l: 0 };
    const total = { p: [...axiom.slots].filter(t => t === 'p').length, l: [...axiom.slots].filter(t => t === 'l').length };
    const names = inputs.map(o => {
      const i = count[o.t]++;
      return (o.t === 'p' ? 'p' : 'ℓ') + (total[o.t] > 1 ? SUB[i] : '');
    });
    inputs.forEach((o, i) => {
      if (o.t !== 'l') return;
      const [p, q] = G.clipLineToSquare(o);
      parts.push(line(p, q, 'var(--paper-ink)', 1.1));
    });
    folds.forEach((L, i) => {
      if (i === chosen) return;
      const [p, q] = G.clipLineToSquare(L);
      parts.push(line(p, q, 'var(--paper-soft)', 0.7, '2.4 2'));
    });
    if (fold) {
      const [p, q] = G.clipLineToSquare(fold);
      parts.push(line(p, q, 'var(--valley)', 1.7, '4.4 2.6'));
    }
    inputs.forEach((o, i) => {
      if (o.t !== 'l') return;
      const [p, q] = G.clipLineToSquare(o);
      const f = 0.1 + 0.07 * i;
      parts.push(text([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], names[i], 'var(--paper-ink)', 1.5, -2.5));
    });
    if (fold) {
      for (const j of axiom.moves) {
        const p = [inputs[j].x, inputs[j].y];
        const q = G.reflect(fold, p);
        parts.push(arrow(p, q));
        parts.push(`<circle cx="${X(q[0])}" cy="${Y(q[1])}" r="2.3" style="fill:var(--paper);stroke:var(--fold)" stroke-width="0.9"/>`);
        parts.push(text(q, names[j] + '′', 'var(--fold)', 3, 7));
      }
      if (k === 3) {
        /* show the line travelling onto the other one */
        const [p, q] = G.clipLineToSquare(inputs[0]);
        let best = null;
        for (let f = 0.04; f < 0.97; f += 0.02) {
          const from = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
          const to = G.reflect(fold, from);
          if (!G.insideSquare(from) || !to.every(v => v > 0.05 && v < 0.95)) continue;
          const reach = G.distance(from, to);
          if (!best || reach > best.reach) best = { from, to, reach };
        }
        if (best) parts.push(arrow(best.from, best.to));
      }
    }
    inputs.forEach((o, i) => {
      if (o.t !== 'p') return;
      parts.push(`<circle cx="${X(o.x)}" cy="${Y(o.y)}" r="2.2" style="fill:var(--paper-ink)"/>`);
      parts.push(text([o.x, o.y], names[i], 'var(--paper-ink)', -9, -3));
    });
    const described = `${axiom.name}. ${axiom.text}`;
    return `<svg viewBox="-3 -3 106 106" role="img" aria-label="Diagram: ${described}">${parts.join('')}</svg>`;
  }

  function render() {
    const plates = A.LIST.map((axiom, i) => `<article class="plate">
        <figure>${plate(i + 1)}</figure>
        <h3><span>${A.ROMAN[i]}</span>${axiom.name}</h3>
        <p>${axiom.text}</p>
        <p class="maths">${axiom.maths}</p>
        <button type="button" class="button" data-try="${i + 1}">Try axiom ${A.ROMAN[i]}</button>
      </article>`).join('');
    const classics = Lib.CONSTRUCTIONS.map(c =>
      `<li><button type="button" class="list-item" data-classic="${c.id}"><span><strong>${c.name}</strong><small>${c.blurb}</small></span></button></li>`).join('');

    $('#axioms-page').innerHTML = `
      <h2>The seven folds</h2>
      <p class="lead">With one straight fold at a time, these are all the ways to line up points and lines on a flat sheet. Humiaki Huzita set out six of them; Koshiro Hatori added the seventh. Together they reach further than ruler and compass.</p>
      <div class="plates">${plates}</div>
      <h2 class="section">What this makes possible</h2>
      <p>Five constructions to walk through on the sheet, one crease at a time. The last two cannot be done with ruler and compass at all.</p>
      <ul class="list classics-grid">${classics}</ul>
      <h2 class="section">Reading the diagrams</h2>
      <p>A dashed line is a valley fold, which comes towards you. A dash-dot line is a mountain fold, which goes away. An arrow with a filled head shows where the paper goes; a second, open head means fold and then unfold.</p>`;
  }

  SF.viewAxioms = {
    init() {
      render();
      $('#axioms-page').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        SF.app.go('construct');
        if (b.dataset.try) SF.viewConstruct.useTool(Number(b.dataset.try));
        else SF.viewConstruct.loadClassic(b.dataset.classic);
      });
    },
    show() {},
    resize() {},
    frame: () => false,
    key: () => false,
    canUndo: () => false,
    canRedo: () => false,
    zoom() {}
  };
})(globalThis.SF || (globalThis.SF = {}));
