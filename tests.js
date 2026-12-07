/* tests.js: checks for the maths and the folding model.  Run with:  node tests.js */
'use strict';

const fs = require('fs');
const path = require('path');
for (const f of ['geometry', 'sheet', 'axioms', 'construction', 'paper', 'library']) require(`./${f}.js`);
const { geometry: G, sheet: S, axioms: A, construction: C, paper: P, library: L } = globalThis.SF;

let passed = 0;
const failures = [];
function test(name, body) {
  try {
    body();
    passed++;
    console.log('  ok    ' + name);
  } catch (error) {
    failures.push(name);
    console.log('  FAIL  ' + name + '\n        ' + error.message);
  }
}
const check = (condition, message) => { if (!condition) throw new Error(message); };

/* repeatable random numbers */
let seed = 12345;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const randomPoint = () => ({ t: 'p', x: random(), y: random() });
const randomLine = () => ({ t: 'l', ...G.lineThrough([random(), random()], [random(), random()]) });

console.log('\nAxioms');
for (let k = 1; k <= 7; k++) {
  test(`axiom ${A.ROMAN[k - 1]}: every solution does what the axiom says (600 random inputs)`, () => {
    let solutions = 0;
    for (let n = 0; n < 600; n++) {
      const inputs = [...A.LIST[k - 1].slots].map(s => (s === 'p' ? randomPoint() : randomLine()));
      const [a, b, c, d] = inputs;
      const pt = o => [o.x, o.y];
      const on = (line, p) => Math.abs(G.signedDistance(line, p)) < 1e-6;
      for (const f of A.solve(k, inputs).filter(Boolean)) {
        solutions++;
        if (k === 1) check(on(f, pt(a)) && on(f, pt(b)), 'misses a point');
        if (k === 2) check(G.distance(G.reflect(f, pt(a)), pt(b)) < 1e-7, 'p1 does not land on p2');
        if (k === 3) {
          const q = [a.a * a.c, a.b * a.c];
          const r = [q[0] - a.b * 0.37, q[1] + a.a * 0.37];
          check(on(b, G.reflect(f, q)) && on(b, G.reflect(f, r)), 'line does not land on line');
        }
        if (k === 4) check(on(f, pt(a)) && Math.abs(f.a * b.a + f.b * b.b) < 1e-9, 'not perpendicular through p');
        if (k === 5) check(on(f, pt(b)) && on(c, G.reflect(f, pt(a))), 'wrong axiom 5 fold');
        if (k === 6) check(on(c, G.reflect(f, pt(a))) && on(d, G.reflect(f, pt(b))), 'wrong axiom 6 fold');
        if (k === 7) check(Math.abs(f.a * c.a + f.b * c.b) < 1e-9 && on(b, G.reflect(f, pt(a))), 'wrong axiom 7 fold');
      }
    }
    check(solutions > 100, 'suspiciously few solutions: ' + solutions);
  });
}

test('axiom VI finds the same number of folds as a brute-force scan', () => {
  for (let n = 0; n < 300; n++) {
    const inputs = [randomPoint(), randomPoint(), randomLine(), randomLine()];
    const [p, q, c, d] = inputs;
    const s1 = G.signedDistance(c, [p.x, p.y]);
    const s2 = G.signedDistance(d, [q.x, q.y]);
    const f = t => {
      const nx = Math.cos(t), ny = Math.sin(t);
      const u = c.a * nx + c.b * ny, v = d.a * nx + d.b * ny;
      return 2 * (nx * (p.x - q.x) + ny * (p.y - q.y)) * u * v - s1 * v + s2 * u;
    };
    const found = A.solve(6, inputs);
    let changes = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) if (f(i * Math.PI / N) * f((i + 1) * Math.PI / N) < 0) changes++;
    check(found.length >= changes, `solver found ${found.length}, scan found ${changes}`);
  }
});

console.log('\nConstructions');
test('damaged saved steps are cut off at the first bad one, never thrown', () => {
  const good = { k: 2, r: [0, 2], i: 0 };
  const bad = [
    { k: 9, r: [0, 2], i: 0 }, { k: 0, r: [0, 2], i: 0 }, { k: 'x', r: [0, 2] }, { k: 2, r: [0, 99], i: 0 },
    { k: 2, r: [0], i: 0 }, { k: 2, r: [0, 4], i: 0 }, { k: 2, r: [0, 2], i: -1 }, { k: 2, r: [0, 2], i: 5 },
    { k: 'p', x: 'a', y: 0 }, { k: 'p', x: 1e9, y: 0 }, { k: 'i', r: [4, 6] }, { k: 2 }, null, 7, 'fold', []
  ];
  for (const b of bad) {
    const out = C.sanitize({ steps: [good, b, good], count: 3 });
    check(out.steps.length === 1 && out.count === 1 && out.dropped === 2, 'not truncated: ' + JSON.stringify(b));
  }
  for (const junk of [null, 5, 'x', [], {}, { steps: 'no' }, { steps: [good], count: 'many' }]) {
    const out = C.sanitize(junk);
    check(out.count >= 0 && out.count <= out.steps.length, 'bad count for ' + JSON.stringify(junk));
  }
});

