/* view-fold.js: fold the paper flat, layer by layer. */
(function (SF) {
  'use strict';

  const { geometry: G, paper: P, library: Lib, ui: U } = SF;
  const { $, escapeHTML: esc } = U;

  const COLOURS = [['sakura', 'Blush'], ['shu', 'Persimmon'], ['yamabuki', 'Marigold'], ['matcha', 'Jade'], ['sora', 'Sky']];
  const DURATION = { f: 460, u: 620, o: 480, r: 300, n: 360 };
  const SHADOW = '#04161a';

  const s = {
    ops: [], states: [P.fresh()], index: 0, mode: 'v', who: 'all', kami: 'sakura',
    model: null, backup: null,
    drag: null, held: null, anims: [], hover: null,
    cursor: [0.5, 0.5], showCursor: false, jump: -1, hinted: false,
    sweep: 0, sweepAt: 0 /* how far the dragged flap has swung, 0 to π */
  };
  let canvas, camera, picker;

  const current = () => s.states[s.index];
  const modelItem = () => Lib.MODELS.find(m => m.id === s.model) || null;
  const nextModelOp = () => (s.model && s.index < s.ops.length ? s.ops[s.index] : null);
  const sameOp = (a, b) => Boolean(a && b) && JSON.stringify(P.cleanOp(a)) === JSON.stringify(P.cleanOp(b));
  const foldCount = () => {
    let n = 0;
    for (let i = 0; i < s.index; i++) {
      if (s.ops[i].t === 'f') n++;
      if (s.ops[i].t === 'n') n = 0;
    }
    return n;
  };

  function home() {
    const e = P.extent(current());
    const cx = (e.x0 + e.x1) / 2;
    const cy = (e.y0 + e.y1) / 2;
    /* leave room round the paper to drag into (less on a narrow screen, where size matters
       more), and never magnify a small model absurdly */
    const margin = camera.w && camera.w < 520 ? 0.1 : 0.34;
    const w = Math.max(e.x1 - e.x0, 0.64) + margin;
    const h = Math.max(e.y1 - e.y0, 0.64) + margin;
    return { box: { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 }, inset: { top: 62, right: 8, bottom: 8, left: 8 } };
  }

  /* ---------- history ---------- */
  const transition = (before, after, op) => ({ before, after, op, plan: op.t === 'f' ? P.planFold(before, op.g, op.c, op.m, op.w) : null });

  /* Animations queue up. One already in flight is hurried along rather than cut off. */
  function enqueue(change, { reverse = false, slow = false } = {}) {
    if (U.reducedMotion()) return;
    const now = performance.now();
    let free = now;
    for (const a of s.anims) {
      const done = (now - a.start) / a.duration;
      if (done > 0 && done < 1) {
        if (a.duration * (1 - done) > 110) {
          a.duration = 110 / (1 - done);
          a.start = now - done * a.duration;
        }
      } else if (done <= 0) {
        a.start = free;
        a.duration = Math.min(a.duration, 110);
      }
      free = Math.max(free, a.start + a.duration);
    }
    s.anims.push({ ...change, reverse, start: free, duration: DURATION[change.op.t] * (slow ? 1.6 : 1) });
  }

  function settled(delay) {
    s.held = null;
    s.drag = null;
    s.hover = null;
    s.jump = -1;
    matchModelControls();
    render();
    SF.app.changed();
    if (!camera.manual) camera.fit(delay);
    camera.redraw();
  }

  /* Makes an operation, or follows the next one if it is already in the history. */
  function commit(op, { animate = true, slow = false } = {}) {
    const before = current();
    const guide = nextModelOp();
    if (guide && op.t === 'f' && guide.t === 'f' && op.m === guide.m && op.w === guide.w &&
        G.distance(op.g, guide.g) < 0.05 && G.distance(op.c, guide.c) < 0.05) op = guide;
    if (!sameOp(s.ops[s.index], op)) {
      const next = P.applyOp(before, op);
      if (!next) return false;
      if (s.index >= P.MAX_OPS) {
        U.toast(`This sheet has had ${P.MAX_OPS} moves. Take a new sheet to continue.`);
        return false;
      }
      s.ops.length = s.index;
      s.states.length = s.index + 1;
      s.ops.push(P.cleanOp(op));
      s.states.push(next);
      s.model = null;
    }
    s.index++;
    if (animate) enqueue(transition(before, current(), s.ops[s.index - 1]), { slow });
    settled(animate ? 420 : 160);
    announceResult(s.ops[s.index - 1]);
    return true;
  }

  function announceResult(op) {
    const said = { u: 'Unfolded.', o: 'Turned over.', r: 'Rotated 45 degrees.', n: 'New sheet.' }[op.t] || `${op.m === 'v' ? 'Valley' : 'Mountain'} fold made.`;
    U.announce(`${said} ${P.thickness(current())} layers at the thickest.`);
  }

  function undo() {
    if (!s.index) return;
    s.index--;
    enqueue(transition(current(), s.states[s.index + 1], s.ops[s.index]), { reverse: true });
    settled(260);
  }
  function redo(slow = false) {
    if (s.index >= s.ops.length) return;
    const before = current();
    s.index++;
    enqueue(transition(before, current(), s.ops[s.index - 1]), { slow });
    settled(420 * (slow ? 1.5 : 1));
    const item = modelItem();
    if (item) U.announce(item.ops[s.index - 1].note);
  }

  const explain = why => {
    if (why === 'miss') U.toast('That crease would miss the paper, so nothing was folded.');
    else if (why === 'full') U.toast('The paper is too thick to fold again there.');
  };

  const operation = (grab, target) => ({ t: 'f', g: grab.slice(), c: target.slice(), m: s.mode, w: s.who });

  /* ---------- pointer ---------- */
  function destination(w, grab, coarse) {
    const unit = 1 / camera.s;
    const guide = nextModelOp();
    if (guide && guide.t === 'f' && G.distance(w, guide.c) < 18 * unit) return guide.c.slice();
    const hit = P.snap(current(), w, (coarse ? 15 : 11) * unit, (coarse ? 9 : 6) * unit);
    return G.distance(hit.p, grab) < P.MIN_DRAG ? w : hit.p;
  }

  function grabAt(p, coarse) {
    const w = camera.world(...p);
    const unit = 1 / camera.s;
    const reach = coarse ? 22 : 13;
    const guide = nextModelOp();
    if (guide && guide.t === 'f' && G.distance(w, guide.g) < (reach + 6) * unit) return guide.g.slice();
    const hit = P.snap(current(), w, reach * unit, reach * 0.55 * unit);
    return hit.kind || P.onPaper(current(), w) ? hit.p : null;
  }

  const handlers = {
    down(p, press) {
      s.showCursor = false;
      s.held = null;
      s.sweep = 0;
      const grab = grabAt(p, press.coarse);
      return grab ? { grab, target: null, plan: null, why: null } : 'pan';
    },
    drag(p, press) {
      const d = press.data;
      d.target = destination(camera.world(...p), d.grab, press.coarse);
      const plan = P.planFold(current(), d.grab, d.target, s.mode, s.who);
      d.plan = plan.ok ? plan : null;
      d.why = plan.ok ? null : plan.why;
      s.drag = d;
      s.hover = null;
      renderTitle();
      camera.redraw();
    },
    drop(p, press) {
      const d = press.data;
      s.drag = null;
      /* the paper is already shown folded, so there is nothing left to animate */
      if (d.plan) commit(operation(d.grab, d.target), { animate: false });
      else {
        explain(d.why);
        renderTitle();
        camera.redraw();
      }
    },
    cancel(press) {
      const d = press.data;
      if (s.drag && d.plan) enqueue(transition(current(), d.plan.next, operation(d.grab, d.target)), { reverse: true });
      s.drag = null;
      renderTitle();
      camera.redraw();
    },
    tap(p) {
      if (!s.hinted && P.onPaper(current(), camera.world(...p))) {
        s.hinted = true;
        U.toast('Drag the paper to fold it. The crease falls halfway.');
      }
    },
    hover(p) {
      const grab = grabAt(p, false);
      s.hover = grab;
      canvas.style.cursor = grab ? 'grab' : 'default';
      camera.redraw();
    },
    leave() {
      s.hover = null;
      camera.redraw();
    }
  };

  /* ---------- keyboard ---------- */
  function updateHeld() {
    const h = s.held;
    h.target = s.cursor.slice();
    const plan = P.planFold(current(), h.grab, h.target, s.mode, s.who);
    h.plan = plan.ok ? plan : null;
    h.why = plan.ok ? null : plan.why;
    renderTitle();
  }

  function describeCursor() {
    const near = P.snap(current(), s.cursor, 0.006, 0.004);
    const where = `${G.formatNumber(s.cursor[0], 3)}, ${G.formatNumber(s.cursor[1], 3)}`;
    const what = near.kind === 'landmark' ? 'Corner or midpoint' : near.kind === 'edge' ? 'On an edge' : P.onPaper(current(), s.cursor) ? 'On the paper' : 'Off the paper';
    const state = s.held ? (s.held.plan ? 'Fold ready.' : 'No fold here.') : '';
    return `${what} at ${where}. ${state}`;
  }

  function cursorChanged() {
    s.cursor = s.cursor.map((v, i) => {
      const lo = camera.world(0, camera.h)[i];
      const hi = camera.world(camera.w, 0)[i];
      return U.clamp(v, lo, hi);
    });
    if (s.held) updateHeld();
    U.announce(describeCursor());
    camera.redraw();
  }

  function moveCursor(dx, dy, fine) {
    if (!s.showCursor) s.showCursor = true;
    else {
      const step = fine ? 1 / 64 : 1 / 16;
      s.cursor = [s.cursor[0] + dx * step, s.cursor[1] + dy * step];
    }
    s.jump = -1;
    cursorChanged();
  }

  function jump(direction) {
    const marks = P.landmarks(current()).sort((a, b) => (Math.abs(b[1] - a[1]) > 1e-6 ? b[1] - a[1] : a[0] - b[0]));
    s.jump = s.jump < 0 ? (direction > 0 ? 0 : marks.length - 1) : (s.jump + direction + marks.length) % marks.length;
    s.cursor = marks[s.jump].slice();
    s.showCursor = true;
    cursorChanged();
  }

  function pickOrDrop() {
    if (!s.showCursor) {
      moveCursor(0, 0);
      return;
    }
    if (!s.held) {
      const hit = P.snap(current(), s.cursor, 0.006, 0.004);
      if (!hit.kind && !P.onPaper(current(), s.cursor)) {
        U.toast('Move the cursor onto the paper first.');
        return;
      }
      s.held = { grab: hit.p, target: hit.p, plan: null, why: 'short' };
      renderTitle();
      U.announce('Picked up. Move to where it should go, then press Space. Escape puts it back.');
      camera.redraw();
      return;
    }
    const h = s.held;
    if (h.plan) commit(operation(h.grab, h.target), { animate: false });
    else if (h.why === 'short') putBack();
    else explain(h.why);
  }

  function putBack() {
    if (!s.held) return;
    const h = s.held;
    if (h.plan) enqueue(transition(current(), h.plan.next, operation(h.grab, h.target)), { reverse: true });
    s.held = null;
    renderTitle();
    U.announce('Put back.');
    camera.redraw();
  }

  function setControls(mode, who) {
    s.mode = mode;
    s.who = who;
    for (const b of U.$$('#fold-mode button')) b.setAttribute('aria-pressed', b.dataset.mode === mode);
    for (const b of U.$$('#fold-who button')) b.setAttribute('aria-pressed', b.dataset.who === who);
    if (s.held) updateHeld();
    renderHint();
    camera && camera.redraw();
  }
  function matchModelControls() {
    const guide = nextModelOp();
    if (guide && guide.t === 'f') setControls(guide.m, guide.w);
    else setControls(s.mode, s.who);
  }
  function chooseControls(mode, who) {
    setControls(mode, who);
    SF.app.changed();
    U.announce(`${mode === 'v' ? 'Valley' : 'Mountain'} folds, ${who === 'all' ? 'all layers' : 'one flap'}.`);
  }

  /* Another paper is a new sheet, in the history, so undo brings the old one back. */
  function chooseSheet(spec) {
    const sheet = SF.sheet.make(spec);
    if (sheet === current().sheet && P.isFresh(current())) {
      U.toast(`This is already a fresh ${sheet.name.toLowerCase()}.`);
      return;
    }
    if (commit({ t: 'n', s: sheet.spec })) U.toast(`${sheet.name}. Undo brings the old sheet back.`);
  }

  function act(type) {
    if (!commit({ t: type }) && type === 'u') U.toast('The sheet is already flat.');
  }

  function key(e) {
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const letter = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (arrows[e.key]) moveCursor(...arrows[e.key], e.shiftKey);
    else if (e.key === '[' || e.key === ']') jump(e.key === ']' ? 1 : -1);
    else if (e.key === ' ' || e.key === 'Enter') pickOrDrop();
    else if (e.key === 'Escape') {
      if (s.held) putBack();
      else {
        s.showCursor = false;
        camera.redraw();
      }
    } else if (letter === 'v' || letter === 'm') chooseControls(letter, s.who);
    else if (letter === 'l') chooseControls(s.mode, s.who === 'all' ? 'flap' : 'all');
    else if (letter === 't') act('o');
    else if (letter === 'r') act('r');
    else if (letter === 'u') act('u');
    else if (e.key === '+' || e.key === '=') camera.zoomBy(1.3);
    else if (e.key === '-') camera.zoomBy(1 / 1.3);
    else if (e.key === '0') camera.fit();
    else return false;
    return true;
  }

  /* ---------- painting ---------- */
  const toScreen = shape => shape.map(p => camera.screen(p));

  function paintFacet(ctx, shape, up, { shade = 0, alpha = 1 } = {}) {
    const points = toScreen(shape);
    U.path(ctx, points.map(p => [p[0] + 1.5, p[1] + 2.5]));
    U.fill(ctx, SHADOW, 0.17 * alpha);
    U.path(ctx, points);
    U.fill(ctx, U.colour(up ? 'paper' : 'kami'), alpha);
    if (shade) U.fill(ctx, SHADOW, shade * alpha);
    U.stroke(ctx, U.colour('paper-ink'), 1, [], 0.55 * alpha);
  }
  const paintFacets = (ctx, facets, options) => facets.forEach(f => paintFacet(ctx, f.shape, P.faceUp(f), options));

  /* A flap part way round its crease, seen from above. */
  function swung(plan, f, angle) {
    const toward = plan.mode === 'v' ? 1 : -1;
    return f.shape.map(p => {
      const d = G.signedDistance(plan.L, p);
      const x = p[0] - d * (1 - Math.cos(angle)) * plan.L.a;
      const y = p[1] - d * (1 - Math.cos(angle)) * plan.L.b;
      const grow = 1 + 0.17 * toward * Math.abs(d) * Math.sin(angle);
      return [camera.x + (x - camera.x) * grow, camera.y + (y - camera.y) * grow];
    });
  }

  function paintFold(ctx, plan, angle) {
    const turned = angle > Math.PI / 2;
    const flap = () => {
      const order = turned ? plan.lifted.slice().reverse() : plan.lifted;
      for (const f of order) paintFacet(ctx, swung(plan, f, angle), P.faceUp(f) !== turned, { shade: 0.24 * Math.sin(angle) });
    };
    if (plan.mode === 'v') {
      paintFacets(ctx, plan.stay);
      flap();
    } else {
      flap();
      paintFacets(ctx, plan.stay);
    }
  }

  function paintChange(ctx, a, e) {
    const k = U.smooth(e);
    if (a.op.t === 'f') paintFold(ctx, a.plan, Math.PI * k);
    else if (a.op.t === 'o') {
      const angle = Math.PI * k;
      const centre = P.centreOf(a.before);
      const first = angle < Math.PI / 2;
      const squash = Math.abs(Math.cos(angle));
      for (const f of (first ? a.before : a.after).facets) {
        paintFacet(ctx, f.shape.map(p => [centre[0] + (p[0] - centre[0]) * squash, p[1]]), P.faceUp(f), { shade: 0.3 * Math.sin(angle) });
      }
    } else if (a.op.t === 'r') {
      const R = G.rotation(k * Math.PI / 4, P.centreOf(a.before));
      for (const f of a.before.facets) paintFacet(ctx, f.shape.map(p => G.apply(R, p)), P.faceUp(f));
    } else if (a.op.t === 'u') {
      const lift = Math.sin(Math.PI * k);
      a.before.facets.forEach((f, i) => {
        const to = a.after.facets[i];
        const shape = f.shape.map((p, v) => {
          const q = to.shape[v];
          const x = p[0] + (q[0] - p[0]) * k;
          const y = p[1] + (q[1] - p[1]) * k;
          return [camera.x + (x - camera.x) * (1 + 0.1 * lift), camera.y + (y - camera.y) * (1 + 0.1 * lift)];
        });
        paintFacet(ctx, shape, P.faceUp(k < 0.5 ? f : to), { shade: 0.18 * lift });
      });
    } else {
      if (k < 0.5) paintFacets(ctx, a.before.facets, { alpha: 1 - 2 * k });
      else paintFacets(ctx, a.after.facets, { alpha: 2 * k - 1 });
    }
  }

  /* The crease, drawn a little beyond the paper in diagram notation. */
  function paintCrease(ctx, L, mode) {
    const e = P.extent(current());
    let seg = [[L.a * L.c + L.b * 9, L.b * L.c - L.a * 9], [L.a * L.c - L.b * 9, L.b * L.c + L.a * 9]];
    const walls = [[{ a: 1, b: 0, c: e.x0 - 0.07 }, 1], [{ a: 1, b: 0, c: e.x1 + 0.07 }, -1], [{ a: 0, b: 1, c: e.y0 - 0.07 }, 1], [{ a: 0, b: 1, c: e.y1 + 0.07 }, -1]];
    for (const [wall, side] of walls) seg = seg && G.clipSegment(seg, wall, side);
    if (!seg) return;
    ctx.lineCap = 'butt';
    U.path(ctx, toScreen(seg), false);
    U.stroke(ctx, U.colour('paper'), 5.5, [], 0.9);
    U.path(ctx, toScreen(seg), false);
    U.stroke(ctx, U.colour(mode === 'v' ? 'valley' : 'mountain'), 2.2, mode === 'v' ? U.DASH.valley : U.DASH.mountain);
  }

  function paintIntent(ctx, plan, grab, target) {
    for (const f of plan.lifted) {
      U.path(ctx, toScreen(f.shape));
      U.stroke(ctx, U.colour('bench-ink'), 1, [3, 4], 0.75);
    }
    paintCrease(ctx, plan.L, plan.mode);
    U.foldArrow(ctx, camera.screen(grab), camera.screen(target), U.colour('fold'), U.colour('paper'), { mountain: plan.mode === 'm' });
    U.ring(ctx, camera.screen(target), 9, U.colour('paper'), 4);
    U.ring(ctx, camera.screen(target), 9, U.colour('fold'), 2);
  }

  function paintMarks(ctx) {
    const preview = s.drag && s.drag.plan ? s.drag : s.held && s.held.plan ? s.held : null;
    if (preview) paintIntent(ctx, preview.plan, preview.grab, preview.target);
    else if (s.drag || s.held) {
      const d = s.drag || s.held;
      U.ring(ctx, camera.screen(d.grab), 9, U.colour('fold'), 2);
    }
    const guide = nextModelOp();
    if (guide && guide.t === 'f' && !s.drag && !s.held && !s.anims.length) {
      const plan = P.planFold(current(), guide.g, guide.c, guide.m, guide.w);
      if (plan.ok) {
        paintCrease(ctx, plan.L, plan.mode);
        U.circle(ctx, camera.screen(guide.g), 6);
        U.fill(ctx, U.colour('fold'));
        U.foldArrow(ctx, camera.screen(guide.g), camera.screen(guide.c), U.colour('fold'), U.colour('paper'), { mountain: guide.m === 'm' });
      }
    }
    if (!s.ops.length && !s.drag && !s.held && !s.showCursor) {
      const sheet = current().sheet;
      const from = sheet.poly[1];
      const to = [from[0] + (sheet.centre[0] - from[0]) * 1.1, from[1] + (sheet.centre[1] - from[1]) * 1.1];
      U.foldArrow(ctx, camera.screen(from), camera.screen(to), U.colour('fold'), U.colour('paper'));
    }
    if (s.hover && !s.drag && !s.anims.length) U.ring(ctx, camera.screen(s.hover), 9, U.colour('fold'), 1.8);
    if (s.showCursor && document.activeElement === canvas) {
      for (const m of P.landmarks(current())) {
        U.circle(ctx, camera.screen(m), 2.6);
        U.fill(ctx, U.colour('paper-ink'), 0.7);
      }
      const [x, y] = camera.screen(s.cursor);
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(x + dx * 7, y + dy * 7);
        ctx.lineTo(x + dx * 19, y + dy * 19);
      }
      U.stroke(ctx, U.colour('paper'), 5.5);
      U.stroke(ctx, U.colour('paper-ink'), 2.2);
      U.ring(ctx, [x, y], 4, U.colour('paper-ink'), 2);
    }
  }

  function frame(now) {
    if (!camera.w) return false;
    const ctx = camera.ctx;
    ctx.clearRect(0, 0, camera.w, camera.h);
    ctx.lineJoin = 'round';
    while (s.anims.length && now >= s.anims[0].start + s.anims[0].duration) s.anims.shift();
    const a = s.anims[0];
    const preview = s.drag && s.drag.plan ? s.drag : s.held && s.held.plan ? s.held : null;
    let swinging = false;
    if (a) {
      const e = U.clamp((now - a.start) / a.duration, 0, 1);
      paintChange(ctx, a, a.reverse ? 1 - e : e);
      s.sweep = 0;
    } else if (preview) {
      /* the flap eases over to where it will lie, instead of jumping there */
      const dt = Math.min(64, s.sweepAt ? now - s.sweepAt : 16);
      s.sweep = U.reducedMotion() ? Math.PI : s.sweep + (Math.PI - s.sweep) * (1 - Math.exp(-dt / 85));
      if (Math.PI - s.sweep < 0.004) s.sweep = Math.PI;
      else swinging = true;
      paintFold(ctx, preview.plan, s.sweep);
    } else {
      paintFacets(ctx, current().facets);
      s.sweep = 0;
    }
    s.sweepAt = preview ? now : 0;
    paintMarks(ctx);
    return s.anims.length > 0 || swinging;
  }

  /* ---------- panel ---------- */
  function renderTitle() {
    const folds = foldCount();
    const layers = P.thickness(current());
    const title = folds ? `${folds} ${folds === 1 ? 'fold' : 'folds'}` : 'Flat sheet';
    let detail = layers > 1 ? `${layers} layers at the thickest` : '';
    if (s.held) detail = s.held.plan || s.held.why === 'short' ? 'Holding the paper. Space drops it.' : 'This crease misses the paper.';
    else if (s.drag && !s.drag.plan && s.drag.why === 'miss') detail = 'This crease misses the paper.';
    U.setHTML($('#fold-title'), `<b>${title}</b><span>${detail}</span>`);
  }

  function renderHint() {
    const way = s.mode === 'v' ? 'towards you' : 'away, behind the model';
    const what = s.who === 'all' ? 'The whole stack moves.' : 'Only the flap under your finger moves, with anything attached to it.';
    $('#fold-hint').textContent = `Drag the paper to fold it ${way}. ${what}`;
  }

  function renderModel() {
    const item = modelItem();
    const box = $('#model-guide');
    box.hidden = !item;
    for (const b of U.$$('#fold-models button')) b.setAttribute('aria-current', String(b.dataset.model === s.model));
    if (!item) return;
    const total = item.ops.length;
    const done = s.index >= total;
    U.setHTML(box, `<div class="lesson"><h3>${item.name}</h3>
      <p class="progress">${done ? `All ${total} moves made` : `Move ${s.index + 1} of ${total}`}</p>
      <p class="note">${esc(done ? 'Finished. Look at it in 3D, or keep folding.' : item.ops[s.index].note)}</p>
      <div class="row">
        ${done ? '<button type="button" class="button primary" data-key="m3d" data-model-do="solid">See it in 3D</button>'
               : '<button type="button" class="button primary" data-key="mnext" data-model-do="next">Make this move</button>'}
        <button type="button" class="button" data-key="mback" data-model-do="back"${s.index ? '' : ' disabled'}>Back</button>
        <button type="button" class="button quiet" data-key="mleave" data-model-do="leave">Close model</button>
      </div></div>`);
  }

  /* The crease pattern is drawn on the unfolded sheet, y running down as on a page. */
  function patternFrame(pad) {
    const sheet = current().sheet;
    const b = sheet.box;
    const u = Math.max(sheet.width, sheet.height);
    const m = pad * u;
    return { sheet, u, view: `${b.x0 - m} ${b.y0 - m} ${sheet.width + 2 * m} ${sheet.height + 2 * m}`, flip: v => b.y0 + b.y1 - v };
  }

  function patternLines(colours, frame) {
    const { u, flip } = frame;
    return P.pattern(s.states, s.index).map(c => {
      const dash = c.type === 'M' ? `${0.045 * u} ${0.013 * u} ${0.008 * u} ${0.013 * u}` : `${0.032 * u} ${0.018 * u}`;
      const ink = c.type === 'M' ? colours.M : colours.V;
      return `<line x1="${c.p[0]}" y1="${flip(c.p[1])}" x2="${c.q[0]}" y2="${flip(c.q[1])}" style="stroke:${ink};stroke-width:${(c.now ? 0.0085 : 0.0055) * u};stroke-dasharray:${dash};opacity:${c.now ? 1 : 0.5}"/>`;
    }).join('');
  }

  const outlinePoints = frame => frame.sheet.poly.map(p => `${p[0]},${frame.flip(p[1])}`).join(' ');

  function renderPattern() {
    const frame = patternFrame(0.02);
    const map = $('#crease-map');
    map.setAttribute('viewBox', frame.view);
    map.innerHTML = `<polygon points="${outlinePoints(frame)}" style="fill:none;stroke:var(--paper-ink);stroke-width:${0.006 * frame.u}" stroke-linejoin="round"/>` +
      patternLines({ M: 'var(--mountain)', V: 'var(--valley)' }, frame);
  }

  function patternFile() {
    const frame = patternFrame(0.04);
    return U.svgDocument(frame.view,
      `<polygon points="${outlinePoints(frame)}" fill="#ffffff" stroke="#14313a" stroke-width="${0.005 * frame.u}" stroke-linejoin="round"/>` + patternLines({ M: '#bd3a12', V: '#2b5fb4' }, frame));
  }

  function render() {
    renderTitle();
    renderHint();
    renderModel();
    renderPattern();
    $('#unfold').disabled = P.isFlat(current());
    $('#new-sheet').disabled = P.isFresh(current());
    $('#paper-now').textContent = current().sheet.name;
    if (picker) picker.refresh();
    $('#see-3d').disabled = !s.index;
  }

  function setColour(name) {
    s.kami = COLOURS.some(c => c[0] === name) ? name : 'sakura';
    document.documentElement.style.setProperty('--kami', `var(--kami-${s.kami})`);
    U.forgetColours();
    for (const b of U.$$('#swatches button')) b.setAttribute('aria-pressed', b.dataset.colour === s.kami);
  }

  /* ---------- models ---------- */
  function loadModel(id) {
    const item = Lib.MODELS.find(m => m.id === id);
    if (!item) return;
    if (!s.model && s.ops.length) s.backup = { ops: s.ops.slice(), index: s.index };
    const run = P.replay(Lib.opsOf(item));
    s.ops = run.ops;
    s.states = run.states;
    s.index = 0;
    s.model = id;
    s.anims = [];
    camera.manual = false;
    $('#view-fold .panel-body').scrollTop = 0;
    settled(0);
    U.announce(`${item.name}. ${item.ops[0].note}`);
  }

  function leaveModel() {
    const run = P.replay(s.backup ? s.backup.ops : []);
    s.index = s.backup ? Math.min(s.backup.index, run.ops.length) : 0;
    s.ops = run.ops;
    s.states = run.states;
    s.model = null;
    s.backup = null;
    s.anims = [];
    camera.manual = false;
    settled(0);
  }

  function bind() {
    $('#fold-mode').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) chooseControls(b.dataset.mode, s.who);
    });
    $('#fold-who').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) chooseControls(s.mode, b.dataset.who);
    });
    $('#turn-over').addEventListener('click', () => act('o'));
    $('#rotate').addEventListener('click', () => act('r'));
    $('#unfold').addEventListener('click', () => act('u'));
    $('#new-sheet').addEventListener('click', () => {
      if (commit({ t: 'n' })) U.toast('New sheet. Undo brings the old one back.');
    });
    $('#see-3d').addEventListener('click', () => SF.app.watch('fold'));
    $('#swatches').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      setColour(b.dataset.colour);
      SF.app.changed();
      camera.redraw();
    });
    $('#fold-models').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) loadModel(b.dataset.model);
    });
    $('#model-guide').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const what = b.dataset.modelDo;
      if (what === 'next') redo(true);
      else if (what === 'back') undo();
      else if (what === 'leave') leaveModel();
      else SF.app.watch('fold');
    });
    $('#export-pattern').addEventListener('click', () => U.download('fold-it-crease-pattern.svg', patternFile(), 'image/svg+xml'));
    canvas.addEventListener('blur', () => {
      s.showCursor = false;
      s.held = null;
      renderTitle();
      camera.redraw();
    });
    U.gestures(canvas, camera, handlers);
  }

  SF.viewFold = {
    init() {
      canvas = $('#table');
      camera = new U.Camera(canvas, home, () => SF.app.redraw());
      $('#swatches').innerHTML = COLOURS.map(([id, name]) =>
        `<button type="button" class="swatch" data-colour="${id}" style="--swatch:var(--kami-${id})" aria-label="${name}" title="${name}" aria-pressed="false"><i></i></button>`).join('');
      $('#fold-models').innerHTML = Lib.MODELS.map(m =>
        `<li><button type="button" class="list-item model" data-model="${m.id}"><span><strong>${m.name}</strong><small>${m.blurb}</small></span></button></li>`).join('');
      picker = SF.sheetPicker.mount($('#fold-paper'), { get: () => current().sheet.spec, choose: chooseSheet });
      bind();
    },
    load(data) {
      const d = data && typeof data === 'object' ? data : {};
      const given = Array.isArray(d.ops) ? d.ops.length : 0;
      const run = P.replay(d.ops);
      s.ops = run.ops;
      s.states = run.states;
      s.index = Number.isInteger(d.index) ? U.clamp(d.index, 0, s.ops.length) : s.ops.length;
      s.anims = [];
      s.drag = null;
      s.held = null;
      const item = Lib.MODELS.find(m => m.id === d.model);
      const expected = item && Lib.opsOf(item);
      s.model = expected && expected.length === s.ops.length && expected.every((op, i) => sameOp(op, s.ops[i])) ? item.id : null;
      const backup = d.backup && typeof d.backup === 'object' ? P.replay(d.backup.ops) : null;
      s.backup = backup && backup.ops.length ? { ops: backup.ops, index: U.clamp(Number(d.backup.index) || 0, 0, backup.ops.length) } : null;
      setColour(d.kami);
      s.mode = d.mode === 'm' ? 'm' : 'v';
      s.who = d.who === 'flap' ? 'flap' : 'all';
      camera.manual = false;
      matchModelControls();
      render();
      return { dropped: given - s.ops.length };
    },
    snapshot: () => ({ ops: s.ops, index: s.index, mode: s.mode, who: s.who, kami: s.kami, model: s.model, backup: s.backup }),
    history: () => ({ ops: s.ops, states: s.states, index: s.index, model: modelItem() }),
    show() { camera.resize(); },
    resize() { camera.resize(); },
    frame,
    key,
    canUndo: () => s.index > 0,
    canRedo: () => s.index < s.ops.length,
    undo,
    redo: () => redo(),
    zoom(step) { if (step === 'fit') camera.fit(); else camera.zoomBy(step === 'in' ? 1.3 : 1 / 1.3); },
    loadModel,
    chooseSheet,
    sheet: () => current().sheet,
    /* for browser tests */
    debug: () => ({ state: s, camera })
  };
})(globalThis.SF || (globalThis.SF = {}));
