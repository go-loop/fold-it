/* axioms.js: the seven Huzita–Hatori axioms.
   solve(k, inputs) turns points {t:'p', x, y} and lines {t:'l', a, b, c} into fold lines. */
(function (SF) {
  'use strict';

  const G = SF.geometry;
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

  /* slots: input types in order (p point, l line).  moves: which inputs are folded onto something. */
  const LIST = [
    {
      name: 'Through two points', slots: 'pp', moves: [],
      say: n => `through ${n[0]} and ${n[1]}`,
      text: 'Given two points p₁ and p₂, there is exactly one fold that passes through both.',
      maths: 'The crease is the line p₁p₂.',
      example: [[0.2, 0.25], [0.75, 0.7]]
    },
    {
      name: 'Point onto point', slots: 'pp', moves: [0],
      say: n => `${n[0]} onto ${n[1]}`,
      text: 'Given two points p₁ and p₂, there is exactly one fold that places p₁ on p₂.',
      maths: 'The perpendicular bisector: (p₂ − p₁)·x = ½(|p₂|² − |p₁|²).',
      example: [[0.2, 0.3], [0.8, 0.65]]
    },
    {
      name: 'Line onto line', slots: 'll', moves: [],
      say: n => `${n[0]} onto ${n[1]}`,
      text: 'Given two lines ℓ₁ and ℓ₂, there is a fold that places ℓ₁ on ℓ₂. Crossing lines give two.',
      maths: 'The angle bisectors: (n₁ ∓ n₂)·x = c₁ ∓ c₂.',
      example: [[0.1, 0.15, 0.9, 0.35], [0.2, 0.9, 0.85, 0.1]]
    },
    {
      name: 'Perpendicular through a point', slots: 'pl', moves: [],
      say: n => `square to ${n[1]} through ${n[0]}`,
      text: 'Given a point p and a line ℓ, there is exactly one fold through p that is perpendicular to ℓ.',
      maths: 'The crease normal runs along ℓ, and the crease passes through p.',
      example: [[0.35, 0.6], [0.1, 0.3, 0.9, 0.2]]
    },
    {
      name: 'Point onto line, through a point', slots: 'ppl', moves: [0],
      say: n => `${n[0]} onto ${n[2]} through ${n[1]}`,
      text: 'Given points p₁, p₂ and a line ℓ, there are up to two folds through p₂ that place p₁ on ℓ.',
      maths: 'p₁′ is where the circle about p₂ through p₁ meets ℓ. The crease bisects p₁p₁′.',
      example: [[0.2, 0.3], [0.5, 0.5], [0.8, 0.05, 0.8, 0.95]]
    },
    {
      name: 'Two points onto two lines', slots: 'ppll', moves: [0, 1],
      say: n => `${n[0]} onto ${n[2]} and ${n[1]} onto ${n[3]}`,
      text: 'Given points p₁, p₂ and lines ℓ₁, ℓ₂, there are up to three folds that place p₁ on ℓ₁ and p₂ on ℓ₂ at once.',
      maths: 'A cubic equation in the slope of the crease: the common tangents of two parabolas.',
      example: [[0.15, 0.2], [0.6, 0.1], [0.17, 0.64, 0.95, 0.874], [0.442, 0.496, 0.992, 0.276]],
      prefer: { a: 0.6, b: 0.8, c: 0.6 }
    },
    {
      name: 'Point onto line, square to a line', slots: 'pll', moves: [0],
      say: n => `${n[0]} onto ${n[1]}, square to ${n[2]}`,
      text: 'Given a point p and lines ℓ₁, ℓ₂, there is one fold perpendicular to ℓ₂ that places p on ℓ₁.',
      maths: 'The crease normal n runs along ℓ₂, and p′ = p − 2(n·p − c)n lies on ℓ₁.',
      example: [[0.2, 0.6], [0.85, 0.1, 0.8, 0.9], [0.1, 0.2, 0.9, 0.3]]
    }
  ];

  /* Real roots of k0 + k1·m + k2·m² + k3·m³ on [−1, 1], double roots included. */
  function cubicRoots(k0, k1, k2, k3) {
    const f = m => k0 + m * (k1 + m * (k2 + m * k3));
    const scale = Math.abs(k0) + Math.abs(k1) + Math.abs(k2) + Math.abs(k3);
    const zero = v => Math.abs(v) <= 1e-11 * scale;
    const turning = [];
    const qa = 3 * k3, qb = 2 * k2, qc = k1;
    if (Math.abs(qa) < 1e-12 * scale) {
      if (Math.abs(qb) > 1e-12 * scale) turning.push(-qc / qb);
    } else {
      const disc = qb * qb - 4 * qa * qc;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        turning.push((-qb - s) / (2 * qa), (-qb + s) / (2 * qa));
      }
    }
    const stops = [-1, ...turning.filter(m => m > -1 && m < 1).sort((a, b) => a - b), 1];
    const roots = stops.filter(m => zero(f(m)));
    for (let i = 0; i + 1 < stops.length; i++) {
      let lo = stops[i];
      let hi = stops[i + 1];
      let flo = f(lo);
      if (zero(flo) || zero(f(hi)) || flo * f(hi) > 0) continue;
      for (let j = 0; j < 80; j++) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        if (flo * fm <= 0) hi = mid;
        else {
          lo = mid;
          flo = fm;
        }
      }
      roots.push((lo + hi) / 2);
    }
    return roots;
  }

  /* Axiom 6. With n = (x, y) the crease normal, both landing conditions combine into a
     cubic form in (x, y); its real directions are the folds. */
  function twoPointsOntoTwoLines(p, q, C, D) {
    const s1 = G.signedDistance(C, p);
    const s2 = G.signedDistance(D, q);
    const E = [p[0] - q[0], p[1] - q[1]];
    const g = [s2 * C.a - s1 * D.a, s2 * C.b - s1 * D.b];
    const x3 = 2 * (E[0] * C.a * D.a) + g[0];
    const x2y = 2 * (E[0] * C.a * D.b + E[0] * C.b * D.a + E[1] * C.a * D.a) + g[1];
    const xy2 = 2 * (E[0] * C.b * D.b + E[1] * C.a * D.b + E[1] * C.b * D.a) + g[0];
    const y3 = 2 * (E[1] * C.b * D.b) + g[1];
    if (Math.abs(x3) + Math.abs(x2y) + Math.abs(xy2) + Math.abs(y3) < 1e-9) return [];
    const normals = [
      ...cubicRoots(x3, x2y, xy2, y3).map(m => [1, m]),
      ...cubicRoots(y3, xy2, x2y, x3).map(m => [m, 1])
    ];
    const found = [];
    for (const [x, y] of normals) {
      const h = Math.hypot(x, y);
      let n = [x / h, y / h];
      if (n[1] < -1e-12 || (Math.abs(n[1]) <= 1e-12 && n[0] < 0)) n = [-n[0], -n[1]];
      const u = C.a * n[0] + C.b * n[1];
      const v = D.a * n[0] + D.b * n[1];
      let c;
      if (Math.abs(u) > 1e-7) c = n[0] * p[0] + n[1] * p[1] - s1 / (2 * u);
      else if (Math.abs(s1) < 1e-9 && Math.abs(v) > 1e-7) c = n[0] * q[0] + n[1] * q[1] - s2 / (2 * v);
      else continue;
      const L = { a: n[0], b: n[1], c };
      if (Math.abs(G.signedDistance(C, G.reflect(L, p))) > 1e-6) continue;
      if (Math.abs(G.signedDistance(D, G.reflect(L, q))) > 1e-6) continue;
      if (!found.some(M => G.sameLine(L, M, 1e-6))) found.push(L);
    }
    return found.sort((l, m) => Math.atan2(l.b, l.a) - Math.atan2(m.b, m.a) || l.c - m.c);
  }

  function solve(k, inputs) {
    const [A, B, C, D] = inputs;
    const P = o => [o.x, o.y];
    switch (k) {
      case 1: return [G.lineThrough(P(A), P(B))];
      case 2: return [G.bisector(P(A), P(B))];
      case 3: return [1, -1].map(s => G.line(A.a - s * B.a, A.b - s * B.b, A.c - s * B.c));
      case 4: return [G.line(-B.b, B.a, -B.b * A.x + B.a * A.y)];
      case 5: {
        const p = P(A), q = P(B);
        const foot = [C.a * C.c, C.b * C.c];
        const dir = [-C.b, C.a];
        const w = [foot[0] - q[0], foot[1] - q[1]];
        const radius = G.distance(p, q);
        if (radius < 1e-9) return [];
        const along = w[0] * dir[0] + w[1] * dir[1];
        const disc = along * along - (w[0] * w[0] + w[1] * w[1] - radius * radius);
        if (disc < -1e-12) return [];
        const s = Math.sqrt(Math.max(disc, 0));
        const ts = s < 1e-7 ? [-along] : [-along + s, -along - s];
        return ts.map(t => G.bisector(p, [foot[0] + t * dir[0], foot[1] + t * dir[1]]));
      }
      case 6: return twoPointsOntoTwoLines(P(A), P(B), C, D);
      case 7: {
        const n = [-C.b, C.a];
        const u = B.a * n[0] + B.b * n[1];
        if (Math.abs(u) < 1e-9) return [];
        return [{ a: n[0], b: n[1], c: n[0] * A.x + n[1] * A.y - G.signedDistance(B, P(A)) / (2 * u) }];
      }
      default: return [];
    }
  }

  const SHEET_EDGES = [{ a: 0, b: 1, c: 0 }, { a: 1, b: 0, c: 1 }, { a: 0, b: 1, c: 1 }, { a: 1, b: 0, c: 0 }];

  /* Folds you can really make: they cross the sheet and are not simply its edge. Duplicates
     are merged. Folds that put every moved point on the paper come first, in the solver's
     order, so that a construction saved earlier keeps its numbering. After them come folds
     that throw a moved point beyond the paper, still within the sheet's reach: the flap
     hangs over the edge. Those carry beyond: true. */
  function validFolds(k, inputs, sheet = SF.sheet.SQUARE) {
    const axiom = LIST[k - 1];
    if (!axiom) return [];
    const strict = [];
    const beyond = [];
    const seen = [];
    for (const L of solve(k, inputs)) {
      if (!L || !Number.isFinite(L.a + L.b + L.c)) continue;
      if (!sheet.clip(L) || sheet.isEdge(L) || seen.some(M => G.sameLine(L, M))) continue;
      const lands = axiom.moves.map(j => G.reflect(L, [inputs[j].x, inputs[j].y]));
      if (lands.every(p => sheet.contains(p))) strict.push(L);
      else if (lands.every(p => sheet.inReach(p))) beyond.push({ ...L, beyond: true });
      else continue;
      seen.push(L);
    }
    return strict.concat(beyond);
  }

  SF.axioms = { LIST, ROMAN, solve, validFolds, SHEET_EDGES };
})(globalThis.SF || (globalThis.SF = {}));