for (const item of L.CONSTRUCTIONS) {
  test(`${item.name}: all ${item.steps.length} steps build`, () => {
    const steps = L.stepsOf(item);
    const objects = C.build(steps);
    check(objects.length - C.BASE === steps.length, 'stopped at step ' + (objects.length - C.BASE + 1));
    console.log('        ' + item.result(objects));
  });
}

test('constructions saved by the first version are renumbered, not misread', () => {
  const converted = C.fromVersion1({ steps: [{ k: 1, r: [0, 2], i: 0 }, { k: 1, r: [1, 3], i: 0 }, { k: 'i', r: [8, 9] }, { k: 4, r: [10, 4], i: 0 }], stepCount: 3 });
  check(converted.steps.length === 4 && converted.count === 3, 'all four steps carry over');
  const objects = C.build(converted.steps);
  check(Math.abs(objects[10].x - 0.5) < 1e-9 && Math.abs(objects[10].y - 0.5) < 1e-9, 'same crossing point');
  /* a crease along an edge was allowed then: here it is just the edge, and later steps follow */
  const edged = C.fromVersion1({ steps: [{ k: 1, r: [0, 1], i: 0 }, { k: 2, r: [0, 2], i: 0 }, { k: 'i', r: [9, 8] }], stepCount: 3 });
  check(edged.steps.length === 2 && edged.count === 2 && edged.steps[1].r.join() === '8,4', 'edge crease folded into the edge: ' + JSON.stringify(edged));
  check(C.fromVersion1(null).steps.length === 0 && C.fromVersion1({ steps: [null, 5] }).steps.length === 0, 'junk gives nothing');
});

test('classic results are exact', () => {
  const built = id => C.build(L.stepsOf(L.CONSTRUCTIONS.find(c => c.id === id)));
  const at = (o, n) => o[C.BASE + n];
  let o = built('thirds');
  check(Math.abs(at(o, 5).c / at(o, 5).a - 1 / 3) < 1e-12, 'thirds');
  o = built('golden');
  check(Math.abs((1 - at(o, 8).y) / at(o, 8).y - (1 + Math.sqrt(5)) / 2) < 1e-9, 'golden');
  o = built('trisect');
  check(Math.abs(C.rayAngle(at(o, 9)) - 20) < 1e-9 && Math.abs(C.rayAngle(at(o, 10)) - 40) < 1e-9, 'trisect');
  o = built('cube');
  check(Math.abs((1 - at(o, 11).y) / at(o, 11).y - Math.cbrt(2)) < 1e-9, 'cube root');
});

console.log('\nFree folding');

/* The rules a real sheet obeys when it lies flat. */
function physicalFaults(state) {
  const faults = [];
  const fsx = state.facets;
  const total = fsx.reduce((t, f) => t + G.area(f.shape), 0);
  if (Math.abs(total - G.area(state.sheet.poly)) > 1e-6) faults.push('area changed to ' + total);
  const joins = P.creases(state).map(c => {
    const p = G.apply(fsx[c.i].T, c.p);
    const q = G.apply(fsx[c.i].T, c.q);
    if (G.distance(p, G.apply(fsx[c.j].T, c.p)) > 1e-6 || G.distance(q, G.apply(fsx[c.j].T, c.q)) > 1e-6) faults.push('paper torn');
    const line = G.lineThrough(p, q);
    const side = f => Math.sign(G.signedDistance(line, G.centroid(f.shape)));
    return { ...c, p, q, line, si: side(fsx[c.i]), sj: side(fsx[c.j]) };
  });
  const EPSILON = 2e-5;
  const inside = (f, p) => G.containsPoint(f.shape, p, -EPSILON / 4);
  /* no layer passes through a crease or a seam */
  for (const c of joins) {
    const lo = Math.min(c.i, c.j);
    const hi = Math.max(c.i, c.j);
    for (const t of [0.13, 0.37, 0.5, 0.71, 0.89]) {
      const m = [c.p[0] + t * (c.q[0] - c.p[0]), c.p[1] + t * (c.q[1] - c.p[1])];
      const sides = [1, -1].map(s => [m[0] + s * EPSILON * c.line.a, m[1] + s * EPSILON * c.line.b]);
      for (let k = lo + 1; k < hi; k++) {
        if (inside(fsx[k], sides[0]) && inside(fsx[k], sides[1])) faults.push(`layer ${k} passes through the join ${lo}–${hi} (${c.type})`);
      }
    }
  }
  /* creases on the same stretch must nest, and seams must keep their order */
  for (let x = 0; x < joins.length; x++) {
    for (let y = x + 1; y < joins.length; y++) {
      const c = joins[x];
      const d = joins[y];
      if (new Set([c.i, c.j, d.i, d.j]).size < 4) continue;
      if (!G.sharedSegments([c.p, c.q], [d.p, d.q]).length) continue;
      const dsi = Math.sign(G.signedDistance(c.line, G.centroid(fsx[d.i].shape)));
      const dsj = Math.sign(G.signedDistance(c.line, G.centroid(fsx[d.j].shape)));
      const cFolded = c.si === c.sj;
      const dFolded = dsi === dsj;
      const within = (k, a, b) => k > Math.min(a, b) && k < Math.max(a, b);
      if (cFolded && dFolded && c.si === dsi) {
        if (within(d.i, c.i, c.j) !== within(d.j, c.i, c.j)) faults.push('two creases interleave');
      } else if (!cFolded && !dFolded) {
        const [da, db] = dsi === c.si ? [d.i, d.j] : [d.j, d.i];
        if (Math.sign(c.i - da) !== Math.sign(c.j - db)) faults.push('two seams cross');
      }
    }
  }
  return faults;
}

