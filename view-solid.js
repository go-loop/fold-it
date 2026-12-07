/* view-solid.js: watch a construction or a folded model happen in three dimensions.

   The paper is always a set of flat polygons, and at any instant at most one stack of
   them is moving, wholly to one side of the rest. That makes the drawing order exact:
   no depth buffer is needed, and layers never show through one another. */
(function (SF) {
  'use strict';

  const { geometry: G, axioms: A, construction: C, paper: P, ui: U } = SF;
  const { $, escapeHTML: esc } = U;

  const HOME = { yaw: -0.45, tilt: 0.9, zoom: 1 };
  const SECONDS = { crease: 2.2, point: 0.8, f: 1.35, o: 1.3, r: 0.8, n: 0.7, back: 0.7 };
  const SHADOW = '#04161a';
  const ICONS = {
    play: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
    pause: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke-width="3.4"/></svg>'
  };

  const s = {
    source: 'construction', speed: 1, frames: [], final: null, signature: '',
    t: 0, playing: false, until: null, last: 0,
    ...HOME, spin: [0, 0], lastTap: 0, visible: false
  };
  let canvas, ctx, W = 0, H = 0, input;

  const ease = (u, from, to) => U.smooth(U.clamp((u - from) / (to - from), 0, 1));
  const mix = (a, b, k) => a + (b - a) * k;
  const centroid3 = points => points.reduce((m, p) => [m[0] + p[0] / points.length, m[1] + p[1] / points.length, m[2] + p[2] / points.length], [0, 0, 0]);

  /* a lamp fixed above the table, a little to the left */
  const LAMP = [-0.32, 0.22, 0.92];
  const lit = n => Math.abs(n[0] * LAMP[0] + n[1] * LAMP[1] + n[2] * LAMP[2]);

  /* ---------- camera ---------- */
  function lens(stage) {
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), ct = Math.cos(s.tilt), st = Math.sin(s.tilt);
    const [cx, cz] = [stage.centre[0], stage.centre[1]];
    const S = stage.scale;
    const focal = Math.min(W, H - 60) * 1.8 * s.zoom;
    return {
      top: ct > 0,
      eye: [cx - 3 * st * sy / S, cz - 3 * st * cy / S, 3 * ct / S],
      project(p) {
        const x = (p[0] - cx) * S, y = (p[1] - cz) * S, z = p[2] * S;
        const a = x * cy - y * sy;
        const b = x * sy + y * cy;
        const up = b * ct + z * st;
        const near = -b * st + z * ct;
        const k = focal / (3 - near);
        return [W / 2 + a * k, H / 2 + 22 - up * k];
      },
      sees(n, at) {
        return n[0] * (this.eye[0] - at[0]) + n[1] * (this.eye[1] - at[1]) + n[2] * (this.eye[2] - at[2]) > 0;
      }
    };
  }

  /* ---------- poses of a layered sheet ----------
     A piece is {points: [x,y,z][], normal: front (white side) normal, lines, dots, alpha}.
     A scene is a function of the lens that returns pieces in drawing order. */
  const thinness = state => Math.min(0.004, 0.026 / P.thickness(state));

  function resting(state, alpha = 1) {
    const level = P.levels(state);
    const eps = thinness(state);
    const pieces = state.facets.map((f, i) => ({
      points: f.shape.map(p => [p[0], p[1], level[i] * eps]),
      normal: [0, 0, P.faceUp(f) ? 1 : -1],
      alpha
    }));
    return view => (view.top ? pieces : pieces.slice().reverse());
  }

  /* A point a given way round the crease. L has the moving side negative; dir +1 swings
     it up over the sheet (valley), −1 down behind it (mountain). */
  function swing(L, p, angle, dir, base) {
    const d = G.signedDistance(L, p);
    const foot = [p[0] - d * L.a, p[1] - d * L.b];
    const r = -d;
    return [foot[0] - L.a * r * Math.cos(angle), foot[1] - L.b * r * Math.cos(angle), base + dir * r * Math.sin(angle)];
  }
  const swungNormal = (L, angle, dir, up) => [up * dir * Math.sin(angle) * L.a, up * dir * Math.sin(angle) * L.b, up * Math.cos(angle)];

  function ordered(view, below, flap, flapNormal, dir) {
    const stay = view.top ? below : below.slice().reverse();
    const moving = flap.length && view.sees(flapNormal, centroid3(flap[0].points)) ? flap : flap.slice().reverse();
    /* the moving stack is entirely above (valley) or below (mountain) everything else */
    return (dir > 0) === view.top ? stay.concat(moving) : moving.concat(stay);
  }

  function folding(plan, angle) {
    const dir = plan.mode === 'v' ? 1 : -1;
    const open = P.levels(plan.opened);
    const shut = P.levels(plan.next);
    const eps = Math.min(thinness(plan.opened), thinness(plan.next));
    const k = angle / Math.PI;
    const n = plan.lifted.length;
    const stay = plan.stay.map((f, j) => {
      const z = mix(open[plan.stayAt[j]], shut[plan.mode === 'v' ? j : n + j], k) * eps;
      return { points: f.shape.map(p => [p[0], p[1], z]), normal: [0, 0, P.faceUp(f) ? 1 : -1] };
    });
    const flap = plan.lifted.map((f, i) => {
      const landed = plan.mode === 'v' ? plan.stay.length + n - 1 - i : n - 1 - i;
      const z = mix(open[plan.liftedAt[i]], shut[landed], k) * eps;
      return {
        points: f.shape.map(p => swing(plan.L, p, angle, dir, z)),
        normal: swungNormal(plan.L, angle, dir, P.faceUp(f) ? 1 : -1)
      };
    });
    return view => ordered(view, stay, flap, swungNormal(plan.L, angle, dir, 1), dir);
  }

  function turning(state, angle) {
    const level = P.levels(state);
    const eps = thinness(state);
    const middle = (P.thickness(state) - 1) * eps / 2;
    const c = Math.cos(angle), n = Math.sin(angle);
    const [cx, cy] = P.centreOf(state);
    /* the sheet pivots on an axis above the table, high enough that a wide one never dips below it */
    const lift = 0.45 * Math.max(1, state.sheet.width);
    const pieces = state.facets.map((f, i) => {
      const dz = level[i] * eps - middle;
      return {
        points: f.shape.map(p => [cx + (p[0] - cx) * c + dz * n, p[1], middle - (p[0] - cx) * n + dz * c + lift * n]),
        normal: [(P.faceUp(f) ? 1 : -1) * n, 0, (P.faceUp(f) ? 1 : -1) * c]
      };
    });
    return view => (view.sees([n, 0, c], [cx, cy, lift * n]) ? pieces : pieces.slice().reverse());
  }

  /* One operation, part of the way through (e from 0 to 1). */
  function changing(change, e) {
    const { op, before, after, plan } = change;
    if (e <= 0) return resting(before);
    if (e >= 1) return resting(after);
    if (op.t === 'f') return folding(plan, Math.PI * e);
    if (op.t === 'o') return turning(before, Math.PI * e);
    if (op.t === 'r') {
      const R = G.rotation(e * Math.PI / 4, P.centreOf(before));
      return resting({ facets: before.facets.map(f => ({ poly: f.poly, T: f.T, shape: f.shape.map(p => G.apply(R, p)) })), rest: before.rest, sheet: before.sheet });
    }
    return e < 0.5 ? resting(before, 1 - 2 * e) : resting(after, 2 * e - 1);
  }

  const boxOf = state => {
    const b = P.extent(state);
    return { centre: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], scale: U.clamp(1.02 / Math.max(b.x1 - b.x0, b.y1 - b.y0, 0.01), 0.08, 1.9) };
  };
  function between(a, b, k) {
    const from = boxOf(a), to = boxOf(b);
    return { centre: [mix(from.centre[0], to.centre[0], k), mix(from.centre[1], to.centre[1], k)], scale: mix(from.scale, to.scale, k) };
  }

  const change = (ops, states, i) => ({
    op: ops[i], before: states[i], after: states[i + 1],
    plan: ops[i].t === 'f' ? P.planFold(states[i], ops[i].g, ops[i].c, ops[i].m, ops[i].w, ops[i].d || 1) : null
  });

  const opName = op => ({
    u: 'Unfold', o: 'Turn over', r: 'Rotate 45 degrees', n: 'Take a new sheet'
  }[op.t] || `${op.m === 'v' ? 'Valley' : 'Mountain'} fold, ${op.w === 'all' ? 'whole stack' : op.d > 1 ? `${op.d} layers` : 'one flap'}`);

  /* Unfolding is shown honestly: every fold since the sheet was last flat, run backwards. */
  function unfoldingFrame(history, i) {
    const { ops, states } = history;
    let start = i;
    while (start > 0 && ops[start - 1].t !== 'u' && ops[start - 1].t !== 'n') start--;
    const parts = [];
    for (let j = i - 1; j >= start; j--) parts.push({ ...change(ops, states, j), reverse: true });
    let state = states[start];
    for (let j = start; j < i; j++) {
      if (ops[j].t !== 'o' && ops[j].t !== 'r') continue;
      const next = P.applyOp(state, ops[j]);
      parts.push({ op: ops[j], before: state, after: next, plan: null, reverse: false });
      state = next;
    }
    return {
      seconds: Math.max(1, parts.length * SECONDS.back),
      draw(u) {
        const v = U.clamp((u - 0.05) / 0.9, 0, 1) * parts.length;
        const k = Math.min(parts.length - 1, Math.floor(v));
        const part = parts[k];
        const e = U.smooth(U.clamp(v - k, 0, 1));
        const at = part.reverse ? 1 - e : e;
        return { scene: changing(part, at), ...between(part.before, part.after, at) };
      }
    };
  }

  function foldFrames() {
    const history = SF.viewFold.history();
    const { ops, states, index, model } = history;
    const frames = [];
    for (let i = 0; i < index; i++) {
      const base = {
        title: `Move ${i + 1} of ${index}`,
        detail: opName(ops[i]),
        note: model ? model.ops[i].note : ''
      };
      if (ops[i].t === 'u') frames.push({ ...base, ...unfoldingFrame(history, i) });
      else {
        const c = change(ops, states, i);
        frames.push({
          ...base,
          seconds: SECONDS[ops[i].t],
          draw(u) {
            const e = ease(u, 0.08, 0.92);
            return { scene: changing(c, e), ...between(c.before, c.after, e) };
          }
        });
      }
    }
    const end = states[index];
    return {
      frames,
      start: { scene: resting(states[0]), ...boxOf(states[0]) },
      final: { scene: resting(end), ...boxOf(end), detail: `${index} ${index === 1 ? 'move' : 'moves'}`, note: model ? 'That is the whole model.' : '' },
      signature: JSON.stringify(ops.slice(0, index))
    };
  }

  /* ---------- poses of a construction ---------- */
  const stageOf = sheet => ({ centre: sheet.centre, scale: U.clamp(0.92 / Math.max(sheet.width, sheet.height), 0.08, 1.9) });

  /* The flat sheet, or its two parts while crease L (moving side negative) is made. */
  function sheetScene(objects, L, angle, fresh, sheet) {
    const outline = sheet.poly.map(p => p.slice());
    const parts = L ? [G.clipPolygon(outline, L, 1), G.clipPolygon(outline, L, -1)] : [outline, null];
    const decorate = (poly, side, place) => {
      const lines = [];
      const dots = [];
      for (const o of objects) {
        if (o.t === 'l' && !o.fixed) {
          let seg = sheet.clip(o);
          if (seg && side) seg = G.clipSegment(seg, L, side);
          if (seg) lines.push({ a: place(seg[0]), b: place(seg[1]), kind: 'crease' });
        } else if (o.t === 'p') {
          const d = side ? G.signedDistance(L, [o.x, o.y]) * side : 1;
          if (d > 1e-7 || (side > 0 && d > -1e-7)) dots.push({ at: place([o.x, o.y]), name: o.name, out: [o.x - sheet.centre[0], o.y - sheet.centre[1]] });
        }
      }
      if (L && fresh) {
        const seg = sheet.clip(L);
        if (seg) lines.push({ a: place(seg[0]), b: place(seg[1]), kind: fresh });
      }
      return { points: poly.map(place), lines, dots };
    };
    if (!L) {
      const flat = { ...decorate(outline, 0, p => [p[0], p[1], 0]), normal: [0, 0, 1] };
      return () => [flat];
    }
    const still = { ...decorate(parts[0], 1, p => [p[0], p[1], 0]), normal: [0, 0, 1] };
    const flap = { ...decorate(parts[1], -1, p => swing(L, p, angle, 1, 0.0015 * (angle / Math.PI))), normal: swungNormal(L, angle, 1, 1) };
    return view => ordered(view, [still], [flap], flap.normal, 1);
  }

  function constructionFrames() {
    const saved = SF.viewConstruct.snapshot();
    const sheet = SF.viewConstruct.sheet();
    const squareBox = stageOf(sheet);
    const all = SF.viewConstruct.objects();
    const lesson = SF.library.CONSTRUCTIONS.find(c => c.id === saved.lesson) || null;
    const frames = [];
    for (let i = 0; i < saved.count; i++) {
      const step = saved.steps[i];
      const made = all[sheet.base + i];
      const before = all.slice(0, sheet.base + i);
      const after = all.slice(0, sheet.base + i + 1);
      const about = C.describe(all, saved.steps, i, sheet);
      const base = {
        title: `Step ${i + 1} of ${saved.count}`,
        detail: `${about.title}: ${about.detail}${about.axiom ? ` (axiom ${about.axiom})` : ''}`,
        note: lesson ? lesson.steps[i].note : ''
      };
      if (made.t === 'p') {
        frames.push({
          ...base,
          seconds: SECONDS.point,
          draw(u) {
            const scene = sheetScene(u < 0.25 ? before : after, null, 0, null, sheet);
            return { scene, ...squareBox, pulse: u >= 0.25 ? { at: [made.x, made.y, 0], k: (u - 0.25) / 0.75 } : null };
          }
        });
        continue;
      }
      const axiom = A.LIST[step.k - 1];
      const mover = axiom.moves.length ? all[step.r[axiom.moves[0]]] : null;
      const side = C.movingSide(made, mover ? [mover.x, mover.y] : null, sheet);
      /* turn the line round if need be, so that the moving side is the negative one */
      const L = side < 0 ? made : { a: -made.a, b: -made.b, c: -made.c };
      frames.push({
        ...base,
        seconds: SECONDS.crease,
        draw(u) {
          const angle = Math.PI * (u < 0.68 ? ease(u, 0.12, 0.54) : 1 - ease(u, 0.68, 0.94));
          if (u >= 0.97) return { scene: sheetScene(after, null, 0, null, sheet), ...squareBox };
          return { scene: sheetScene(before, L, angle, u < 0.54 ? 'next' : 'made', sheet), ...squareBox };
        }
      });
    }
    const end = all.slice(0, sheet.base + saved.count);
    return {
      frames,
      start: { scene: sheetScene(all.slice(0, sheet.base), null, 0, null, sheet), ...squareBox },
      final: {
        scene: sheetScene(end, null, 0, null, sheet), ...squareBox,
        detail: `${saved.count} ${saved.count === 1 ? 'step' : 'steps'}`,
        note: lesson && saved.count === lesson.steps.length ? lesson.result(end) : ''
      },
      signature: JSON.stringify(saved.steps.slice(0, saved.count))
    };
  }

  const sources = { construction: constructionFrames, fold: foldFrames };
  const hasContent = source => (source === 'fold' ? SF.viewFold.history().index : SF.viewConstruct.snapshot().count) > 0;

  /* ---------- playing ---------- */
  function rebuild(restart) {
    const built = sources[s.source]();
    const signature = s.source + built.signature;
    const changed = signature !== s.signature;
    Object.assign(s, { frames: built.frames, start: built.start, final: built.final, signature });
    if (changed || restart) {
      s.t = 0;
      s.until = null;
      s.playing = s.frames.length > 0 && !U.reducedMotion();
      s.last = 0;
    }
    for (const b of U.$$('#solid-source button')) b.setAttribute('aria-pressed', b.dataset.source === s.source);
    const none = !s.frames.length;
    const empty = $('#solid-empty');
    empty.hidden = !none;
    if (none) {
      const fold = s.source === 'fold';
      U.setHTML(empty, `<p>${fold ? 'Nothing has been folded on the free folding table yet.' : 'The construction sheet has no steps yet.'}</p>
        <button type="button" class="button primary" data-key="go" data-go="${fold ? 'fold' : 'construct'}">${fold ? 'Open Free fold' : 'Open Construct'}</button>`);
    }
    for (const id of ['#scrub', '#first', '#previous', '#play', '#next', '#last']) $(id).disabled = none;
    $('#scrub').max = Math.max(1, s.frames.length);
    sync();
  }

  let shownIcon = '';
  function sync() {
    const n = s.frames.length;
    $('#scrub').value = s.t;
    const icon = s.playing ? 'pause' : 'play';
    if (icon !== shownIcon) {
      shownIcon = icon;
      $('#play').innerHTML = ICONS[icon];
      $('#play').setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    }
    let title = '', detail = '', note = '';
    if (n) {
      if (s.t >= n) [title, detail, note] = ['Finished', s.final.detail, s.final.note];
      else if (s.t <= 0 && !s.playing) [title, detail] = ['Flat sheet', `${n} ${s.source === 'fold' ? (n === 1 ? 'move' : 'moves') : (n === 1 ? 'step' : 'steps')} to watch`];
      else {
        const frame = s.frames[Math.min(n - 1, Math.floor(s.t))];
        [title, detail, note] = [frame.title, frame.detail, frame.note];
      }
    }
    U.setHTML($('#solid-title'), n ? `<b>${title}</b><span>${esc(detail)}</span>${note ? `<p>${esc(note)}</p>` : ''}` : '');
    $('#scrub').setAttribute('aria-valuetext', `${title}. ${detail}`);
  }

  function pause() {
    s.playing = false;
    s.until = null;
    sync();
  }
  function seek(t) {
    s.playing = false;
    s.until = null;
    s.t = U.clamp(t, 0, s.frames.length);
    sync();
    SF.app.redraw();
  }
  function toggle() {
    if (!s.frames.length) return;
    if (s.playing) pause();
    else {
      if (s.t >= s.frames.length) s.t = 0;
      s.until = null;
      s.playing = true;
      s.last = 0;
      sync();
    }
    SF.app.redraw();
  }
  /* Forward plays the next move; back jumps to the start of this one or the one before. */
  function step(direction) {
    const n = s.frames.length;
    if (!n) return;
    if (direction < 0) seek(Math.ceil(s.t - 1e-6) - 1);
    else {
      const target = Math.min(n, Math.floor(s.t + 1e-6) + 1);
      if (U.reducedMotion() || s.t >= n) seek(target);
      else {
        s.until = target;
        s.playing = true;
        s.last = 0;
        sync();
        SF.app.redraw();
      }
    }
    const t = s.until === null ? s.t : s.until;
    U.announce(t > 0 ? `${s.frames[Math.ceil(t) - 1].title}. ${s.frames[Math.ceil(t) - 1].detail}` : 'Flat sheet.');
  }

  function advance(now) {
    if (!s.playing) return;
    const dt = s.last ? Math.min(0.05, (now - s.last) / 1000) : 0;
    s.last = now;
    const n = s.frames.length;
    const i = Math.min(n - 1, Math.floor(s.t));
    let t = s.t + dt * s.speed / s.frames[i].seconds;
    t = Math.min(t, i + 1); /* never skip a whole move in one tick */
    if (s.until !== null && t >= s.until) {
      t = s.until;
      s.playing = false;
      s.until = null;
    } else if (t >= n) {
      t = n;
      s.playing = false;
    }
    s.t = t;
    sync();
  }

  function orbit(dx, dy) {
    s.yaw += dx;
    s.tilt = U.clamp(s.tilt + dy, 0, 2.9);
  }
  function resetView() {
    Object.assign(s, HOME);
    s.spin = [0, 0];
    SF.app.redraw();
  }
  function zoomBy(factor) {
    s.zoom = U.clamp(s.zoom * factor, 0.45, 3.2);
    SF.app.redraw();
  }

  /* ---------- painting ---------- */
  function paintPiece(view, piece) {
    const alpha = piece.alpha === undefined ? 1 : piece.alpha;
    const points = piece.points.map(p => view.project(p));
    const front = view.sees(piece.normal, centroid3(piece.points));
    U.path(ctx, points);
    U.fill(ctx, U.colour(front ? 'paper' : 'kami'), alpha);
    const shade = Math.max(0, 0.92 - lit(piece.normal)) * 0.32;
    if (shade > 0.01) U.fill(ctx, SHADOW, shade * alpha);
    U.stroke(ctx, U.colour('paper-ink'), 0.9, [], 0.55 * alpha);
    for (const line of piece.lines || []) {
      U.path(ctx, [view.project(line.a), view.project(line.b)], false);
      if (line.kind === 'next') {
        U.stroke(ctx, U.colour('paper'), 4.5, [], 0.85);
        U.stroke(ctx, U.colour('fold'), 2.2, U.DASH.valley);
      } else if (line.kind === 'made') U.stroke(ctx, U.colour('fold'), 2.4);
      else U.stroke(ctx, front ? U.colour('crease') : U.colour('paper-ink'), 1.4, [], front ? 0.9 : 0.5);
    }
    ctx.font = U.font(16, 700, U.SERIF);
    for (const dot of piece.dots || []) {
      const [x, y] = view.project(dot.at);
      U.circle(ctx, [x, y], 3.4);
      U.fill(ctx, front ? U.colour('paper-ink') : U.colour('paper-ink'));
      if (!dot.name) continue;
      const left = dot.out[0] < 0;
      U.label(ctx, dot.name, x + (left ? -14 : 7), y + (dot.out[1] < 0 ? 15 : -6), U.colour('paper-ink'), U.colour('paper'));
    }
  }

  function paint(stage) {
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    const view = lens(stage);
    const pieces = stage.scene(view);
    if (view.top && pieces.length) {
      /* a soft shadow on the cloth: one path, all wound the same way, so overlaps do not darken */
      ctx.beginPath();
      for (const piece of pieces) {
        const cast = piece.points.map(p => view.project([p[0] + 0.02 + p[2] * 0.3, p[1] - 0.024 - p[2] * 0.2, -0.022]));
        if (G.signedArea(cast) < 0) cast.reverse();
        cast.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
      }
      U.fill(ctx, SHADOW, 0.24 * (pieces[0].alpha === undefined ? 1 : pieces[0].alpha));
    }
    for (const piece of pieces) paintPiece(view, piece);
    if (stage.pulse) {
      const at = view.project(stage.pulse.at);
      U.ring(ctx, at, 6 + 16 * U.easeOut(stage.pulse.k), U.colour('fold'), 2.4 * (1 - stage.pulse.k) + 0.4);
    }
  }

  function current() {
    const n = s.frames.length;
    if (!n || (s.t <= 0 && !s.playing)) return s.start;
    if (s.t >= n) return s.final;
    const i = Math.floor(s.t);
    return s.frames[i].draw(s.t - i);
  }

  function frame(now) {
    if (!s.visible || !W) return false;
    advance(now);
    let moving = s.playing;
    if (!input.busy() && Math.hypot(...s.spin) > 0.0006) {
      orbit(s.spin[0], s.spin[1]);
      s.spin = s.spin.map(v => v * 0.93);
      moving = true;
    }
    paint(current());
    return moving;
  }

  function resize() {
    const fitted = U.fitCanvas(canvas);
    ctx = fitted.ctx;
    W = fitted.w;
    H = fitted.h;
  }

  function key(e) {
    const turns = { ArrowLeft: [-0.16, 0], ArrowRight: [0.16, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] };
    if (turns[e.key]) {
      s.spin = [0, 0];
      orbit(...turns[e.key]);
      SF.app.redraw();
    } else if (e.key === ' ' || e.key === 'Enter') toggle();
    else if (e.key === ',') step(-1);
    else if (e.key === '.') step(1);
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(s.frames.length);
    else if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key === '0') resetView();
    else return false;
    return true;
  }

  function bind() {
    let recent = [];
    input = U.gestures(canvas, null, {
      down() {
        s.spin = [0, 0];
        recent = [];
        return 'orbit';
      },
      drag(p, press) {
        const dx = (p[0] - press.last[0]) * 0.009;
        const dy = -(p[1] - press.last[1]) * 0.008;
        recent.push({ dx, dy, at: performance.now() });
        if (recent.length > 4) recent.shift();
        orbit(dx, dy);
        SF.app.redraw();
      },
      drop() {
        const now = performance.now();
        const fresh = recent.filter(m => now - m.at < 90);
        if (fresh.length && !U.reducedMotion()) {
          s.spin = [fresh.reduce((a, m) => a + m.dx, 0) / fresh.length, fresh.reduce((a, m) => a + m.dy, 0) / fresh.length];
          SF.app.redraw();
        }
      },
      tap() {
        const now = performance.now();
        if (now - s.lastTap < 350) resetView();
        s.lastTap = now;
      },
      pinch: zoomBy
    });
    $('#solid-source').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      s.source = b.dataset.source;
      rebuild();
      SF.app.changed();
      SF.app.redraw();
    });
    $('#solid-empty').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) SF.app.go(b.dataset.go);
    });
    $('#scrub').addEventListener('input', e => seek(Number(e.target.value)));
    $('#first').addEventListener('click', () => seek(0));
    $('#last').addEventListener('click', () => seek(s.frames.length));
    $('#previous').addEventListener('click', () => step(-1));
    $('#next').addEventListener('click', () => step(1));
    $('#play').addEventListener('click', toggle);
    $('#speed').addEventListener('change', e => {
      s.speed = Number(e.target.value);
      SF.app.changed();
    });
  }

  SF.viewSolid = {
    init() {
      canvas = $('#solid');
      bind();
    },
    load(data) {
      const d = data && typeof data === 'object' ? data : {};
      s.source = d.source === 'fold' ? 'fold' : 'construction';
      s.speed = [0.25, 0.5, 1, 2, 4].includes(d.speed) ? d.speed : 1;
      $('#speed').value = String(s.speed);
      s.signature = '';
    },
    snapshot: () => ({ source: s.source, speed: s.speed }),
    /* the sheet worked on last is the one to show, if there is anything on it */
    prefer(source) { if (hasContent(source)) s.source = source; },
    watch(source) {
      s.source = source;
      s.signature = '';
    },
    show() {
      s.visible = true;
      if (!hasContent(s.source)) {
        const other = s.source === 'fold' ? 'construction' : 'fold';
        if (hasContent(other)) s.source = other;
      }
      resize();
      rebuild();
    },
    hide() {
      s.visible = false;
      s.spin = [0, 0];
      if (s.playing) pause();
    },
    resize,
    frame,
    key,
    canUndo: () => false,
    canRedo: () => false,
    zoom(how) { if (how === 'fit') resetView(); else zoomBy(how === 'in' ? 1.25 : 1 / 1.25); },
    /* for browser tests */
    debug: () => ({ state: s })
  };
})(globalThis.SF || (globalThis.SF = {}));
