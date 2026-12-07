/* view-fold.js: fold the paper flat, layer by layer. */
(function (SF) {
  'use strict';

  const { geometry: G, paper: P, library: Lib, ui: U } = SF;
  const { $, escapeHTML: esc } = U;

  const COLOURS = [['sakura', 'Blush'], ['shu', 'Persimmon'], ['yamabuki', 'Marigold'], ['matcha', 'Jade'], ['sora', 'Sky']];
  const DURATION = { f: 460, u: 620, o: 480, r: 300, n: 360 };
  const SHADOW = '#04161a';

  const s = {
    ops: [], states: [P.fresh()], index: 0, prefer: 'v' /* the direction the next grab starts with */, kami: 'sakura',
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
  const transition = (before, after, op) => ({ before, after, op, plan: op.t === 'f' ? P.planFold(before, op.g, op.c, op.m, op.w, op.d || 1) : null });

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
    s.prefer = 'v';
    render();
    SF.app.changed();
    if (!camera.manual) camera.fit(delay);
    camera.redraw();
  }

  /* What a fold does, whatever way it was asked for: the direction and which layers travel. Two folds
     that give the same outcome are the same fold (a "whole stack" of one layer is just that layer). */
  function outcome(state, op) {
    const plan = P.planFold(state, op.g, op.c, op.m, op.w, op.d || 1);
    return plan.ok ? op.m + ':' + plan.moved.join(',') : null;
  }

  /* Makes an operation, or follows the next one if it is already in the history. */
  function commit(op, { animate = true, slow = false } = {}) {
    const before = current();
    const guide = nextModelOp();
    if (guide && op.t === 'f' && guide.t === 'f' && op.m === guide.m && G.distance(op.g, guide.g) < 0.05 &&
        G.distance(op.c, guide.c) < 0.05 && outcome(before, op) === outcome(before, guide)) op = guide;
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

  /* The operation a drag or a held piece of paper will make, from the choice showing now. */
  const operation = d => {
    const o = d.option;
    return { t: 'f', g: d.grab.slice(), c: d.target.slice(), m: o.m, w: o.w, ...(o.d ? { d: o.d } : {}) };
  };

  /* ---------- choosing between the ways a drag can fold ---------- */
  const sel = o => (o.w === 'all' ? o.m + '*' : o.m + o.here);

  /* Which option is showing. The guide of a model wins; then whatever has been cycled to
     (matched by direction and layer count, which survive as the target moves); then the
     likeliest option in the direction the grab started in. */
  function choose(d) {
    const list = d.options;
    if (!list.length) return null;
    const guide = nextModelOp();
    if (guide && guide.t === 'f' && G.distance(d.grab, guide.g) < 0.05 && G.distance(d.target, guide.c) < 0.05) {
      const g = P.planFold(current(), guide.g, guide.c, guide.m, guide.w, guide.d || 1);
      const hit = g.ok && list.find(o => o.key === guide.m + ':' + g.moved.join(','));
      if (hit) return hit;
    }
    if (d.want) {
      const exact = list.find(o => sel(o) === d.want);
      if (exact) return exact;
      const mode = list.filter(o => o.m === d.want[0]);
      if (mode.length) return mode[0];
    }
    return list.find(o => o.m === d.prefer) || list[0];
  }

  /* Works out what a drag or a held piece of paper would do, now. */
  function refresh(d) {
    d.options = P.foldOptions(current(), d.grab, d.target);
    d.option = choose(d);
    d.plan = d.option ? d.option.plan : null;
    d.why = d.option ? null : P.planFold(current(), d.grab, d.target, 'v', 'all').why;
  }

  /* The next choice (or the one before), wrapping round. */
  function cycle(d, direction = 1) {
    if (!d || d.options.length < 2) return false;
    const i = d.options.indexOf(d.option);
    d.option = d.options[(i + direction + d.options.length) % d.options.length];
    d.want = sel(d.option);
    d.plan = d.option.plan;
    return true;
  }
  const altKey = () => (s.drag && s.drag.coarse ? 'tap a second finger' : 'Space, scroll or right-click');

  /* ---------- pointer ---------- */
  /* Where the grabbed point will land: on the next step of a guide, on an existing crease (so a
     re-fold is exact and leaves no sliver), or on a corner, midpoint or edge; else where the pointer is. */
  function destination(w, grab, coarse) {
    const unit = 1 / camera.s;
    const guide = nextModelOp();
    if (guide && guide.t === 'f' && G.distance(w, guide.c) < 18 * unit) return { p: guide.c.slice(), kind: 'guide' };
    const found = [];
    const hit = P.snap(current(), w, (coarse ? 15 : 11) * unit, (coarse ? 9 : 6) * unit);
    if (hit.kind && G.distance(hit.p, grab) >= P.MIN_DRAG) found.push({ p: hit.p, kind: hit.kind, miss: G.distance(hit.p, w) });
    const crease = P.creaseTarget(current(), grab, w, (coarse ? 16 : 12) * unit);
    if (crease && G.distance(crease.c, grab) >= P.MIN_DRAG) found.push({ p: crease.c, kind: 'crease', miss: crease.miss - 1e-9 });
    found.sort((x, y) => x.miss - y.miss);
    return found[0] || { p: w, kind: null };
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
    rightDrag: true, /* a right-button drag starts with a mountain fold */
    down(p, press) {
      s.showCursor = false;
      s.held = null;
      s.sweep = 0;
      const grab = grabAt(p, press.coarse);
      return grab
        ? { grab, target: null, plan: null, why: null, options: [], option: null, want: null, snap: null, coarse: press.coarse, prefer: press.button === 2 ? 'm' : s.prefer }
        : 'pan';
    },
    drag(p, press) {
      const d = press.data;
      const dest = destination(camera.world(...p), d.grab, press.coarse);
      d.target = dest.p;
      d.snap = dest.kind;
      d.peek = null;
      refresh(d);
      s.drag = d;
      s.hover = null;
      renderTitle();
      camera.redraw();
    },
    drop(p, press) {
      const d = press.data;
      s.drag = null;
      /* the paper is already shown folded, so there is nothing left to animate */
      if (d.plan) commit(operation(d), { animate: false });
      else {
        explain(d.why);
        renderTitle();
        camera.redraw();
      }
    },
    cancel(press) {
      const d = press.data;
      if (s.drag && d.plan) enqueue(transition(current(), d.plan.next, operation(d)), { reverse: true });
      s.drag = null;
      renderTitle();
      camera.redraw();
    },
    /* the next choice: a right click, the wheel, or a second finger while dragging */
    alt(press, direction) {
      const d = press.data;
      if (!d || d === 'pan' || !cycle(d, direction)) return;
      U.announce(d.option.label);
      renderTitle();
      camera.redraw();
    },
    /* press and hold on a touch screen, before moving: look at the stack under the finger */
    hold(press) {
      const d = press.data;
      if (!d || d === 'pan') return;
      const probe = P.extent(current());
      const toward = [(probe.x0 + probe.x1) / 2, (probe.y0 + probe.y1) / 2];
      const run = G.distance(d.grab, toward) > 0.1 ? toward : [d.grab[0] + 0.3, d.grab[1]];
      const w = [d.grab[0] + (run[0] - d.grab[0]) * 0.5, d.grab[1] + (run[1] - d.grab[1]) * 0.5];
      d.target = w;
      refresh(d);
      if (d.options.length > 1) cycle(d, 1);
      d.target = null;
      d.plan = null;
      d.peek = d.option ? d.option.label : null;
      s.drag = d;
      U.announce(d.peek ? `${d.peek}. Drag to fold.` : 'Drag to fold.');
      renderTitle();
      camera.redraw();
    },
    tap(p) {
      if (s.drag) {
        s.drag = null;
        renderTitle();
        camera.redraw();
      }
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
    refresh(h);
    renderTitle();
  }

  function describeCursor() {
    const near = P.snap(current(), s.cursor, 0.006, 0.004);
    const where = `${G.formatNumber(s.cursor[0], 3)}, ${G.formatNumber(s.cursor[1], 3)}`;
    const what = near.kind === 'landmark' ? 'Corner or midpoint' : near.kind === 'edge' ? 'On an edge' : P.onPaper(current(), s.cursor) ? 'On the paper' : 'Off the paper';
    const state = s.held ? (s.held.plan ? `${s.held.option.label}.${s.held.options.length > 1 ? ' L for another choice.' : ''}` : 'No fold here.') : '';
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
      s.held = { grab: hit.p, target: hit.p, plan: null, why: 'short', options: [], option: null, want: null, prefer: s.prefer };
      renderTitle();
      U.announce('Picked up. Move to where it should go, then press Space. Escape puts it back.');
      camera.redraw();
      return;
    }
    const h = s.held;
    if (h.plan) commit(operation(h), { animate: false });
    else if (h.why === 'short') putBack();
    else explain(h.why);
  }

  function putBack() {
    if (!s.held) return;
    const h = s.held;
    if (h.plan) enqueue(transition(current(), h.plan.next, operation(h)), { reverse: true });
    s.held = null;
    renderTitle();
    U.announce('Put back.');
    camera.redraw();
  }

  /* V and M say which way the next fold goes; L steps through the other choices (layers, direction). */
  function choosePrefer(mode) {
    s.prefer = mode;
    const d = s.held || s.drag;
    if (d) {
      d.prefer = mode;
      d.want = null;
      if (d.options.length) {
        d.option = choose(d);
        d.plan = d.option.plan;
        U.announce(d.option.label);
      }
    } else U.announce(`${mode === 'v' ? 'Valley' : 'Mountain'} fold next.`);
    renderTitle();
    camera && camera.redraw();
  }
  function stepChoice(direction) {
    const d = s.held || s.drag;
    if (!d) {
      U.toast('Pick up the paper first: the choices depend on where you fold.');
      return;
    }
    if (cycle(d, direction)) {
      U.announce(d.option.label);
      renderTitle();
      camera.redraw();
    } else U.toast('There is only one way to fold it there.');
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
    else if (e.key === ' ' && s.drag) stepChoice(e.shiftKey ? -1 : 1);
    else if (e.key === ' ' || e.key === 'Enter') pickOrDrop();
    else if (e.key === 'Escape') {
      if (s.held) putBack();
      else {
        s.showCursor = false;
        camera.redraw();
      }
    } else if (letter === 'v' || letter === 'm') choosePrefer(letter);
    else if (letter === 'l') stepChoice(e.shiftKey ? -1 : 1);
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

  /* Says, next to the finger, what letting go will do, and that there are other choices. */
  function paintChoice(ctx, d) {
    const label = d.option ? d.option.label + (d.snap === 'crease' ? ' · on a crease' : '') : d.peek;
    const many = d.options.length;
    const hint = many > 1 && d.option ? `${d.options.indexOf(d.option) + 1} of ${many}: ${d.coarse ? 'tap a second finger' : s.held ? 'press L' : 'Space or scroll'} for another` : '';
    const [x, y] = camera.screen(d.target || d.grab);
    const lines = [[label, 15, 700], ...(hint ? [[hint, 12, 500]] : [])];
    const width = Math.max(...lines.map(([text, size, weight]) => { ctx.font = U.font(size, weight); return ctx.measureText(text).width; }));
    const cx = U.clamp(x, width / 2 + 10, camera.w - width / 2 - 10);
    const top = y > 96 ? y - 26 - (lines.length - 1) * 17 : y + 34;
    ctx.save();
    ctx.textAlign = 'center';
    lines.forEach(([text, size, weight], i) => {
      ctx.font = U.font(size, weight);
      U.label(ctx, text, cx, top + i * 17, U.colour(i ? 'paper-ink' : 'fold'), U.colour('paper'));
    });
    ctx.restore();
  }

  function paintMarks(ctx) {
    const preview = s.drag && s.drag.plan ? s.drag : s.held && s.held.plan ? s.held : null;
    if (preview) paintIntent(ctx, preview.plan, preview.grab, preview.target);
    else if (s.drag || s.held) {
      const d = s.drag || s.held;
      U.ring(ctx, camera.screen(d.grab), 9, U.colour('fold'), 2);
    }
    const active = s.drag || s.held;
    if (active && (active.option || active.peek)) paintChoice(ctx, active);
    const guide = nextModelOp();
    if (guide && guide.t === 'f' && !s.drag && !s.held && !s.anims.length) {
      const plan = P.planFold(current(), guide.g, guide.c, guide.m, guide.w, guide.d || 1);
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
    if (s.held) detail = s.held.plan ? `${s.held.option.label}. Space drops it.` : s.held.why === 'short' ? 'Holding the paper. Space drops it.' : 'This crease misses the paper.';
    else if (s.drag && s.drag.plan) detail = s.drag.option.label;
    else if (s.drag && !s.drag.plan && s.drag.why === 'miss') detail = 'This crease misses the paper.';
    U.setHTML($('#fold-title'), `<b>${title}</b><span>${detail}</span>`);
  }

  /* The panel shows what the moment needs. Before the first fold: the paper and the guides to start from.
     Once folding has begun they are gone (undo back to a flat sheet, or take a new one, to see them again). */
  const starting = () => foldCount() === 0 && !s.model;

  function renderHint() {
    const touch = matchMedia('(pointer: coarse)').matches;
    $('#fold-hint').textContent = starting()
      ? 'Drag a corner or an edge of the paper to fold it.'
      : touch
        ? 'Drag to fold. Hold, or tap a second finger while dragging, for another layer or direction.'
        : 'Drag to fold. Space, scroll or right-click while dragging picks another layer or direction.';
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
    const first = starting();
    $('#fold-start').hidden = !first;
    $('#unfold').hidden = P.isFlat(current());
    $('#new-sheet').hidden = first;
    $('#fold-pattern').hidden = !P.pattern(s.states, s.index).length;
    $('#paper-now').textContent = current().sheet.name;
    if (picker) picker.refresh();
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
    $('#turn-over').addEventListener('click', () => act('o'));
    $('#rotate').addEventListener('click', () => act('r'));
    $('#unfold').addEventListener('click', () => act('u'));
    $('#new-sheet').addEventListener('click', () => {
      if (commit({ t: 'n' })) U.toast('New sheet. Undo brings the old one back.');
    });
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
      camera.manual = false;
      render();
      return { dropped: given - s.ops.length };
    },
    snapshot: () => ({ ops: s.ops, index: s.index, kami: s.kami, model: s.model, backup: s.backup }),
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