const SHEET = P.fresh();

test('a fold line that misses the paper is not a fold', () => {
  /* drag from far beyond one side so the whole square is on the moving side */
  for (const who of ['all', 'flap']) {
    for (const mode of ['v', 'm']) {
      check(!P.planFold(SHEET, [0, 0.5], [3, 0.5], mode, who).ok, 'whole sheet flipped');
      check(!P.planFold(SHEET, [-1, 0.5], [-0.4, 0.5], mode, who).ok, 'folded thin air');
      check(!P.planFold(SHEET, [1, 1], [1.5, 1.5], mode, who).ok, 'line only clips beyond the corner');
      check(!P.planFold(SHEET, [0, 0], [2, 2], mode, who).ok, 'line touches one corner only');
    }
  }
  check(P.planFold(SHEET, [0, 0], [1, 1]).ok, 'a real fold was rejected');
});

test('one-flap folds the top layer only (valley) or the bottom layer only (mountain)', () => {
  const half = P.applyOp(SHEET, { t: 'f', g: [0, 0], c: [1, 1], m: 'v', w: 'all' });
  for (const [mode, expected] of [['v', 'top'], ['m', 'bottom']]) {
    const plan = P.planFold(half, [1, 1], [0.5, 0.5], mode, 'flap');
    check(plan.ok && plan.lifted.length === 1, 'moved ' + (plan.lifted || []).length + ' layers');
    const wasTop = !P.faceUp(plan.lifted[0]);
    check(wasTop === (expected === 'top'), 'wrong layer');
  }
  check(P.planFold(half, [1, 1], [0.5, 0.5], 'v', 'all').lifted.length === 2, 'all layers should move both');
});

test('mountain and valley are recorded correctly in the crease pattern', () => {
  for (const [mode, type] of [['v', 'V'], ['m', 'M']]) {
    const s = P.applyOp(SHEET, { t: 'f', g: [0, 0], c: [1, 1], m: mode, w: 'all' });
    check(P.creases(s).every(c => c.type === type), 'expected ' + type);
    const turned = P.applyOp(s, { t: 'o' });
    check(P.creases(turned).every(c => c.type === type), 'turning over must not change the sheet’s creases');
  }
});

test('unfolding returns a flat sheet that remembers its creases', () => {
  const r = P.replay([{ t: 'f', g: [0, 0], c: [1, 1], m: 'v', w: 'all' }, { t: 'u' }]);
  const last = r.states[2];
  check(P.isFlat(last) && P.thickness(last) === 1, 'not flat');
  const memory = P.pattern(r.states, 2);
  check(memory.length === 1 && memory[0].type === 'V' && !memory[0].now, 'crease forgotten');
});

