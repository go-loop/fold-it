/* checks.js: the rules a real sheet obeys when it lies flat. Shared by tests.js and stress.js (Node only). */
'use strict';

for (const f of ['geometry', 'sheet', 'axioms', 'construction', 'paper']) require(`./${f}.js`);
const { geometry: G, paper: P } = globalThis.SF;

/* Returns a list of what is wrong with a folded state: tearing, lost area, layers passing through a
   crease or a seam, creases that interleave. An empty list means it could exist in paper. */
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

/* Smaller things that must always hold of any state. */
function stateFaults(state) {
  const faults = [];
  for (const f of state.facets) {
    const det = G.determinant(f.T);
    if (Math.abs(Math.abs(det) - 1) > 1e-7) faults.push('motion is not rigid, det=' + det);
    if (!f.poly.every(p => p.every(Number.isFinite)) || !f.shape.every(p => p.every(Number.isFinite))) faults.push('non-finite coordinates');
    f.poly.forEach((p, i) => { if (G.distance(G.apply(f.T, p), f.shape[i]) > 1e-6) faults.push('shape disagrees with its motion'); });
    if (G.area(f.shape) < 1e-10) faults.push('a degenerate sliver facet');
  }
  return faults;
}

module.exports = { physicalFaults, stateFaults };
