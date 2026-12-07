/* paper.js: flat folding of a real sheet.

   A state is {facets, rest, sheet}. Each facet keeps its outline on the unfolded sheet and
   the rigid motion that carries it to where it lies now; facets are ordered bottom to top.
   "rest" is where the sheet would lie if you unfolded it; "sheet" is the paper it began as.

   Operations:  {t:'f', g, c, m:'v'|'m', w:'all'|'flap'}  drag point g onto c
                {t:'u'} unfold   {t:'o'} turn over   {t:'r'} rotate 45°
                {t:'n'} new sheet (of the same kind, or {t:'n', s: spec} of another) */
(function (SF) {
  'use strict';

  const G = SF.geometry;

  const SHEET = SF.sheet;
  const CENTRE = SHEET.SQUARE.centre;
  const ON_LINE = 1e-8; /* floating-point noise only: every real sliver is kept, so neighbours always agree */
  const MIN_HINGE = 0.004;
  const MIN_DRAG = 0.015;
  const MAX_FACETS = 512;
  const MAX_OPS = 200;

  const facet = (poly, T) => ({ poly, T, shape: poly.map(p => G.apply(T, p)) });
  const fresh = (sheet = SHEET.SQUARE) => ({ facets: [facet(sheet.poly.map(p => p.slice()), G.IDENTITY)], rest: G.IDENTITY, sheet });
  const centreOf = state => state.sheet.centre;
  const faceUp = f => G.determinant(f.T) > 0;
  const sameMotion = (S, T) => ['a', 'b', 'c', 'd', 'e', 'f'].every(k => Math.abs(S[k] - T[k]) < 1e-7);
  const isFlat = state => state.facets.every(f => sameMotion(f.T, state.rest));
  const isFresh = state => state.facets.length === 1 && sameMotion(state.facets[0].T, G.IDENTITY);

  function split(f, index, L) {
    const sides = f.shape.map(p => G.signedDistance(L, p));
    if (!sides.some(d => d < -ON_LINE)) return { f, index, A: null, B: f.shape, sheetA: null, sheetB: f.poly };
    if (!sides.some(d => d > ON_LINE)) return { f, index, A: f.shape, B: null, sheetA: f.poly, sheetB: null };
    const A = G.clipPolygon(f.shape, L, -1);
    const B = G.clipPolygon(f.shape, L, 1);
    const back = G.invert(f.T);
    const toSheet = poly => poly.map(p => G.apply(back, p));
    return { f, index, A, B, sheetA: toSheet(A), sheetB: toSheet(B) };
  }

  /* The layers under the finger: the top `depth` of them for a valley fold, the bottom `depth`
     for a mountain fold. Depth 1 is the single layer you see (valley) or the one at the back (mountain). */
  function pickSeeds(movable, grab, mode, depth = 1) {
    let touching = movable.filter(p => G.containsPoint(p.f.shape, grab, 1e-6));
    if (!touching.length) {
      const near = movable.map(p => [G.distanceToPolygon(p.A, grab), p]).sort((a, b) => a[0] - b[0])[0];
      if (!near || near[0] > 0.06) return [];
      touching = [near[1]];
    }
    touching.sort((a, b) => a.index - b.index);
    const n = Math.max(1, Math.min(depth, touching.length));
    return mode === 'v' ? touching.slice(touching.length - n) : touching.slice(0, n);
  }

  /* Joined by paper somewhere other than along the new crease? */
  function joinedAwayFromCrease(q, r, L) {
    return G.sharedSegments(q.sheetA, r.sheetA)
      .some(seg => seg.some(p => Math.abs(G.signedDistance(L, G.apply(q.f.T, p))) > 1e-6));
  }

  /* Everything that has to travel with the seed layer: paper attached to it (it must not
     tear) and layers lying on the outside of it (it cannot pass through them). */
  function gather(seeds, movable, L, mode) {
    const moving = new Set(seeds);
    const queue = seeds.slice();
    while (queue.length) {
      const q = queue.pop();
      for (const r of movable) {
        if (moving.has(r)) continue;
        const outside = mode === 'v' ? r.index > q.index : r.index < q.index;
        if ((outside && G.overlapArea(q.A, r.A) > 1e-9) || joinedAwayFromCrease(q, r, L)) {
          moving.add(r);
          queue.push(r);
        }
      }
    }
    return moving;
  }

  const longest = points => {
    let best = 0;
    for (const p of points) for (const q of points) best = Math.max(best, G.distance(p, q));
    return best;
  };

  /* How much crease joins what moves to what stays. A fold needs some: otherwise the
     line misses the paper, or the whole sheet would simply flip over. */
  function hingeLength(moving, parts, L) {
    let total = 0;
    for (const q of moving) {
      if (q.B) total += longest(q.A.filter(p => Math.abs(G.signedDistance(L, p)) < 1e-6));
      for (const r of parts) {
        if (moving.has(r)) continue;
        for (const seg of G.sharedSegments(q.sheetA, r.f.poly)) total += G.distance(seg[0], seg[1]);
      }
    }
    return total;
  }

  /* Works out a fold without making it. Returns {ok:false, why} or the pieces and the result.
     who is 'all' (everything on the grabbed side) or 'flap' (the layers under the finger, and
     whatever has to travel with them); depth says how many layers that is: 1 is the single
     layer on top (valley) or at the back (mountain). */
  function planFold(state, grab, target, mode = 'v', who = 'all', depth = 1) {
    if (G.distance(grab, target) < MIN_DRAG) return { ok: false, why: 'short' };
    const L = G.bisector(grab, target); /* the grabbed side is negative */
    const parts = state.facets.map((f, i) => split(f, i, L));
    const movable = parts.filter(p => p.A);
    if (!movable.length) return { ok: false, why: 'miss' };
    let moving;
    if (who === 'flap') {
      const seeds = pickSeeds(movable, grab, mode, depth);
      if (!seeds.length) return { ok: false, why: 'miss' };
      moving = gather(seeds, movable, L, mode);
    } else moving = new Set(movable);
    if (hingeLength(moving, parts, L) < MIN_HINGE) return { ok: false, why: 'miss' };

    const stay = [];
    const lifted = [];
    const opened = []; /* the sheet cut along the crease but not yet folded */
    const stayAt = [];
    const liftedAt = [];
    const keep = f => { stayAt.push(opened.length); opened.push(f); stay.push(f); };
    for (const p of parts) {
      if (!moving.has(p)) keep(p.f);
      else {
        if (p.B) keep(facet(p.sheetB, p.f.T));
        const piece = facet(p.sheetA, p.f.T);
        liftedAt.push(opened.length);
        opened.push(piece);
        lifted.push(piece);
      }
    }
    if (opened.length > MAX_FACETS) return { ok: false, why: 'full' };
    const R = G.reflection(L);
    const landed = lifted.map(f => facet(f.poly, G.compose(R, f.T))).reverse();
    const facets = mode === 'v' ? stay.concat(landed) : landed.concat(stay);
    return {
      ok: true, L, mode, stay, lifted, stayAt, liftedAt,
      moved: [...moving].map(p => p.index).sort((a, b) => a - b), /* which of the old layers travel */
      opened: { facets: opened, rest: state.rest, sheet: state.sheet },
      next: { facets, rest: state.rest, sheet: state.sheet }
    };
  }

  const turnOverMotion = state => G.reflection({ a: 1, b: 0, c: centreOf(state)[0] });
  const rotateMotion = state => G.rotation(Math.PI / 4, centreOf(state));

  /* The state after an operation, or null if it would change nothing or cannot be done. */
  function applyOp(state, op) {
    switch (op.t) {
      case 'f': {
        const plan = planFold(state, op.g, op.c, op.m, op.w, op.d || 1);
        return plan.ok ? plan.next : null;
      }
      case 'u':
        return isFlat(state) ? null : { facets: state.facets.map(f => facet(f.poly, state.rest)), rest: state.rest, sheet: state.sheet };
      case 'o': {
        const R = turnOverMotion(state);
        return { facets: state.facets.map(f => facet(f.poly, G.compose(R, f.T))).reverse(), rest: G.compose(R, state.rest), sheet: state.sheet };
      }
      case 'r': {
        const R = rotateMotion(state);
        return { facets: state.facets.map(f => facet(f.poly, G.compose(R, f.T))), rest: G.compose(R, state.rest), sheet: state.sheet };
      }
      case 'n': {
        const sheet = op.s ? SHEET.make(op.s) : state.sheet;
        return isFresh(state) && sheet === state.sheet ? null : fresh(sheet);
      }
      default:
        return null;
    }
  }

  const isPoint = p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && Math.abs(v) < 20);

  function cleanOp(op) {
    if (!op || typeof op !== 'object') return null;
    if (op.t === 'n') return op.s ? { t: 'n', s: SHEET.sanitizeSpec(op.s) } : { t: 'n' };
    if (['u', 'o', 'r'].includes(op.t)) return { t: op.t };
    if (op.t !== 'f' || !isPoint(op.g) || !isPoint(op.c)) return null;
    if (!['v', 'm'].includes(op.m) || !['all', 'flap'].includes(op.w)) return null;
    const out = { t: 'f', g: op.g.slice(), c: op.c.slice(), m: op.m, w: op.w };
    /* how many layers a one-flap fold takes: left out when it is the usual single layer */
    if (op.d !== undefined && op.d !== 1) {
      if (!Number.isInteger(op.d) || op.d < 1 || op.d > MAX_FACETS) return null;
      if (op.w === 'flap') out.d = op.d;
    }
    return out;
  }

  /* Rebuilds every state from a list of operations, keeping the longest good beginning. */
  function replay(list) {
    const states = [fresh()];
    const ops = [];
    for (const raw of Array.isArray(list) ? list.slice(0, MAX_OPS) : []) {
      const op = cleanOp(raw);
      const next = op && applyOp(states[states.length - 1], op);
      if (!next) break;
      ops.push(op);
      states.push(next);
    }
    return { ops, states };
  }

  const touches = (poly, p, tolerance = 1e-6) =>
    poly.some((v, i) => G.distance(p, G.nearestOnSegment(p, v, poly[(i + 1) % poly.length])) <= tolerance);

  /* Every distinct way the same drag could fold the paper, the likeliest first.

     A drag fixes the crease. What is left to choose is the direction (valley towards you,
     mountain behind) and how many of the layers under the finger go with it. The usual choice is
     the layers whose edge you are holding, counted from the top for a valley and from the back
     for a mountain: a corner that several layers share lifts them all, a flap's corner lying
     over the middle of the sheet lifts the flap alone. Choices that would move exactly the same
     paper the same way are listed once. Each option is {m, w, d, plan, label, layers, here}
     and {t:'f', g, c, m, w, d} makes it. */
  function foldOptions(state, grab, target) {
    if (G.distance(grab, target) < MIN_DRAG) return [];
    const layers = [];
    state.facets.forEach((f, i) => { if (G.containsPoint(f.shape, grab, 1e-6)) layers.push(i); });
    const n = Math.max(1, layers.length);
    const held = i => touches(state.facets[i].shape, grab);
    let fromTop = 0;
    for (let k = layers.length - 1; k >= 0 && held(layers[k]); k--) fromTop++;
    let fromBack = 0;
    for (let k = 0; k < layers.length && held(layers[k]); k++) fromBack++;

    const options = [];
    const seen = new Set();
    const began = performance.now();
    for (const m of ['v', 'm']) {
      const usual = Math.max(1, m === 'v' ? fromTop : fromBack);
      /* every depth on an ordinary stack; on a very thick one only the ends, which is what anyone
         steps to, so that this stays quick enough to run on every pointer move */
      const depths = [usual];
      const wanted = n <= 6 ? Array.from({ length: n }, (_, i) => i + 1) : [1, 2, 3, n - 1, n];
      for (const d of wanted) if (d !== usual && !depths.includes(d)) depths.push(d);
      const tries = depths.map(d => ({ m, w: 'flap', d }));
      tries.push({ m, w: 'all', d: 1 });
      for (const t of tries) {
        /* the likeliest choices come first, so on a huge stack it is the rare ones that give way */
        if (options.length && performance.now() - began > 12) return options;
        const plan = planFold(state, grab, target, t.m, t.w, t.d);
        if (!plan.ok) continue;
        const key = m + ':' + plan.moved.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const here = plan.moved.filter(i => layers.includes(i)).length;
        const edge = m === 'v' ? 'top' : 'bottom';
        let which = '';
        if (t.w === 'all') which = 'everything';
        else if (n > 1) which = here >= n ? `all ${n} layers` : here === 1 ? `${edge} layer` : `${edge} ${here} layers`;
        options.push({
          m, w: t.w, d: t.w === 'flap' && t.d > 1 ? t.d : undefined, plan, key, layers: n, here,
          label: [m === 'v' ? 'Valley' : 'Mountain', which].filter(Boolean).join(' · ')
        });
      }
    }
    return options;
  }

  /* Every crease line the paper carries now, where it lies on the table, each listed once. */
  const lineCache = new WeakMap();
  function foldLines(state) {
    if (lineCache.has(state)) return lineCache.get(state);
    const lines = [];
    for (const c of creases(state)) {
      const T = state.facets[c.i].T;
      const L = G.lineThrough(G.apply(T, c.p), G.apply(T, c.q));
      if (L && !lines.some(M => G.sameLine(L, M, 1e-6))) lines.push(L);
    }
    lineCache.set(state, lines);
    return lines;
  }

  /* A hand cannot drop a point exactly where an old crease would send it, and a miss of one
     pixel leaves a hairline sliver. If dropping the grabbed point near `target` is within
     `radius` of where folding along an existing crease would put it, this says where that is. */
  function creaseTarget(state, grab, target, radius) {
    let best = null;
    let reach = radius;
    for (const L of foldLines(state)) {
      if (Math.abs(G.signedDistance(L, grab)) < radius) continue; /* the grab is on the crease: nothing to fold */
      const c = G.reflect(L, grab);
      const miss = G.distance(c, target);
      if (miss < reach) {
        reach = miss;
        best = { c, line: L, miss };
      }
    }
    return best;
  }

  const creaseCache = new WeakMap();

  /* Every join between facets, on the unfolded sheet: M mountain, V valley (seen from
     the white side), F lying flat. */
  function creases(state) {
    if (creaseCache.has(state)) return creaseCache.get(state);
    const fs = state.facets;
    const boxes = fs.map(f => G.bounds(f.poly));
    const out = [];
    for (let i = 0; i < fs.length; i++) {
      for (let j = i + 1; j < fs.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.x1 < b.x0 - 1e-6 || b.x1 < a.x0 - 1e-6 || a.y1 < b.y0 - 1e-6 || b.y1 < a.y0 - 1e-6) continue;
        const shared = G.sharedSegments(fs[i].poly, fs[j].poly);
        if (!shared.length) continue;
        const upI = faceUp(fs[i]);
        let type = 'F';
        if (upI !== faceUp(fs[j])) {
          const up = upI ? i : j;
          const down = upI ? j : i;
          type = down > up ? 'V' : 'M';
        }
        for (const [p, q] of shared) out.push({ p, q, type, i, j });
      }
    }
    creaseCache.set(state, out);
    return out;
  }

  const key = ({ p, q }) => [p, q].map(v => v.map(n => n.toFixed(6)).join(',')).sort().join('|');
  const foldedCache = new WeakMap();

  /* The creases of a state that are actually folded, each with a name for its place on the sheet. */
  function folded(state) {
    if (!foldedCache.has(state)) {
      foldedCache.set(state, creases(state).filter(c => c.type !== 'F').map(c => [key(c), { p: c.p, q: c.q, type: c.type }]));
    }
    return foldedCache.get(state);
  }

  /* The crease pattern after history[index]: folds made now, plus the memory of
     creases that have since been opened out. */
  function pattern(states, index) {
    const memory = new Map();
    for (let n = 1; n <= index; n++) {
      if (isFresh(states[n])) memory.clear();
      for (const [k, c] of folded(states[n])) {
        memory.delete(k);
        memory.set(k, c);
      }
    }
    const held = new Set(folded(states[index]).map(([k]) => k));
    const old = [...memory].filter(([k]) => !held.has(k)).map(([, c]) => ({ ...c, now: false }));
    return old.concat(folded(states[index]).map(([, c]) => ({ ...c, now: true })));
  }

  const levelCache = new WeakMap();

  /* How many layers lie beneath each facet. */
  function levels(state) {
    if (levelCache.has(state)) return levelCache.get(state);
    const level = [];
    state.facets.forEach((f, i) => {
      let h = 0;
      for (let j = 0; j < i; j++) {
        if (level[j] >= h && G.overlapArea(f.shape, state.facets[j].shape) > 1e-7) h = level[j] + 1;
      }
      level.push(h);
    });
    levelCache.set(state, level);
    return level;
  }
  const thickness = state => Math.max(...levels(state)) + 1;

  /* Corners and edge midpoints of every layer. */
  function landmarks(state) {
    const seen = new Map();
    const add = p => seen.set(p[0].toFixed(5) + ',' + p[1].toFixed(5), p);
    for (const f of state.facets) {
      f.shape.forEach((v, i) => {
        const w = f.shape[(i + 1) % f.shape.length];
        add(v);
        add([(v[0] + w[0]) / 2, (v[1] + w[1]) / 2]);
      });
    }
    return [...seen.values()];
  }

  /* Pulls a point to a nearby landmark, or failing that onto a nearby edge. */
  function snap(state, p, landmarkRadius, edgeRadius) {
    let best = null;
    let reach = landmarkRadius;
    for (const m of landmarks(state)) {
      const d = G.distance(m, p);
      if (d < reach) {
        reach = d;
        best = m;
      }
    }
    if (best) return { p: best.slice(), kind: 'landmark' };
    reach = edgeRadius;
    for (const f of state.facets) {
      f.shape.forEach((v, i) => {
        const q = G.nearestOnSegment(p, v, f.shape[(i + 1) % f.shape.length]);
        const d = G.distance(q, p);
        if (d < reach) {
          reach = d;
          best = q;
        }
      });
    }
    return best ? { p: best, kind: 'edge' } : { p: p.slice(), kind: null };
  }

  const onPaper = (state, p) => state.facets.some(f => G.containsPoint(f.shape, p, 1e-6));
  const extent = state => G.bounds(state.facets.flatMap(f => f.shape));

  SF.paper = {
    fresh, facet, faceUp, isFlat, isFresh, planFold, foldOptions, creaseTarget, applyOp, replay, cleanOp, creases, pattern,
    levels, thickness, landmarks, snap, onPaper, extent, turnOverMotion, rotateMotion,
    centreOf, CENTRE, MIN_DRAG, MAX_OPS
  };
})(globalThis.SF || (globalThis.SF = {}));