test('2,500 random folding sequences never tear the paper or push it through itself', () => {
  let folds = 0;
  for (let run = 0; run < 2500; run++) {
    let state = P.fresh();
    const history = [];
    for (let n = 0; n < 7 && state.facets.length < 90; n++) {
      let op;
      const dice = random();
      if (dice < 0.04) op = { t: 'u' };
      else if (dice < 0.08) op = { t: 'o' };
      else if (dice < 0.11) op = { t: 'r' };
      else {
        const marks = P.landmarks(state);
        const g = marks[Math.floor(random() * marks.length)];
        const box = P.extent(state);
        const c = random() < 0.55
          ? marks[Math.floor(random() * marks.length)]
          : [box.x0 - 0.15 + random() * (box.x1 - box.x0 + 0.3), box.y0 - 0.15 + random() * (box.y1 - box.y0 + 0.3)];
        op = { t: 'f', g, c, m: random() < 0.6 ? 'v' : 'm', w: random() < 0.55 ? 'flap' : 'all' };
      }
      const next = P.applyOp(state, op);
      if (!next) continue;
      state = next;
      history.push(op);
      folds++;
      const faults = physicalFaults(state);
      check(!faults.length, `${faults[0]}\n        ops: ${JSON.stringify(history)}`);
    }
  }
  check(folds > 8000, 'too few folds exercised: ' + folds);
  console.log(`        ${folds} operations checked`);
});

for (const model of L.MODELS) {
  test(`${model.name}: all ${model.ops.length} moves fold, and the result is physically sound`, () => {
    const r = P.replay(L.opsOf(model));
    check(r.ops.length === model.ops.length, 'stopped at move ' + (r.ops.length + 1));
    r.states.forEach((s, i) => { const f = physicalFaults(s); check(!f.length, `after move ${i}: ${f[0]}`); });
    console.log(`        ${r.states.at(-1).facets.length} facets, ${P.thickness(r.states.at(-1))} layers at the thickest point`);
  });
}

test('damaged saved folds keep their good beginning', () => {
  const good = { t: 'f', g: [0, 0], c: [1, 1], m: 'v', w: 'all' };
  const bad = [{ t: 'z' }, { t: 'f' }, { t: 'f', g: [0, 'a'], c: [1, 1], m: 'v', w: 'all' }, { ...good, m: 'x' }, { ...good, c: [1e9, 0] }, null, 3];
  for (const b of bad) check(P.replay([good, b, good]).ops.length === 1, 'not truncated: ' + JSON.stringify(b));
  for (const junk of [null, 'x', 4, {}]) check(P.replay(junk).ops.length === 0, 'junk accepted');
});


console.log('\nSheets, and the plane beyond them');

test('every preset is a convex counter-clockwise polygon with named corners and edges', () => {
  for (const preset of S.PRESETS) {
    const sheet = S.make({ id: preset.id });
    check(sheet.n >= 3 && sheet.n <= 8, preset.id + ' corner count');
    check(G.signedArea(sheet.poly) > 0, preset.id + ' is not counter-clockwise');
    check(S.checkCorners(sheet.poly).ok, preset.id + ' fails its own convexity check');
    check(sheet.objects.length === 2 * sheet.n && sheet.base === 2 * sheet.n, preset.id + ' base');
    check(sheet.corners.map(c => c.name).join('') === 'ABCDEFGH'.slice(0, sheet.n), preset.id + ' corner names');
    for (const corner of sheet.corners) check(sheet.contains([corner.x, corner.y]), preset.id + ' corner off its own sheet');
    for (const [i, e] of sheet.edges.entries()) {
      const a = sheet.poly[i];
      const b = sheet.poly[(i + 1) % sheet.n];
      check(Math.abs(G.signedDistance(e, a)) < 1e-9 && Math.abs(G.signedDistance(e, b)) < 1e-9, preset.id + ' edge ' + i + ' misses its corners');
    }
    check(sheet.contains(G.centroid(sheet.poly)) && !sheet.contains([sheet.box.x1 + 0.2, sheet.centre[1]]), preset.id + ' contains');
  }
  const sq = S.SQUARE;
  check(sq.edges.map(e => `${e.a},${e.b},${e.c}`).join(' ') === '0,1,0 1,0,1 0,1,1 1,0,0', 'the square keeps its old edge directions');
});

test('typed corners: good ones are kept, dents, crossings, lines and junk are refused', () => {
  const ok = S.parseCorners('0,0; 2,0\n2,1; 1/2, 1.5; 0 1');
  check(ok.ok && ok.pts.length === 5 && G.signedArea(ok.pts) > 0, 'a good pentagon was refused');
  check(S.parseCorners('0,1; 1,1; 1,0; 0,0').ok && G.signedArea(S.parseCorners('0,1; 1,1; 1,0; 0,0').pts) > 0, 'clockwise corners are turned round');
  check(S.parseCorners('0,0; 1,0; 2,0; 1,1').pts.length === 3, 'a corner in the middle of a side is not a corner');
  for (const bad of ['0,0; 1,0', '0,0; 1,0; 2,0', '0,0; 1,0; 0.4,0.3; 1,1; 0,1', '0,0; 1,1; 1,0; 0,1', 'a,b; 1,2; 3,4',
    '0,0; 1,0; 1,1; 0,1; 5,5', '0,0; 0.01,0; 0,0.01', '0,0; 99,0; 0,1', '0,0, 1; 1,0; 1,1', '']) {
    check(!S.parseCorners(bad).ok, 'accepted: ' + bad);
  }
  /* a five-pointed star drawn in one stroke winds twice round */
  const star = [0, 1, 2, 3, 4].map(k => { const a = Math.PI / 2 + k * 4 * Math.PI / 5; return [Math.cos(a), Math.sin(a)]; });
  check(!S.checkCorners(star).ok, 'a pentagram was accepted');
  check(S.parseCorners('1+2, 3').ok === false, 'only plain numbers and fractions');
});

