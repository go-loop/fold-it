/* stress.js: a long random test of the folding model.  Run with:  node stress.js [runs] [seed]
   (4000 runs takes about a minute.)

   Each run takes one of the paper shapes and makes up to 14 random moves: folds from corners, edges and
   anywhere on the sheet, short drags, drags off the paper, unfold, turn over, rotate. Every fold goes
   through foldOptions, as a drag does in the app, and one of the choices it offers is made. After every
   move the paper must still be a physical sheet (checks.js), each choice must replay from its saved fold
   exactly as it was previewed, and the whole history must replay to the same sheet. */
'use strict';

for (const f of ['geometry', 'sheet', 'axioms', 'construction', 'paper', 'library']) require(`./${f}.js`);
const { geometry: G, paper: P } = globalThis.SF;
const { physicalFaults, stateFaults } = require('./checks.js');

const RUNS = Number(process.argv[2]) || 2000;
let seed = Number(process.argv[3]) || 987654321;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = list => list[Math.floor(random() * list.length)];
const SHAPES = ['square', 'a4', 'golden', 'half', 'triangle', 'pentagon', 'hexagon', 'octagon'];

const failures = new Map();
const stats = { runs: 0, moves: 0, folds: 0, rejected: 0, choices: 0, deep: 0, middle: 0, snaps: 0, maxFacets: 0, maxLayers: 0, slowest: 0 };
const note = (kind, detail, history) => {
  if (!failures.has(kind)) failures.set(kind, { n: 0, detail, history });
  failures.get(kind).n++;
};
const same = (a, b) => a.facets.length === b.facets.length &&
  a.facets.every((f, i) => f.shape.every((p, k) => G.distance(p, b.facets[i].shape[k]) < 1e-6));

function randomMove(state) {
  const dice = random();
  if (dice < 0.03) return { t: 'u' };
  if (dice < 0.06) return { t: 'o' };
  if (dice < 0.08) return { t: 'r' };
  const marks = P.landmarks(state);
  const box = P.extent(state);
  let g;
  const k = random();
  if (k < 0.5) g = pick(marks);
  else {
    const f = pick(state.facets);
    const w = [random(), random(), random()];
    const sum = w[0] + w[1] + w[2];
    const a = f.shape[0];
    const b = f.shape[Math.floor(f.shape.length / 2)];
    const c = f.shape[f.shape.length - 1];
    g = [(a[0] * w[0] + b[0] * w[1] + c[0] * w[2]) / sum, (a[1] * w[0] + b[1] * w[1] + c[1] * w[2]) / sum];
  }
  const j = random();
  let c;
  if (j < 0.45) c = pick(marks);
  else if (j < 0.6) c = [g[0] + (random() - 0.5) * 0.05, g[1] + (random() - 0.5) * 0.05];
  else c = [box.x0 - 0.3 + random() * (box.x1 - box.x0 + 0.6), box.y0 - 0.3 + random() * (box.y1 - box.y0 + 0.6)];
  return { t: 'f', g, c };
}

const started = Date.now();
for (let run = 0; run < RUNS; run++) {
  const spec = { id: pick(SHAPES) };
  const opened = P.applyOp(P.fresh(), { t: 'n', s: spec });
  let state = opened || P.fresh();
  const history = opened ? [{ t: 'n', s: spec }] : [];
  stats.runs++;
  const length = 4 + Math.floor(random() * 11);
  for (let n = 0; n < length && state.facets.length < 110; n++) {
    let op = randomMove(state);
    if (op.t === 'f') {
      const options = P.foldOptions(state, op.g, op.c);
      if (options.length) {
        const o = pick(options);
        stats.choices++;
        if (o.d) stats.deep++;
        if (o.layers > 2 && o.here > 1 && o.here < o.layers) stats.middle++;
        op = { t: 'f', g: op.g, c: op.c, m: o.m, w: o.w, ...(o.d ? { d: o.d } : {}) };
        const again = P.applyOp(state, op);
        if (!again) note('a choice cannot be replayed from its saved fold', o.label, history.concat(op));
        else if (!same(again, o.plan.next)) note('a choice replays differently from its preview', o.label, history.concat(op));
      } else op = { ...op, m: pick(['v', 'm']), w: pick(['all', 'flap']) };
      if (P.creaseTarget(state, op.g, op.c, 0.05)) stats.snaps++;
    }
    const began = performance.now();
    let next;
    try { next = P.applyOp(state, op); } catch (error) {
      note('EXCEPTION ' + error.message, (error.stack || '').split('\n').slice(0, 3).join(' | '), history.concat(op));
      continue;
    }
    stats.slowest = Math.max(stats.slowest, performance.now() - began);
    stats.moves++;
    if (!next) { stats.rejected++; continue; }
    state = next;
    history.push(op);
    if (op.t === 'f') stats.folds++;
    stats.maxFacets = Math.max(stats.maxFacets, state.facets.length);
    stats.maxLayers = Math.max(stats.maxLayers, P.thickness(state));
    const physical = physicalFaults(state);
    if (physical.length) note('NOT PHYSICAL: ' + physical[0].replace(/\d+/g, 'N'), physical[0], history.slice());
    const sane = stateFaults(state);
    if (sane.length) note('BAD STATE: ' + sane[0].replace(/[\d.e-]+/g, 'N'), sane[0], history.slice());
  }
  const replay = P.replay(history);
  if (replay.ops.length !== history.length) note('replay dropped moves', JSON.stringify(history[replay.ops.length]), history.slice());
  else if (!same(replay.states.at(-1), state)) note('replay gives a different sheet', '', history.slice());
}

console.log(`runs ${stats.runs}, moves ${stats.moves} (${stats.folds} folds, ${stats.rejected} refused), ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`choices made ${stats.choices} (${stats.deep} took several layers, ${stats.middle} a middle layer), crease snaps offered ${stats.snaps}`);
console.log(`thickest ${stats.maxLayers} layers over ${stats.maxFacets} facets, slowest move ${stats.slowest.toFixed(1)} ms`);
if (!failures.size) console.log('\nno failures');
for (const [kind, f] of failures) {
  console.log(`\nFAIL ${kind}  x${f.n}\n  ${f.detail}\n  repro: ${JSON.stringify(f.history).slice(0, 500)}`);
}
process.exitCode = failures.size ? 1 : 0;
