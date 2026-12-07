/* view-construct.js: creases on the flat sheet, made with the seven axioms. */
(function (SF) {
  'use strict';

  const { geometry: G, axioms: A, construction: C, library: Lib, sheet: Sheet, ui: U } = SF;
  const { $, escapeHTML: esc } = U;
  const FLASH_MS = 720;
  const SHADOW = '#04161a';

  const s = {
    sheet: Sheet.SQUARE,
    steps: [], count: 0, lesson: null, backup: null,
    all: [], objects: [], crossings: [],
    tool: 'auto', selection: [], options: [], active: 0,
    hover: null, drag: null, flash: null, pane: 'fold',
    grid: true, snap: true, cursor: null, showCursor: false, jump: -1
  };
  let canvas, camera, input, picker;

  const lessonItem = () => Lib.CONSTRUCTIONS.find(c => c.id === s.lesson) || null;
  const nameOf = i => s.objects[i].name;
  const sameStep = (a, b) => Boolean(a && b) && a.k === b.k && a.i === b.i && a.x === b.x && a.y === b.y && String(a.r) === String(b.r);

  /* ---------- model ---------- */
  function rebuild() {
    s.all = C.build(s.steps, s.sheet);
    s.steps.length = s.all.length - s.sheet.base;
    s.count = U.clamp(s.count, 0, s.steps.length);
    s.objects = s.all.slice(0, s.sheet.base + s.count);
    s.crossings = C.crossings(s.objects, s.sheet);
    s.selection = s.selection.filter(i => i < s.objects.length);
    s.hover = null;
    s.jump = -1;
    updateOptions();
    renderSteps();
    renderLesson();
    picker && picker.refresh();
    SF.app.changed();
  }

  function updateOptions() {
    s.options = [];
    if (s.tool === 'auto') s.options = C.candidates(s.objects, s.selection, s.sheet);
    else if (typeof s.tool === 'number' && s.selection.length === A.LIST[s.tool - 1].slots.length) {
      s.options = C.foldsFor(s.objects, s.tool, s.selection.slice(), s.sheet);
    }
    s.active = Math.max(0, s.options.findIndex(o => !o.existing));
    renderCoach();
    camera && camera.redraw();
  }

  /* Adds a step, or follows the next one if it is already there. Returns the new object's index. */
  function commit(step, { keep = false } = {}) {
    if (!C.resolve(step, s.objects, s.sheet)) {
      U.toast('That is out of reach of the sheet, or no fold fits there.');
      return -1;
    }
    if (!sameStep(s.steps[s.count], step)) {
      if (s.count >= C.MAX_STEPS) {
        U.toast(`A construction can hold ${C.MAX_STEPS} steps. Start a blank sheet to continue.`);
        return -1;
      }
      s.steps.length = s.count;
      s.steps.push(step);
      s.lesson = null;
    }
    s.count++;
    if (!keep) s.selection = [];
    const index = s.sheet.base + s.count - 1;
    if (typeof step.k === 'number' && !U.reducedMotion()) s.flash = { index, start: performance.now() };
    rebuild();
    const said = C.describe(s.all, s.steps, s.count - 1, s.sheet);
    U.announce(`${said.title}: ${said.detail}.`);
    return index;
  }

  function commitOption(i) {
    const o = s.options[i];
    if (!o) return;
    if (o.existing) U.toast(`That crease is already on the sheet: ${o.existing}.`);
    else commit({ k: o.k, r: o.refs.slice(), i: o.i });
  }

  function select(i) {
    const at = s.selection.indexOf(i);
    if (at >= 0) s.selection.splice(at, 1);
    else {
      const type = s.objects[i].t;
      if (typeof s.tool === 'number') {
        const slots = A.LIST[s.tool - 1].slots;
        if (s.selection.length >= slots.length) s.selection = [];
        if (slots[s.selection.length] !== type) {
          U.toast(`Axiom ${A.ROMAN[s.tool - 1]} needs a ${slots[s.selection.length] === 'p' ? 'point' : 'line'} next.`);
          return;
        }
      } else {
        const same = s.selection.filter(j => s.objects[j].t === type);
        if (same.length >= 2) s.selection.splice(s.selection.indexOf(same[0]), 1);
      }
      s.selection.push(i);
    }
    updateOptions();
    const names = s.selection.map(nameOf).join(', ');
    const offered = s.options.map((o, n) => `${n + 1}: axiom ${A.ROMAN[o.k - 1]}`).join('. ');
    U.announce(`${names ? 'Selected ' + names : 'Nothing selected'}. ${offered ? offered + '. Press Enter to fold.' : C.measure(s.objects, s.selection)}`);
  }

  /* ---------- picking ---------- */
  function gridDivisions() {
    return [64, 32, 16, 8, 4].find(n => camera.s / n >= 26) || 4;
  }
  function snapped(w) {
    if (!s.snap) return w.slice();
    const n = gridDivisions();
    return w.map(v => Math.round(v * n) / n);
  }
  const lineDistance = (L, p) => {
    const seg = farLine(L);
    return seg ? G.distance(p, G.nearestOnSegment(p, camera.screen(seg[0]), camera.screen(seg[1]))) : Infinity;
  };

  /* What is under a screen position: a point, a crossing (not yet a point) or a line. */
  function pick(p, type, coarse) {
    const nearest = (list, distanceTo, reach) => {
      let best = null;
      for (const item of list) {
        const d = distanceTo(item);
        if (d < reach) {
          reach = d;
          best = item;
        }
      }
      return best;
    };
    const indices = t => s.objects.map((o, i) => i).filter(i => s.objects[i].t === t);
    if (type !== 'l') {
      const i = nearest(indices('p'), j => G.distance(p, camera.screen([s.objects[j].x, s.objects[j].y])), coarse ? 24 : 15);
      if (i !== null) return { i };
      const q = nearest(s.crossings, c => G.distance(p, camera.screen([c.x, c.y])), coarse ? 20 : 12);
      if (q) return { crossing: q };
    }
    if (type !== 'p') {
      const i = nearest(indices('l'), j => lineDistance(s.objects[j], p), coarse ? 17 : 10);
      if (i !== null) return { i };
    }
    return null;
  }

  const wantedType = () => (typeof s.tool === 'number' ? A.LIST[s.tool - 1].slots[s.selection.length % A.LIST[s.tool - 1].slots.length] : null);

  function optionAt(p, coarse) {
    let best = -1;
    let reach = coarse ? 17 : 11;
    s.options.forEach((o, i) => {
      const d = lineDistance(o.line, p);
      if (d < reach) {
        reach = d;
        best = i;
      }
    });
    return best;
  }

  function takeTarget(target) {
    const i = target.i !== undefined ? target.i : commit({ k: 'i', r: [target.crossing.a, target.crossing.b] }, { keep: true });
    if (i >= 0) select(i);
  }

  const tooFar = () => U.toast('That point is too far away to work with. Pick one nearer the paper.');

  function placePoint(w, andSelect) {
    if (!s.sheet.inReach(w)) {
      tooFar();
      return;
    }
    const p = w.slice();
    const there = s.objects.findIndex(o => o.t === 'p' && Math.hypot(o.x - p[0], o.y - p[1]) < 1e-7);
    if (there >= 0) {
      if (andSelect) select(there);
      return;
    }
    const i = commit({ k: 'p', x: p[0], y: p[1], r: [] }, { keep: andSelect });
    if (i >= 0 && andSelect) select(i);
  }

  function tap(p, coarse) {
    const w = snapped(camera.world(...p));
    const reachable = s.sheet.inReach(w);
    if (s.tool === 'point') {
      placePoint(w, false);
      return;
    }
    const target = pick(p, wantedType(), coarse);
    /* a point or line under the finger wins over a preview crease passing through it */
    const option = optionAt(p, coarse);
    if (option >= 0 && !(target && target.i !== undefined && s.objects[target.i].t === 'p')) {
      commitOption(option);
      return;
    }
    if (target) takeTarget(target);
    else if (reachable && wantedType() !== 'l') placePoint(w, true);
    else {
      s.selection = [];
      updateOptions();
    }
  }

  function hover(p) {
    const option = optionAt(p, false);
    const raw = camera.world(...p);
    let shown = raw;
    s.showCursor = false;
    if (option >= 0) {
      s.hover = null;
      if (s.active !== option) {
        s.active = option;
        renderCoach();
      }
    } else {
      const target = pick(p, s.tool === 'point' ? 'p' : wantedType(), false);
      const w = snapped(raw);
      if (target) s.hover = target;
      else if (wantedType() !== 'l' && s.sheet.inReach(w)) s.hover = { ghost: w };
      else s.hover = null;
      const spot = s.hover && positionOf(s.hover);
      if (spot) shown = spot;
    }
    canvas.style.cursor = option >= 0 || s.hover ? 'pointer' : 'default';
    showCoordinates(shown);
    camera.redraw();
  }

  function positionOf(target) {
    if (target.ghost) return target.ghost;
    if (target.crossing) return [target.crossing.x, target.crossing.y];
    const o = s.objects[target.i];
    return o && o.t === 'p' ? [o.x, o.y] : null;
  }

  function showCoordinates(w) {
    $('#coords').textContent = `x ${G.formatExact(w[0])}   y ${G.formatExact(w[1])}`;
  }

  /* ---------- keyboard ---------- */
  function keyboardTargets() {
    const points = s.objects.map((o, i) => ({ i, o })).filter(x => x.o.t === 'p');
    const lines = s.objects.map((o, i) => ({ i, o })).filter(x => x.o.t === 'l');
    return [...points.map(x => ({ i: x.i })), ...s.crossings.map(crossing => ({ crossing })), ...lines.map(x => ({ i: x.i }))];
  }

  function describeTarget(target) {
    if (!target) return '';
    if (target.ghost) return `Blank paper at ${target.ghost.map(G.formatExact).join(', ')}`;
    if (target.crossing) return `Crossing of ${nameOf(target.crossing.a)} and ${nameOf(target.crossing.b)}`;
    const o = s.objects[target.i];
    return o.t === 'p' ? `Point ${o.name}, at ${G.formatExact(o.x)}, ${G.formatExact(o.y)}` : `Line ${o.name}, ${C.equation(o)}`;
  }

  function moveCursor(dx, dy) {
    const start = s.cursor || s.sheet.centre.slice();
    const first = !s.showCursor;
    const n = gridDivisions();
    s.cursor = first ? start : [start[0] + dx / n, start[1] + dy / n];
    s.cursor = s.cursor.map(v => Math.round(v * 4096) / 4096);
    s.showCursor = true;
    s.jump = -1;
    const found = pick(camera.screen(s.cursor), s.tool === 'point' ? 'p' : wantedType(), false);
    const exact = found && (found.i === undefined || s.objects[found.i].t === 'p') ? G.distance(positionOf(found), s.cursor) < 0.5 / n : Boolean(found);
    s.hover = exact ? found : { ghost: s.cursor.slice() };
    showCoordinates(s.cursor);
    U.announce(describeTarget(s.hover));
    camera.redraw();
  }

  function jumpTarget(direction) {
    const list = keyboardTargets().filter(t => !wantedType() || (t.crossing ? 'p' : s.objects[t.i].t) === wantedType());
    if (!list.length) return;
    s.jump = s.jump < 0 ? (direction > 0 ? 0 : list.length - 1) : (s.jump + direction + list.length) % list.length;
    const target = list[s.jump];
    s.hover = target;
    s.showCursor = true;
    const spot = positionOf(target);
    if (spot) s.cursor = spot.slice();
    else {
      const seg = s.sheet.clip(s.objects[target.i]) || farLine(s.objects[target.i]);
      s.cursor = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2];
    }
    showCoordinates(s.cursor);
    U.announce(describeTarget(target));
    camera.redraw();
  }

  function actAtCursor() {
    if (!s.showCursor || !s.hover) {
      moveCursor(0, 0);
      return;
    }
    const jump = s.jump;
    if (s.tool === 'point') placePoint(s.cursor, false);
    else if (s.hover.ghost) {
      if (wantedType() !== 'l') placePoint(s.hover.ghost, true);
    } else takeTarget(s.hover);
    s.showCursor = true;
    s.jump = jump;
    s.hover = s.jump >= 0 ? keyboardTargets().filter(t => !wantedType() || (t.crossing ? 'p' : s.objects[t.i].t) === wantedType())[s.jump] || null : { ghost: s.cursor.slice() };
    camera.redraw();
  }

  function key(e) {
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (arrows[e.key]) {
      const f = e.shiftKey ? 0.25 : 1;
      moveCursor(arrows[e.key][0] * f, arrows[e.key][1] * f);
    } else if (e.key === '[' || e.key === ']') jumpTarget(e.key === ']' ? 1 : -1);
    else if (e.key === ' ') actAtCursor();
    else if (e.key === 'Enter') {
      if (s.options.length) commitOption(s.active);
      else actAtCursor();
    } else if (/^[1-9]$/.test(e.key) && s.options[e.key - 1]) {
      s.active = e.key - 1;
      renderCoach();
      camera.redraw();
      const o = s.options[s.active];
      U.announce(`Fold ${e.key}: axiom ${A.ROMAN[o.k - 1]}, ${A.LIST[o.k - 1].say(o.refs.map(nameOf))}. Press Enter.`);
    } else if (e.key === 'Escape') {
      s.selection = [];
      s.showCursor = false;
      s.hover = null;
      updateOptions();
    } else if (e.key === '+' || e.key === '=') camera.zoomBy(1.3);
    else if (e.key === '-') camera.zoomBy(1 / 1.3);
    else if (e.key === '0') camera.fit();
    else return false;
    return true;
  }

  /* ---------- painting ---------- */
  const toScreen = poly => poly.map(p => camera.screen(p));

  /* Where a mark is drawn decides its colour: on the cream paper it is pink or blue, but
     those would vanish on the blue bench, so marks off the paper turn yellow or cream. */
  const offPaper = p => !s.sheet.contains(p, 1e-6);
  const markInk = p => U.colour(offPaper(p) ? 'chrome-hot' : 'fold');

  /* The part of the plane in view. Nothing limits how far from the paper you can work. */
  function visibleWindow() {
    const [x0, y1] = camera.world(0, 0);
    const [x1, y0] = camera.world(camera.w, camera.h);
    return { x0, x1, y0, y1 };
  }

  /* A line cut to what is in view plus half a screen all round, so creases run on as far
     as you can look, however far you pan or zoom out. */
  function farLine(L) {
    const v = visibleWindow();
    const px = (v.x1 - v.x0) / 2;
    const py = (v.y1 - v.y0) / 2;
    return G.clipLineToPolygon(L, G.boxPolygon({ x0: v.x0 - px, x1: v.x1 + px, y0: v.y0 - py, y1: v.y1 + py }));
  }

  /* The grid in two passes: faintly on the bench, before the paper goes down, and firmly
     on the paper itself, clipped to its outline. */
  function paintGrid(ctx, onPaper) {
    const n = gridDivisions();
    const v = visibleWindow();
    const b = onPaper ? s.sheet.box : v;
    if (b.x1 <= b.x0 || b.y1 <= b.y0) return;
    if (onPaper) {
      ctx.save();
      U.path(ctx, toScreen(s.sheet.poly));
      ctx.clip();
    }
    const [sx0, sy0] = camera.screen([b.x0, b.y0]);
    const [sx1, sy1] = camera.screen([b.x1, b.y1]);
    for (const major of [false, true]) {
      ctx.beginPath();
      for (let i = Math.ceil(b.x0 * n - 1e-9); i <= Math.floor(b.x1 * n + 1e-9); i++) {
        if ((i % (n / 4) === 0) !== major) continue;
        const x = Math.round(camera.sx(i / n)) + 0.5;
        ctx.moveTo(x, sy0); ctx.lineTo(x, sy1);
      }
      for (let j = Math.ceil(b.y0 * n - 1e-9); j <= Math.floor(b.y1 * n + 1e-9); j++) {
        if ((j % (n / 4) === 0) !== major) continue;
        const y = Math.round(camera.sy(j / n)) + 0.5;
        ctx.moveTo(sx0, y); ctx.lineTo(sx1, y);
      }
      if (onPaper) U.stroke(ctx, U.colour('paper-ink'), 1, [], major ? 0.2 : 0.09);
      else U.stroke(ctx, U.colour('bench-ink'), 1, [], major ? 0.16 : 0.07);
    }
    if (onPaper) ctx.restore();
  }

  /* Where a corner's letter sits: outside the sheet, on the side away from its centre. */
  function cornerLabelAt(o) {
    const centre = s.sheet.centre;
    const d = G.distance([o.x, o.y], centre) || 1;
    const [x, y] = camera.screen([o.x, o.y]);
    return [x + ((o.x - centre[0]) / d) * 17 - 6, y - ((o.y - centre[1]) / d) * 17 + 6];
  }

  function paintTicks(ctx) {
    const b = s.sheet.box;
    let n = Math.min(gridDivisions(), camera.s > 900 ? 32 : 4);
    while (n > 1 && Math.max(b.x1 - b.x0, b.y1 - b.y0) * n > 12) n /= 2;
    ctx.font = U.font(12, 500);
    ctx.fillStyle = U.colour('bench-soft');
    /* a number that would sit on a corner's letter is left out */
    const letters = s.sheet.corners.map(cornerLabelAt);
    const free = (x, y) => letters.every(c => Math.abs(c[0] - x) > 24 || Math.abs(c[1] - y) > 18);
    ctx.textAlign = 'center';
    for (let i = Math.ceil(b.x0 * n - 1e-9); i <= Math.floor(b.x1 * n + 1e-9); i++) {
      const x = camera.sx(i / n);
      const y = camera.sy(b.y0) + 18;
      if (free(x, y)) ctx.fillText(G.fraction(i / n) || String(i / n), x, y);
    }
    ctx.textAlign = 'right';
    for (let j = Math.ceil(b.y0 * n - 1e-9); j <= Math.floor(b.y1 * n + 1e-9); j++) {
      const x = camera.sx(b.x0) - 9;
      const y = camera.sy(j / n) + 4;
      if (free(x - 6, y)) ctx.fillText(G.fraction(j / n) || String(j / n), x, y);
    }
    ctx.textAlign = 'left';
  }

  function segmentPath(ctx, seg) {
    U.path(ctx, toScreen(seg), false);
  }

  /* The stretches of a line that lie beyond the paper, as far as can be seen. */
  function beyondPieces(L, seg) {
    const far = farLine(L);
    if (!far) return [];
    if (!seg) return [far];
    const foot = [L.a * L.c, L.b * L.c];
    const along = p => -L.b * p[0] + L.a * p[1];
    const at = t => [foot[0] - L.b * t, foot[1] + L.a * t];
    const [f0, f1] = [along(far[0]), along(far[1])].sort((m, n) => m - n);
    const [s0, s1] = [along(seg[0]), along(seg[1])].sort((m, n) => m - n);
    const out = [];
    if (s0 - f0 > 1e-6) out.push([at(f0), at(Math.min(s0, f1))]);
    if (f1 - s1 > 1e-6) out.push([at(Math.max(s1, f0)), at(f1)]);
    return out;
  }

  function paintBeyond(ctx, L, ink, alpha, width = 1.3) {
    for (const piece of beyondPieces(L, s.sheet.clip(L))) {
      segmentPath(ctx, piece);
      U.stroke(ctx, ink, width, [2, 5], alpha);
    }
  }

  function paintCreases(ctx) {
    ctx.lineCap = 'round';
    s.objects.forEach((o, i) => {
      if (o.t !== 'l') return;
      const seg = s.sheet.clip(o);
      if (!seg) return;
      const chosen = s.selection.includes(i);
      const hovered = s.hover && s.hover.i === i;
      /* creases run on beyond the paper; the edges do so only when you are using one */
      if (!o.fixed || chosen || hovered) paintBeyond(ctx, o, U.colour('bench-ink'), 0.62);
      if (chosen) {
        segmentPath(ctx, seg);
        U.stroke(ctx, U.colour('fold'), 10, [], 0.3);
      }
      segmentPath(ctx, seg);
      U.stroke(ctx, U.colour(o.fixed ? 'paper-ink' : 'crease'), o.fixed ? 1.6 : 1.7);
      if (o.fixed && !chosen) return;
      const f = 0.15 + 0.12 * ((o.step || 0) % 6);
      const x = camera.sx(seg[0][0] + (seg[1][0] - seg[0][0]) * f);
      const y = camera.sy(seg[0][1] + (seg[1][1] - seg[0][1]) * f);
      /* the edge names sit on the paper, so they lean the way the paper lies */
      const inward = o.fixed ? Math.sign(G.signedDistance(o, s.sheet.centre)) || 1 : 1;
      ctx.font = U.font(18, 700, U.SERIF);
      U.label(ctx, o.name, x + 11 * inward * o.a - 6, y - 11 * inward * o.b + 5, U.colour(o.fixed ? 'paper-ink' : 'crease'), U.colour('paper'));
    });
  }

  function paintPreview(ctx) {
    s.options.forEach((o, i) => {
      const seg = s.sheet.clip(o.line);
      if (!seg) return;
      const on = i === s.active;
      paintBeyond(ctx, o.line, U.colour('chrome-hot'), on ? 0.9 : 0.5, on ? 1.8 : 1.2);
      segmentPath(ctx, seg);
      U.stroke(ctx, U.colour('paper'), on ? 5 : 3, [], 0.8);
      segmentPath(ctx, seg);
      U.stroke(ctx, U.colour('fold'), on ? 2.6 : 1.4, U.DASH.valley, on ? 1 : 0.6);
    });
    const o = s.options[s.active];
    if (o) {
      const axiom = A.LIST[o.k - 1];
      const moving = axiom.moves.map(j => s.objects[o.refs[j]]).map(p => [p.x, p.y]);
      if (axiom.moves.length) {
        const flap = G.clipPolygon(s.sheet.poly, o.line, C.movingSide(o.line, moving[0], s.sheet));
        U.path(ctx, toScreen(flap));
        U.fill(ctx, U.colour('fold'), 0.09);
        const landing = flap.map(p => G.reflect(o.line, p));
        U.path(ctx, toScreen(landing));
        if (o.beyond) U.fill(ctx, U.colour('chrome-hot'), 0.14);
        U.stroke(ctx, o.beyond ? U.colour('chrome-hot') : U.colour('fold'), 1.2, [3, 4], 0.9);
      }
      for (const p of moving) {
        const q = G.reflect(o.line, p);
        if (G.distance(p, q) < 1e-6) continue;
        U.ring(ctx, camera.screen(q), 8, U.colour('paper'), 4);
        U.ring(ctx, camera.screen(q), 8, markInk(q));
        U.foldArrow(ctx, camera.screen(p), camera.screen(q), U.colour('fold'), U.colour('paper'), { returns: true });
      }
    }
    if (s.options.length > 1) {
      s.options.forEach((q, i) => {
        const seg = s.sheet.clip(q.line);
        if (!seg) return;
        const f = 0.5 + 0.13 * ((i % 3) - 1);
        const c = camera.screen([seg[0][0] + (seg[1][0] - seg[0][0]) * f, seg[0][1] + (seg[1][1] - seg[0][1]) * f]);
        U.circle(ctx, c, 11);
        U.fill(ctx, U.colour(i === s.active ? 'fold' : 'paper'));
        U.stroke(ctx, U.colour('fold'), 1.4);
        ctx.font = U.font(13, 600);
        ctx.textAlign = 'center';
        ctx.fillStyle = U.colour(i === s.active ? 'paper' : 'fold');
        ctx.fillText(String(i + 1), c[0], c[1] + 4.5);
        ctx.textAlign = 'left';
      });
    }
  }

  function paintPoints(ctx) {
    s.objects.forEach((o, i) => {
      if (o.t !== 'p') return;
      const p = camera.screen([o.x, o.y]);
      const off = !o.fixed && offPaper([o.x, o.y]);
      if (s.selection.includes(i)) {
        U.circle(ctx, p, 12);
        U.fill(ctx, off ? U.colour('chrome-hot') : U.colour('fold'), 0.28);
        U.ring(ctx, p, 12, off ? U.colour('chrome-hot') : U.colour('fold'), 1.4);
      }
      U.circle(ctx, p, o.fixed ? 4 : 5);
      U.fill(ctx, U.colour(o.fixed ? 'paper-ink' : off ? 'chrome-hot' : 'fold'));
      U.stroke(ctx, U.colour(off ? 'bench' : 'paper'), 1.6);
      ctx.font = U.font(18, 700, U.SERIF);
      const halo = o.fixed || off ? U.colour('bench') : U.colour('paper');
      const ink = o.fixed || off ? U.colour('bench-ink') : U.colour('paper-ink');
      if (o.fixed) {
        /* corners are named outside the sheet, on the side away from its centre */
        const at = cornerLabelAt(o);
        U.label(ctx, o.name, at[0], at[1], ink, halo);
      } else U.label(ctx, o.name, p[0] + 8, p[1] - 8, ink, halo);
    });
  }

  /* The new crease being made for real: fold over, press, open out. */
  function paintFlash(ctx, now) {
    const f = s.flash;
    const L = s.objects[f.index];
    const u = (now - f.start) / FLASH_MS;
    if (!L || L.t !== 'l' || u >= 1) {
      s.flash = null;
      return;
    }
    const step = s.steps[L.step];
    const axiom = A.LIST[step.k - 1];
    const mover = axiom.moves.length ? s.objects[step.r[axiom.moves[0]]] : null;
    const side = C.movingSide(L, mover ? [mover.x, mover.y] : null, s.sheet);
    const flap = G.clipPolygon(s.sheet.poly, L, side);
    if (flap.length < 3) return;
    const [cx, cy] = s.sheet.centre;
    const angle = Math.PI * Math.sin(Math.PI * U.smooth(Math.max(0, u)));
    const lifted = flap.map(p => {
      const d = G.signedDistance(L, p);
      const q = [p[0] - d * (1 - Math.cos(angle)) * L.a, p[1] - d * (1 - Math.cos(angle)) * L.b];
      const grow = 1 + 0.16 * Math.abs(d) * Math.sin(angle);
      return [cx + (q[0] - cx) * grow, cy + (q[1] - cy) * grow];
    });
    U.path(ctx, toScreen(flap));
    U.fill(ctx, U.colour('bench'));
    U.path(ctx, toScreen(lifted).map(p => [p[0] + 4, p[1] + 7]));
    U.fill(ctx, SHADOW, 0.25 * Math.sin(angle) + 0.08);
    U.path(ctx, toScreen(lifted));
    U.fill(ctx, U.colour(angle < Math.PI / 2 ? 'paper' : 'kami'));
    U.fill(ctx, SHADOW, 0.2 * Math.sin(angle));
    U.stroke(ctx, U.colour('paper-ink'), 1, [], 0.6);
    segmentPath(ctx, s.sheet.clip(L));
    U.stroke(ctx, U.colour('fold'), 2.4);
  }

  /* While a classic is open, show what the next step is about to do. */
  function paintNextStep(ctx) {
    if (!s.lesson || s.flash || s.selection.length || s.drag || s.count >= s.steps.length) return;
    const step = s.steps[s.count];
    const made = C.resolve(step, s.objects, s.sheet);
    if (!made) return;
    if (made.t === 'p') {
      U.ring(ctx, camera.screen([made.x, made.y]), 10, U.colour('paper'), 5);
      U.ring(ctx, camera.screen([made.x, made.y]), 10, U.colour('fold'), 2.2);
      return;
    }
    const seg = s.sheet.clip(made);
    segmentPath(ctx, seg);
    U.stroke(ctx, U.colour('paper'), 5, [], 0.85);
    segmentPath(ctx, seg);
    U.stroke(ctx, U.colour('fold'), 2.2, U.DASH.valley);
    for (const j of A.LIST[step.k - 1].moves) {
      const p = [s.objects[step.r[j]].x, s.objects[step.r[j]].y];
      const q = G.reflect(made, p);
      if (G.distance(p, q) > 1e-6) U.foldArrow(ctx, camera.screen(p), camera.screen(q), U.colour('fold'), U.colour('paper'), { returns: true });
    }
    for (const j of step.r) {
      const o = s.objects[j];
      if (o.t === 'p') U.ring(ctx, camera.screen([o.x, o.y]), 9, U.colour('fold'), 1.6);
      else {
        segmentPath(ctx, s.sheet.clip(o) || farLine(o));
        U.stroke(ctx, U.colour('fold'), 8, [], 0.18);
      }
    }
  }

  function paintOverlay(ctx) {
    if (!s.count && !s.selection.length && s.tool === 'auto' && !s.lesson) {
      const from = s.sheet.corners[0];
      const to = s.sheet.corners[s.sheet.across];
      for (const c of [from, to]) U.ring(ctx, camera.screen([c.x, c.y]), 13, U.colour('fold'), 2);
      U.foldArrow(ctx, camera.screen([from.x, from.y]), camera.screen([to.x, to.y]), U.colour('fold'), U.colour('paper'), { returns: true });
    }
    if (s.hover) {
      const spot = positionOf(s.hover);
      if (spot) {
        const off = offPaper(spot);
        if (s.hover.ghost) U.ring(ctx, camera.screen(spot), 6, U.colour(off ? 'bench-ink' : 'crease'));
        else U.ring(ctx, camera.screen(spot), 11, markInk(spot));
      } else if (s.objects[s.hover.i]) {
        const L = s.objects[s.hover.i];
        const seg = s.sheet.clip(L) || farLine(L);
        segmentPath(ctx, seg);
        U.stroke(ctx, U.colour('fold'), 9, [], 0.25);
      }
    }
    if (s.drag && s.drag.source !== null && s.drag.at) {
      const o = s.objects[s.drag.source];
      if (o.t === 'p' && !s.options.length) {
        U.path(ctx, [camera.screen([o.x, o.y]), s.drag.at], false);
        U.stroke(ctx, U.colour('chrome-hot'), 1.8, [3, 5]);
        U.ring(ctx, s.drag.at, 8, U.colour('chrome-hot'));
      }
    }
    if (s.showCursor && s.cursor && document.activeElement === canvas) {
      const [x, y] = camera.screen(s.cursor);
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(x + dx * 8, y + dy * 8);
        ctx.lineTo(x + dx * 19, y + dy * 19);
      }
      U.stroke(ctx, U.colour('bench'), 5);
      U.stroke(ctx, U.colour('chrome-hot'), 2);
    }
  }

  function frame(now) {
    if (!camera.w) return false;
    const ctx = camera.ctx;
    ctx.clearRect(0, 0, camera.w, camera.h);
    ctx.textAlign = 'left';
    if (s.grid) {
      paintGrid(ctx, false);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(4, 22, 26, .55)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    U.path(ctx, toScreen(s.sheet.poly));
    U.fill(ctx, U.colour('paper'));
    ctx.restore();
    if (s.grid) {
      paintGrid(ctx, true);
      paintTicks(ctx);
    }
    paintCreases(ctx);
    if (s.flash) paintFlash(ctx, now);
    paintPreview(ctx);
    paintNextStep(ctx);
    paintPoints(ctx);
    paintOverlay(ctx);
    return Boolean(s.flash);
  }

  /* ---------- panel ---------- */
  function renderTools() {
    const button = (value, text, title, word) =>
      `<button type="button" class="${word ? 'word' : ''}" data-key="tool-${value}" data-tool="${value}" aria-pressed="${String(s.tool) === String(value)}" aria-label="${title}" title="${title}">${text}</button>`;
    U.setHTML($('#toolstrip'),
      button('auto', 'Auto', 'Auto: select things and the axiom is found for you', true) +
      button('point', 'Point', 'Place a point', true) +
      A.LIST.map((a, i) => button(i + 1, A.ROMAN[i], `Axiom ${A.ROMAN[i]}: ${a.name}`)).join(''));
  }

  function renderCoach() {
    renderTools();
    let html = '';
    if (s.tool === 'point') {
      html = `<p class="say">Tap to place a point anywhere: on the paper, beside it or far away. Or type exact coordinates.</p>
        <form class="row" id="point-form" novalidate>
          <label class="field">x <input name="x" data-key="px" placeholder="1/3" autocomplete="off"></label>
          <label class="field">y <input name="y" data-key="py" placeholder="2/5" autocomplete="off"></label>
          <button class="button primary" data-key="place">Place point</button>
        </form>`;
    } else {
      const axiom = typeof s.tool === 'number' ? A.LIST[s.tool - 1] : null;
      const measured = s.selection.length ? `<p class="say measure">${esc(C.measure(s.objects, s.selection))}</p>` : '';
      if (axiom && s.selection.length < axiom.slots.length) {
        const slot = axiom.slots[s.selection.length];
        const nth = [...axiom.slots.slice(0, s.selection.length + 1)].filter(c => c === slot).length;
        const many = [...axiom.slots].filter(c => c === slot).length > 1;
        html = `<p class="say"><strong>Axiom ${A.ROMAN[s.tool - 1]}.</strong> ${axiom.text}</p>
          <p class="say ask">Now choose ${slot === 'p' ? 'point p' : 'line ℓ'}${many ? C.sub(nth) : ''}.</p>${measured}`;
      } else if (s.options.length) {
        const rows = s.options.map((o, i) => {
          const place = o.of > 1 ? `${o.i + 1} of ${o.of}` : '';
          const which = o.existing ? `already ${o.existing}` : o.beyond ? `${place ? place + ', ' : ''}over the edge` : place;
          return `<li><button type="button" class="option" data-key="option-${i}" data-option="${i}" data-active="${i === s.active}">
            <kbd>${i + 1}</kbd><span class="numeral">${A.ROMAN[o.k - 1]}</span><span>${esc(A.LIST[o.k - 1].say(o.refs.map(nameOf)))}</span><span class="which">${which}</span></button></li>`;
        }).join('');
        const shown = A.LIST[s.options[s.active].k - 1];
        const over = s.options[s.active].beyond ? '<p class="say soft" style="margin-top:6px">This one throws the folded part beyond the paper: it hangs over the edge, and lands on the yellow ring.</p>' : '';
        html = `${measured}<p class="say soft">Choose a fold, or tap a dashed crease.</p><ul class="options">${rows}</ul><p class="say" style="margin-top:10px">${shown.text}</p>${over}<p class="maths">${shown.maths}</p>`;
      } else if (s.selection.length) {
        const kinds = s.selection.map(i => s.objects[i].t).sort().join('');
        const advice = kinds === 'p' ? 'Tap a second point to crease through both or fold one onto the other, or a line for a perpendicular.'
          : kinds === 'l' ? 'Tap a second line to fold one onto the other, or a point for a perpendicular.'
          : 'No fold of this kind crosses the sheet. Swap a point or choose another line.';
        html = `${measured}<p class="say soft">${advice}</p>`;
      } else {
        html = '<p class="say">Drag one corner onto another to fold it there. Or tap points, lines and blank paper to choose what an axiom should work on.</p>';
        if (!s.count) html += `<div class="row"><button type="button" class="button primary" data-key="first" data-do="first">Fold A onto ${s.sheet.corners[s.sheet.across].name}</button>${s.sheet.isSquare ? '<button type="button" class="button" data-key="classics" data-do="classics">Try a classic</button>' : '<button type="button" class="button" data-key="paper" data-do="paper">Change the paper</button>'}</div>`;
      }
    }
    if (s.selection.length) html += '<div class="row"><button type="button" class="button quiet" data-key="clear" data-do="clear">Clear selection</button></div>';
    U.setHTML($('#coach'), html);
  }

  function renderSteps() {
    $('#step-count').textContent = s.count;
    const row = (n, index, title, detail) =>
      `<li><button type="button" class="list-item${n > s.count ? ' ahead' : ''}" data-key="step-${n}" data-count="${n}"${n === s.count ? ' aria-current="step"' : ''}><span class="index">${index}</span><span><strong>${title}</strong>${detail ? `<small>${detail}</small>` : ''}</span></button></li>`;
    const items = s.steps.map((step, i) => {
      const d = C.describe(s.all, s.steps, i, s.sheet);
      return row(i + 1, i + 1, esc(d.title), esc(d.axiom ? `Axiom ${d.axiom}: ${d.detail}` : d.detail));
    });
    const restore = s.backup && !s.lesson ? '<li><button type="button" class="list-item" data-key="restore" data-do="restore"><span class="index">↺</span><span><strong>Restore my earlier sheet</strong><small>The one you had before opening a classic or changing the paper</small></span></button></li>' : '';
    U.setHTML($('#step-list'), restore + row(0, 0, 'Blank sheet', esc(s.sheet.name)) + items.join(''));
  }

  function renderLesson() {
    const item = lessonItem();
    const box = $('#lesson');
    box.hidden = !item;
    if (!item) return;
    const total = item.steps.length;
    const done = s.count >= total;
    const note = done
      ? `<p class="note result">${esc(item.result(s.all.slice(0, s.sheet.base + total)))}</p>`
      : `${s.count ? '' : `<p class="note">${item.blurb}</p>`}<p class="note"><strong>${item.steps[s.count].note}</strong></p>`;
    U.setHTML(box, `<div class="lesson"><h3>${item.name}</h3>
      <p class="progress">${done ? `All ${total} steps made` : `Step ${s.count + 1} of ${total}`}</p>
      ${note}
      <div class="row">
        ${done ? '<button type="button" class="button primary" data-key="l3d" data-lesson="solid">See it in 3D</button>'
               : '<button type="button" class="button primary" data-key="lnext" data-lesson="next">Make this step</button>'}
        <button type="button" class="button" data-key="lback" data-lesson="back"${s.count ? '' : ' disabled'}>Back</button>
        <button type="button" class="button quiet" data-key="lleave" data-lesson="leave">Close classic</button>
      </div></div>`);
  }

  function renderClassics() {
    U.setHTML($('#pane-classics'), `<ul class="list bleed">${Lib.CONSTRUCTIONS.map(c =>
      `<li><button type="button" class="list-item model" data-key="classic-${c.id}" data-classic="${c.id}"><span><strong>${c.name}</strong><small>${c.blurb} ${c.steps.length} steps.</small></span></button></li>`).join('')}</ul>`);
  }

  function showPane(name) {
    s.pane = name;
    for (const b of U.$$('#construct-panes button')) b.setAttribute('aria-pressed', b.dataset.pane === name);
    for (const p of ['fold', 'steps', 'classics', 'paper']) $('#pane-' + p).hidden = p !== name;
  }

  function jumpTo(count) {
    s.count = count;
    s.selection = [];
    s.flash = null;
    rebuild();
  }

  function forward() {
    if (s.count >= s.steps.length) return;
    s.count++;
    s.selection = [];
    const step = s.steps[s.count - 1];
    s.flash = typeof step.k === 'number' && !U.reducedMotion() ? { index: s.sheet.base + s.count - 1, start: performance.now() } : null;
    rebuild();
    const item = lessonItem();
    if (item && s.count < item.steps.length) U.announce(`Next: ${item.steps[s.count].note}`);
  }

  function loadClassic(id) {
    const item = Lib.CONSTRUCTIONS.find(c => c.id === id);
    if (!item) return;
    if (!s.lesson && (s.steps.length || !s.sheet.isSquare)) s.backup = { steps: s.steps.slice(), count: s.count, sheet: s.sheet.spec };
    s.lesson = id;
    /* the classics are written for the unit square */
    s.sheet = Sheet.SQUARE;
    s.steps = Lib.stepsOf(item);
    s.count = 0;
    s.selection = [];
    s.tool = 'auto';
    s.flash = null;
    showPane('fold');
    $('#pane-fold').scrollTop = 0;
    rebuild();
    camera.fit();
  }

  function restoreBackup() {
    const b = s.backup || { steps: [], count: 0, sheet: Sheet.SQUARE.spec };
    s.sheet = Sheet.make(b.sheet);
    s.steps = b.steps;
    s.count = b.count;
    s.backup = null;
    s.lesson = null;
    s.selection = [];
    showPane('fold');
    rebuild();
  }

  /* Another paper starts a blank construction. What was there is kept, to restore from Steps. */
  function chooseSheet(spec) {
    const sheet = Sheet.make(spec);
    if (sheet === s.sheet) return;
    if (s.steps.length && !s.lesson) s.backup = { steps: s.steps.slice(), count: s.count, sheet: s.sheet.spec };
    s.sheet = sheet;
    s.steps = [];
    s.count = 0;
    s.lesson = null;
    s.selection = [];
    s.flash = null;
    s.cursor = null;
    s.showCursor = false;
    s.tool = 'auto';
    rebuild();
    camera.fit();
    U.toast(`${sheet.name}. A blank sheet${s.backup ? ', and your earlier one is under Steps' : ''}.`);
    U.announce(`New paper: ${sheet.name}, corners ${sheet.corners.map(c => c.name).join(', ')}.`);
  }

  function useTool(tool) {
    s.tool = tool;
    s.selection = [];
    showPane('fold');
    updateOptions();
  }

  function drawingSVG() {
    const sheet = s.sheet;
    const outside = s.objects.filter(o => o.t === 'p' && !sheet.contains([o.x, o.y]));
    const box = G.bounds([...sheet.poly, ...outside.map(o => [o.x, o.y])]);
    const u = Math.max(sheet.width, sheet.height);
    const m = 0.08 * u;
    const view = { x0: box.x0 - m, y0: box.y0 - m, x1: box.x1 + m, y1: box.y1 + m };
    const top = box.y0 + box.y1;
    const y = v => +(top - v).toFixed(6);
    const f = v => +v.toFixed(6);
    const ink = '#14313a';
    const blue = '#2b5fb4';
    const outline = sheet.poly.map(p => `${f(p[0])},${y(p[1])}`).join(' ');
    const parts = [`<polygon points="${outline}" fill="#fff" stroke="${ink}" stroke-width="${0.004 * u}" stroke-linejoin="round"/>`];
    for (const o of s.objects) {
      if (o.t !== 'l' || o.fixed) continue;
      const far = G.clipLineToPolygon(o, G.boxPolygon(view));
      if (far) parts.push(`<line x1="${f(far[0][0])}" y1="${y(far[0][1])}" x2="${f(far[1][0])}" y2="${y(far[1][1])}" stroke="${blue}" stroke-width="${0.0018 * u}" stroke-dasharray="${0.006 * u} ${0.014 * u}" opacity=".55"/>`);
      const seg = sheet.clip(o);
      if (!seg) continue;
      const [p, q] = seg;
      parts.push(`<line x1="${f(p[0])}" y1="${y(p[1])}" x2="${f(q[0])}" y2="${y(q[1])}" stroke="${blue}" stroke-width="${0.003 * u}"/>`);
      parts.push(`<text x="${f(p[0] + (q[0] - p[0]) * 0.2 + 0.008 * u)}" y="${y(p[1] + (q[1] - p[1]) * 0.2) - 0.008 * u}" font-size="${0.028 * u}" fill="${blue}">${o.name}</text>`);
    }
    for (const o of s.objects) {
      if (o.t !== 'p') continue;
      const off = !o.fixed && !sheet.contains([o.x, o.y]);
      parts.push(`<circle cx="${f(o.x)}" cy="${y(o.y)}" r="${0.007 * u}" fill="${off ? '#fff' : ink}" stroke="${ink}" stroke-width="${0.002 * u}"/><text x="${f(o.x + 0.012 * u)}" y="${y(o.y) - 0.012 * u}" font-size="${0.034 * u}" fill="${ink}">${o.name}</text>`);
    }
    return U.svgDocument(`${f(view.x0)} ${f(view.y0)} ${f(view.x1 - view.x0)} ${f(view.y1 - view.y0)}`, parts.join('\n'));
  }

  function bind() {
    $('#construct-panes').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) showPane(b.dataset.pane);
    });
    $('#toolstrip').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) useTool(Number(b.dataset.tool) || b.dataset.tool);
    });
    const coach = $('#coach');
    coach.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.option !== undefined) commitOption(Number(b.dataset.option));
      else if (b.dataset.do === 'first') commit({ k: 2, r: [0, s.sheet.across], i: 0 });
      else if (b.dataset.do === 'paper') showPane('paper');
      else if (b.dataset.do === 'classics') showPane('classics');
      else if (b.dataset.do === 'clear') {
        s.selection = [];
        updateOptions();
      }
    });
    const highlight = e => {
      const b = e.target.closest('.option');
      if (!b || Number(b.dataset.option) === s.active) return;
      s.active = Number(b.dataset.option);
      renderCoach();
      camera.redraw();
    };
    coach.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') highlight(e); });
    coach.addEventListener('focusin', highlight);
    coach.addEventListener('submit', e => {
      e.preventDefault();
      const x = Sheet.parseNumber(e.target.elements.x.value);
      const y = Sheet.parseNumber(e.target.elements.y.value);
      if (!Number.isFinite(x) || !Number.isFinite(y)) U.toast('Type two numbers or fractions, such as 1/3.');
      else placePoint([x, y], false);
    });
    $('#step-list').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.do === 'restore') restoreBackup();
      else jumpTo(Number(b.dataset.count));
    });
    $('#lesson').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.lesson === 'next') forward();
      else if (b.dataset.lesson === 'back') jumpTo(s.count - 1);
      else if (b.dataset.lesson === 'leave') restoreBackup();
      else SF.app.watch('construction');
      camera.redraw();
    });
    $('#pane-classics').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) loadClassic(b.dataset.classic);
    });
    $('#clear-steps').addEventListener('click', () => {
      if (!s.steps.length) return;
      s.backup = { steps: s.steps.slice(), count: s.count, sheet: s.sheet.spec };
      s.steps = [];
      s.count = 0;
      s.lesson = null;
      s.selection = [];
      rebuild();
      U.toast('Blank sheet. The earlier one can be restored from Steps.');
    });
    $('#export-drawing').addEventListener('click', () => U.download('fold-it-drawing.svg', drawingSVG(), 'image/svg+xml'));
    for (const [id, field] of [['#grid-toggle', 'grid'], ['#snap-toggle', 'snap']]) {
      $(id).addEventListener('click', () => {
        s[field] = !s[field];
        $(id).setAttribute('aria-pressed', s[field]);
        SF.app.changed();
        camera.redraw();
      });
    }
    canvas.addEventListener('blur', () => { s.showCursor = false; camera.redraw(); });

    input = U.gestures(canvas, camera, {
      down(p, press) {
        s.showCursor = false;
        if (s.tool !== 'auto') return 'pan';
        const target = pick(p, null, press.coarse);
        if (!target || target.i === undefined) return 'pan';
        return { source: target.i, target: -1, before: s.selection.slice() };
      },
      drag(p, press) {
        const d = press.data;
        const type = s.objects[d.source].t;
        const found = pick(p, type, press.coarse);
        const target = found && found.i !== undefined && found.i !== d.source ? found.i : -1;
        const changed = !s.drag || target !== d.target;
        d.target = target;
        s.drag = { source: d.source, at: p, before: d.before };
        if (changed) {
          s.selection = target >= 0 ? [d.source, target] : [d.source];
          s.options = target >= 0 ? C.candidates(s.objects, s.selection).filter(o => (type === 'p' ? o.k === 2 : o.k === 3)) : [];
          s.active = 0;
          renderCoach();
        }
        s.hover = null;
        showCoordinates(camera.world(...p));
        camera.redraw();
      },
      drop(p, press) {
        const d = press.data;
        s.drag = null;
        if (d.target >= 0 && s.options.length === 1) commitOption(0);
        else if (d.target >= 0 && s.options.length) camera.redraw();
        else {
          if (d.target >= 0) U.toast('No fold fits there.');
          s.selection = [];
          updateOptions();
        }
      },
      tap(p, press) { tap(p, press.coarse); },
      cancel() {
        if (s.drag) {
          s.selection = s.drag.before;
          s.drag = null;
          updateOptions();
        }
      },
      hover,
      leave() {
        s.hover = null;
        $('#coords').textContent = '';
        camera.redraw();
      }
    });
  }

  SF.viewConstruct = {
    init() {
      canvas = $('#sheet');
      camera = new U.Camera(canvas, () => {
        /* a margin of bench all round, to place points and watch folds land beyond the paper */
        const b = s.sheet.box;
        const m = Math.max(s.sheet.width, s.sheet.height) * (camera.w && camera.w < 520 ? 0.08 : 0.22);
        return { box: { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }, inset: { top: 76, right: 28, bottom: 34, left: 40 } };
      }, () => SF.app.redraw());
      picker = SF.sheetPicker.mount($('#paper-picker'), { get: () => s.sheet.spec, choose: chooseSheet });
      renderClassics();
      bind();
    },
    load(data) {
      const d = data && typeof data === 'object' ? data : {};
      s.sheet = Sheet.make(d.sheet);
      const clean = C.sanitize(d, s.sheet);
      s.steps = clean.steps;
      s.count = clean.count;
      s.selection = [];
      s.tool = 'auto';
      s.flash = null;
      s.drag = null;
      s.grid = d.grid !== false;
      s.snap = d.snap !== false;
      const item = Lib.CONSTRUCTIONS.find(c => c.id === d.lesson);
      const expected = item && Lib.stepsOf(item);
      s.lesson = s.sheet.isSquare && expected && expected.length === s.steps.length && expected.every((step, i) => sameStep(step, s.steps[i])) ? item.id : null;
      const backupSheet = d.backup && typeof d.backup === 'object' ? Sheet.make(d.backup.sheet) : Sheet.SQUARE;
      const backup = d.backup ? C.sanitize(d.backup, backupSheet) : null;
      s.backup = backup && (backup.steps.length || !backupSheet.isSquare) ? { steps: backup.steps, count: backup.count, sheet: backupSheet.spec } : null;
      s.cursor = null;
      camera.manual = false;
      $('#grid-toggle').setAttribute('aria-pressed', s.grid);
      $('#snap-toggle').setAttribute('aria-pressed', s.snap);
      showPane('fold');
      rebuild();
      return { dropped: clean.dropped };
    },
    snapshot: () => ({ sheet: s.sheet.spec, steps: s.steps, count: s.count, lesson: s.lesson, backup: s.backup, grid: s.grid, snap: s.snap }),
    sheet: () => s.sheet,
    chooseSheet,
    objects: () => s.all,
    show() { camera.resize(); },
    resize() { camera.resize(); },
    frame,
    key,
    canUndo: () => s.count > 0,
    canRedo: () => s.count < s.steps.length,
    undo() { if (s.count > 0) jumpTo(s.count - 1); },
    redo() { forward(); },
    zoom(step) { if (step === 'fit') camera.fit(); else camera.zoomBy(step === 'in' ? 1.3 : 1 / 1.3); },
    useTool,
    loadClassic,
    /* for browser tests */
    debug: () => ({ state: s, camera })
  };
})(globalThis.SF || (globalThis.SF = {}));