test('saved sheet specs are cleaned: junk becomes the square, custom corners are re-checked', () => {
  for (const junk of [null, 5, 'hexagon', {}, { id: 'nonsense' }, { id: 'custom' }, { id: 'custom', pts: [[0, 0], [1, 1]] }]) {
    check(S.sanitizeSpec(junk).id === 'square', 'not the square: ' + JSON.stringify(junk));
  }
  check(S.sanitizeSpec({ id: 'hexagon', extra: 1 }).id === 'hexagon' && !('extra' in S.sanitizeSpec({ id: 'hexagon', extra: 1 })), 'preset');
  const custom = S.sanitizeSpec({ id: 'custom', pts: [[0, 0], [2, 0], [0, 1]] });
  check(custom.id === 'custom' && S.make(custom).n === 3 && S.make(custom) === S.make({ id: 'custom', pts: [[0, 0], [2, 0], [0, 1]] }), 'custom');
  check(S.sameSpec({ id: 'x' }, { id: 'square' }), 'sameSpec');
});

test('clipping a line to a polygon agrees with the square’s own clip, and works for any winding', () => {
  const box = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (let n = 0; n < 2000; n++) {
    const L = randomLine();
    L.c += (random() - 0.5) * 2;
    const a = G.clipLineToSquare(L);
    const b = G.clipLineToPolygon(L, box);
    const c = G.clipLineToPolygon(L, box.slice().reverse());
    check(Boolean(a) === Boolean(b) && Boolean(a) === Boolean(c), 'disagree about whether it crosses');
    if (a) {
      const same = (u, v) => (G.distance(u[0], v[0]) < 1e-9 && G.distance(u[1], v[1]) < 1e-9) || (G.distance(u[0], v[1]) < 1e-9 && G.distance(u[1], v[0]) < 1e-9);
      check(same(a, b) && same(a, c), 'different segments');
    }
  }
  const hex = S.make({ id: 'hexagon' });
  for (let n = 0; n < 500; n++) {
    const L = G.lineThrough([random() * 2 - 0.5, random() * 2 - 0.5], [random() * 2 - 0.5, random() * 2 - 0.5]);
    const seg = hex.clip(L);
    if (!seg) continue;
    for (const t of [0, 0.25, 0.5, 1]) {
      const p = [seg[0][0] + t * (seg[1][0] - seg[0][0]), seg[0][1] + t * (seg[1][1] - seg[0][1])];
      check(hex.contains(p, 1e-6) && Math.abs(G.signedDistance(L, p)) < 1e-9, 'a clipped point is off the sheet or off the line');
    }
  }
});

test('on the square, folds that stay on the paper come first and keep their old order', () => {
  /* the first version's filter, written out again */
  const oldList = (k, inputs) => A.solve(k, inputs)
    .filter(L => L && Number.isFinite(L.a + L.b + L.c))
    .filter(L => G.clipLineToSquare(L) && !A.SHEET_EDGES.some(E => G.sameLine(L, E)))
    .filter(L => A.LIST[k - 1].moves.every(j => G.insideSquare(G.reflect(L, [inputs[j].x, inputs[j].y]))))
    .filter((L, i, all) => all.findIndex(M => G.sameLine(L, M)) === i);
  let beyond = 0;
  let compared = 0;
  for (let k = 1; k <= 7; k++) {
    for (let n = 0; n < 500; n++) {
      const inputs = [...A.LIST[k - 1].slots].map(c => (c === 'p' ? randomPoint() : randomLine()));
      const before = oldList(k, inputs);
      const now = A.validFolds(k, inputs);
      check(now.length >= before.length, 'lost a fold');
      before.forEach((L, i) => check(G.sameLine(L, now[i]) && !now[i].beyond, `axiom ${k}: solution ${i} moved`));
      now.slice(before.length).forEach(L => { check(L.beyond === true, 'an extra fold is not marked beyond'); beyond++; });
      compared += before.length;
    }
  }
  check(compared > 500 && beyond > 100, `too little exercised: ${compared} old, ${beyond} beyond`);
  console.log(`        ${compared} old folds in their old places, ${beyond} new ones beyond the paper`);
});

test('beyond-the-paper folds really do what they claim, wherever the inputs lie nearby', () => {
  const sheets = ['square', 'a4', 'triangle', 'hexagon'].map(id => S.make({ id }));
  let seen = 0;
  for (const sheet of sheets) {
    const m = Math.max(sheet.width, sheet.height);
    const near = { x0: sheet.box.x0 - m, x1: sheet.box.x1 + m, y0: sheet.box.y0 - m, y1: sheet.box.y1 + m };
    const wide = () => random() * (near.x1 - near.x0) + near.x0;
    for (let k = 1; k <= 7; k++) {
      for (let n = 0; n < 300; n++) {
        const inputs = [...A.LIST[k - 1].slots].map(c => (c === 'p'
          ? { t: 'p', x: wide(), y: random() * (near.y1 - near.y0) + near.y0 }
          : { t: 'l', ...G.lineThrough([wide(), wide()], [wide(), wide()]) }));
        for (const L of A.validFolds(k, inputs, sheet)) {
          check(sheet.clip(L), 'a fold that misses the paper was offered');
          check(!sheet.isEdge(L), 'an edge was offered as a crease');
          const lands = A.LIST[k - 1].moves.map(j => G.reflect(L, [inputs[j].x, inputs[j].y]));
          check(lands.every(p => sheet.inReach(p)), 'a moved point ran off to infinity');
          check(Boolean(L.beyond) === !lands.every(p => sheet.contains(p)), 'beyond flag is wrong');
          seen += L.beyond ? 1 : 0;
        }
      }
    }
  }
  check(seen > 200, 'too few beyond folds seen: ' + seen);
});

test('a point can be folded onto a point outside the square', () => {
  const steps = [{ k: 'p', x: 1.6, y: 0.5, r: [] }, { k: 2, r: [1, 8], i: 0 }];
  const objects = C.build(steps);
  check(objects.length - C.BASE === 2, 'the construction stopped at step ' + (objects.length - C.BASE + 1));
  const L = objects[C.BASE + 1];
  check(L.t === 'l' && G.distance(G.reflect(L, [1, 0]), [1.6, 0.5]) < 1e-9, 'B did not land on the outside point');
  check(G.clipLineToSquare(L), 'the crease does not cross the paper');
  check(C.foldsFor(objects.slice(0, C.BASE + 1), 2, [1, 8])[0].beyond === true, 'the option should say it lands beyond the paper');
});

test('points and crossings outside the square: allowed anywhere sensible, refused only if absurd', () => {
  for (const [x, y] of [[-0.9, 1.9], [2.1, 0.5], [0.5, -1.2], [10, 10], [-40, 25]]) {
    check(C.build([{ k: 'p', x, y, r: [] }]).length === C.BASE + 1, `(${x}, ${y}) should be allowed`);
  }
  for (const [x, y] of [[NaN, 0], [0, Infinity], [1e9, 0]]) {
    check(C.build([{ k: 'p', x, y, r: [] }]).length === C.BASE, `(${x}, ${y}) should be refused`);
  }
  /* two creases that meet far beyond the old one-sheet-width limit */
  const far = C.build([{ k: 'p', x: 1, y: 0.3, r: [] }, { k: 'p', x: 1, y: 0.9, r: [] }, { k: 1, r: [0, 8], i: 0 }, { k: 1, r: [3, 9], i: 0 }]);
  check(far.length === C.BASE + 4, 'two shallow creases');
  check(C.crossings(far).some(c => Math.abs(c.x - 2.5) < 1e-9 && Math.abs(c.y - 0.75) < 1e-9), 'a crossing far beyond the paper is not offered');
  /* two lines meet outside the paper: that crossing can be marked */
  const slants = C.build([{ k: 'p', x: 1, y: 0.3, r: [] }, { k: 'p', x: 1, y: 0.7, r: [] }, { k: 1, r: [0, 8], i: 0 }, { k: 1, r: [3, 9], i: 0 }]);
  check(slants.length === C.BASE + 4, 'two slanting creases');
  const xs = C.crossings(slants);
  check(xs.some(c => Math.abs(c.x - 5 / 3) < 1e-9 && Math.abs(c.y - 0.5) < 1e-9), 'a crossing beyond the paper is not offered');
  const marked = C.build([...[{ k: 'p', x: 1, y: 0.3, r: [] }, { k: 'p', x: 1, y: 0.7, r: [] }, { k: 1, r: [0, 8], i: 0 }, { k: 1, r: [3, 9], i: 0 }], { k: 'i', r: [10, 11] }]);
  check(marked.length === C.BASE + 5 && marked[C.BASE + 4].x > 1.6, 'that crossing can be marked as a point');
  check(C.build([{ k: 'i', r: [4, 6] }]).length === C.BASE, 'parallel lines have no crossing');
});

for (const preset of S.PRESETS) {
  test(`${preset.name}: build, fold, sanitize and replay on it`, () => {
    const sheet = S.make({ id: preset.id });
    const first = { k: 2, r: [0, sheet.across], i: 0 };
    const objects = C.build([first], sheet);
    check(objects.length === sheet.base + 1, 'the first fold (A onto corner ' + sheet.corners[sheet.across].name + ') was refused');
    check(!objects[sheet.base].beyond && sheet.clip(objects[sheet.base]), 'it should lie on the paper');
    check(C.sanitize({ steps: [first, first], count: 2 }, sheet).steps.length === 2, 'sanitize');
    check(C.describe(objects, [first], 0, sheet).title === 'Crease ℓ₁', 'describe');
    check(C.build([{ k: 'p', x: sheet.centre[0], y: sheet.centre[1], r: [] }], sheet)[sheet.base].name === 'ABCDEFGH'.charAt(sheet.n) || sheet.n >= 8, 'points are lettered after the corners');
    /* the same on a table */
    const state = P.fresh(sheet);
    check(P.isFresh(state) && state.sheet === sheet, 'fresh');
    const g = [sheet.corners[0].x, sheet.corners[0].y];
    const c = [sheet.corners[sheet.across].x, sheet.corners[sheet.across].y];
    const next = P.applyOp(state, { t: 'f', g, c, m: 'v', w: 'all' });
    check(next && next.sheet === sheet && Math.abs(next.facets.reduce((t, f) => t + G.area(f.shape), 0) - G.area(sheet.poly)) < 1e-9, 'fold on its own paper');
    const turned = P.applyOp(next, { t: 'o' });
    const rotated = P.applyOp(next, { t: 'r' });
    check(turned.sheet === sheet && rotated.sheet === sheet, 'sheet lost on turn or rotate');
  });
}

test('turning over keeps the sheet where it was; rotating spins it about its own centre', () => {
  for (const id of ['square', 'a4', 'triangle', 'hexagon']) {
    const sheet = S.make({ id });
    const state = P.fresh(sheet);
    const centre = sheet.centre;
    const turned = P.applyOp(state, { t: 'o' });
    const box = P.extent(turned);
    check(Math.abs((box.x0 + box.x1) / 2 - centre[0]) < 1e-9 && Math.abs((box.y0 + box.y1) / 2 - centre[1]) < 1e-9, id + ': turned sheet moved');
    check(!P.faceUp(turned.facets[0]), id + ': not turned over');
    const rotated = P.applyOp(state, { t: 'r' });
    for (const [i, p] of sheet.poly.entries()) {
      const q = rotated.facets[0].shape[i];
      check(Math.abs(G.distance(p, centre) - G.distance(q, centre)) < 1e-9, id + ': rotation is not about the centre');
    }
  }
});

test('a new sheet can be another shape, and undoing it brings the old one back', () => {
  const r = P.replay([
    { t: 'f', g: [0, 0], c: [1, 1], m: 'v', w: 'all' },
    { t: 'n', s: { id: 'hexagon' } },
    { t: 'f', g: S.make({ id: 'hexagon' }).poly[0], c: S.make({ id: 'hexagon' }).poly[3], m: 'v', w: 'all' },
    { t: 'n' }
  ]);
  check(r.ops.length === 4, 'stopped at op ' + (r.ops.length + 1));
  check(r.states[0].sheet.id === 'square' && r.states[1].sheet.id === 'square', 'the first sheet is square');
  check(r.states[2].sheet.id === 'hexagon' && P.isFresh(r.states[2]), 'a hexagon after the new sheet');
  check(r.states[4].sheet.id === 'hexagon' && P.isFresh(r.states[4]), 'new sheet keeps the shape');
  check(P.applyOp(r.states[4], { t: 'n' }) === null, 'a fresh sheet of the same shape is not new');
  check(P.applyOp(r.states[4], { t: 'n', s: { id: 'square' } }).sheet.id === 'square', 'but a different shape is');
  check(P.applyOp(P.fresh(), { t: 'n', s: { id: 'square' } }) === null, 'fresh square onto square changes nothing');
  check(P.cleanOp({ t: 'n', s: { id: 'nonsense' } }).s.id === 'square', 'junk shape becomes square');
  check(JSON.stringify(P.cleanOp({ t: 'n' })) === '{"t":"n"}', 'plain new sheet');
  check(P.replay([{ t: 'n', s: { id: 'custom', pts: [[0, 0], [1, 1]] } }]).states[1] === undefined || P.replay([{ t: 'n', s: { id: 'custom', pts: [[0, 0], [1, 1]] } }]).states[1].sheet.id === 'square', 'bad custom corners');
});

test('1,500 random folding runs on every other sheet never tear the paper', () => {
  let folds = 0;
  for (const id of ['a4', 'golden', 'half', 'triangle', 'pentagon', 'hexagon', 'octagon']) {
    const sheet = S.make({ id });
    for (let run = 0; run < 215; run++) {
      let state = P.fresh(sheet);
      const history = [];
      for (let n = 0; n < 6 && state.facets.length < 90; n++) {
        let op;
        const dice = random();
        if (dice < 0.05) op = { t: 'u' };
        else if (dice < 0.1) op = { t: 'o' };
        else if (dice < 0.13) op = { t: 'r' };
        else {
          const marks = P.landmarks(state);
          const g = marks[Math.floor(random() * marks.length)];
          const box = P.extent(state);
          const c = random() < 0.55
            ? marks[Math.floor(random() * marks.length)]
            : [box.x0 - 0.3 + random() * (box.x1 - box.x0 + 0.6), box.y0 - 0.3 + random() * (box.y1 - box.y0 + 0.6)];
          op = { t: 'f', g, c, m: random() < 0.6 ? 'v' : 'm', w: random() < 0.55 ? 'flap' : 'all' };
        }
        const next = P.applyOp(state, op);
        if (!next) continue;
        state = next;
        history.push(op);
        folds++;
        const faults = physicalFaults(state);
        check(!faults.length, `${id}: ${faults[0]}\n        ops: ${JSON.stringify(history)}`);
      }
    }
  }
  check(folds > 4000, 'too few folds exercised: ' + folds);
  console.log(`        ${folds} operations checked`);
});

test('the classics and models are still written for the square, and still work from a saved sheet', () => {
  check(C.build(L.stepsOf(L.CONSTRUCTIONS[0]), S.SQUARE).length === C.BASE + 6, 'a classic on the explicit square');
  check(C.sanitize({ steps: L.stepsOf(L.CONSTRUCTIONS[0]), count: 6 }, S.SQUARE).dropped === 0, 'sanitize a classic');
});

const themeFile = path.join(__dirname, 'theme.css');
if (fs.existsSync(themeFile)) {
  console.log('\nColour contrast');
  const css = fs.readFileSync(themeFile, 'utf8');
  const block = selector => {
    const start = css.indexOf(selector);
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
    return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map(m => [m[1], m[2]]));
  };
  const light = block(':root {');
  const dark = { ...light, ...block(':root[data-theme="dark"] {') };
  const luminance = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const pairs = [
    ['ink', 'panel', 4.5], ['ink-soft', 'panel', 4.5], ['ink-soft', 'wash', 4.5], ['accent', 'panel', 4.5], ['accent', 'wash', 4.5],
    ['on-accent', 'accent', 4.5], ['on-cta', 'cta', 4.5], ['on-strong', 'strong', 4.5],
    ['chrome-ink', 'chrome', 4.5], ['chrome-soft', 'chrome', 4.5], ['chrome-hot', 'chrome', 3], ['cta', 'chrome', 3],
    ['bench-ink', 'bench', 4.5], ['bench-soft', 'bench', 4.5], ['paper', 'bench', 3],
    ['paper-ink', 'paper', 4.5], ['paper-soft', 'paper', 4.5], ['crease', 'paper', 4.5], ['fold', 'paper', 4.5],
    ['mountain', 'paper', 4.5], ['valley', 'paper', 4.5], ['line', 'panel', 3], ['focus', 'panel', 3],
    ['kami-shu', 'bench', 3], ['kami-yamabuki', 'bench', 3], ['kami-matcha', 'bench', 3], ['kami-sakura', 'bench', 3], ['kami-sora', 'bench', 3]
  ];
  for (const [name, theme] of [['light', light], ['dark', dark]]) {
    test(`${name} theme: ${pairs.length} colour pairs meet their contrast minimum`, () => {
      const low = pairs.filter(([f, b, min]) => !theme[f] || !theme[b] || ratio(theme[f], theme[b]) < min)
        .map(([f, b, min]) => `${f} on ${b}: ${theme[f] && theme[b] ? ratio(theme[f], theme[b]).toFixed(2) : 'missing'} < ${min}`);
      check(!low.length, low.join('; '));
    });
  }
}

console.log(`\n${passed} passed, ${failures.length} failed\n`);
process.exitCode = failures.length ? 1 : 0;
