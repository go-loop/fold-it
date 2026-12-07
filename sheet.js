/* sheet.js: the paper you start from.

   A sheet is a convex polygon, up to eight corners. The unit square is the default and
   the one every classic is written for. Other shapes come from a short list of presets
   or from corners you type in.

   Points and folded images may lie anywhere on the plane around the sheet. The "reach"
   below is not a rule for the person folding: it is a bound far beyond anything you can
   draw, kept only so that arithmetic on near-parallel lines cannot run away.
   No DOM access, so this runs in tests.js too. */
(function (SF) {
  'use strict';

  const G = SF.geometry;

  const MAX_CORNERS = 8;
  const MIN_AREA = 0.02;
  const MIN_SIDE = 0.05;
  const MAX_COORDINATE = 6;
  const NAMES = 'ABCDEFGH';
  const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉';
  const sub = n => String(n).replace(/\d/g, d => SUBSCRIPTS[d]);

  const SQUARE_POLY = [[0, 0], [1, 0], [1, 1], [0, 1]];
  /* The square keeps the edge directions the first version gave it, so that every saved
     construction (which numbers its solutions by them) keeps its meaning. */
  const SQUARE_EDGES = [{ a: 0, b: 1, c: 0 }, { a: 1, b: 0, c: 1 }, { a: 0, b: 1, c: 1 }, { a: 1, b: 0, c: 0 }];

  const regular = n => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const angle = -Math.PI / 2 - Math.PI / n + (2 * Math.PI * k) / n;
      out.push([0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle)]);
    }
    return out;
  };

  const PHI = (1 + Math.sqrt(5)) / 2;
  const PRESETS = [
    { id: 'square', name: 'Square', size: '1 × 1', poly: () => SQUARE_POLY },
    { id: 'a4', name: 'A-series rectangle', size: '1 × √2', poly: () => [[0, 0], [1, 0], [1, Math.SQRT2], [0, Math.SQRT2]] },
    { id: 'golden', name: 'Golden rectangle', size: '1 × φ', poly: () => [[0, 0], [1, 0], [1, PHI], [0, PHI]] },
    { id: 'half', name: 'Half a square', size: 'right triangle, legs 1', poly: () => [[0, 0], [1, 0], [0, 1]] },
    { id: 'triangle', name: 'Equilateral triangle', size: 'side 1', poly: () => [[0, 0], [1, 0], [0.5, Math.sqrt(3) / 2]] },
    { id: 'pentagon', name: 'Regular pentagon', size: 'five equal sides', poly: () => regular(5) },
    { id: 'hexagon', name: 'Regular hexagon', size: 'six equal sides', poly: () => regular(6) },
    { id: 'octagon', name: 'Regular octagon', size: 'eight equal sides', poly: () => regular(8) }
  ];
  const CUSTOM = { id: 'custom', name: 'Your own corners', size: '3 to 8 corners' };

  const round = v => Math.round(v * 1e6) / 1e6;

  /* ---------- reading typed corners ---------- */
  function parseNumber(text) {
    const m = String(text).trim().match(/^([+-]?\d*\.?\d+)(?:\s*\/\s*(\d*\.?\d+))?$/);
    if (!m) return NaN;
    return m[2] !== undefined ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  }

  /* Corner text: one corner per line (or separated by semicolons), "x, y" with fractions allowed. */
  function parseCorners(text) {
    const chunks = String(text).split(/[;\n]+/).map(t => t.trim()).filter(Boolean);
    const pts = [];
    for (const chunk of chunks) {
      const parts = chunk.split(/[\s,]+/).filter(Boolean);
      if (parts.length !== 2) return { ok: false, why: `“${chunk}” should be two numbers, such as 0.5, 1/3.` };
      const p = parts.map(parseNumber);
      if (!p.every(Number.isFinite)) return { ok: false, why: `“${chunk}” should be two numbers, such as 0.5, 1/3.` };
      pts.push(p);
    }
    return checkCorners(pts);
  }

  /* A convex polygon in counter-clockwise order, or the reason it is not one. */
  function checkCorners(input) {
    if (!Array.isArray(input)) return { ok: false, why: 'Give at least three corners.' };
    let pts = input.map(p => (Array.isArray(p) ? [round(Number(p[0])), round(Number(p[1]))] : [NaN, NaN]));
    if (!pts.every(p => p.every(v => Number.isFinite(v) && Math.abs(v) <= MAX_COORDINATE))) {
      return { ok: false, why: `Corners must be numbers between −${MAX_COORDINATE} and ${MAX_COORDINATE}.` };
    }
    /* repeated points and points in the middle of a side are not corners */
    pts = pts.filter((p, i) => G.distance(p, pts[(i + 1) % pts.length]) > 1e-6);
    let again = true;
    while (again && pts.length >= 3) {
      again = false;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[(i + pts.length - 1) % pts.length];
        const b = pts[i];
        const c = pts[(i + 1) % pts.length];
        const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if (Math.abs(cross) < 1e-9) {
          pts.splice(i, 1);
          again = true;
          break;
        }
      }
    }
    if (pts.length < 3) return { ok: false, why: 'Give at least three corners that do not lie in a line.' };
    if (pts.length > MAX_CORNERS) return { ok: false, why: `A sheet can have up to ${MAX_CORNERS} corners.` };
    if (G.signedArea(pts) < 0) pts.reverse();
    let turning = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const c = pts[(i + 2) % pts.length];
      const u = [b[0] - a[0], b[1] - a[1]];
      const v = [c[0] - b[0], c[1] - b[1]];
      const cross = u[0] * v[1] - u[1] * v[0];
      if (cross < -1e-9) return { ok: false, why: 'The corners must bend the same way all round, with no dents. Paper here is a convex shape.' };
      turning += Math.atan2(cross, u[0] * v[0] + u[1] * v[1]);
    }
    if (Math.abs(turning - 2 * Math.PI) > 1e-6) return { ok: false, why: 'The outline crosses itself. List the corners in order round the edge.' };
    for (let i = 0; i < pts.length; i++) {
      if (G.distance(pts[i], pts[(i + 1) % pts.length]) < MIN_SIDE) return { ok: false, why: `Every side must be at least ${MIN_SIDE} long.` };
    }
    if (G.area(pts) < MIN_AREA) return { ok: false, why: 'That sheet is too small to fold. Make it larger.' };
    return { ok: true, pts };
  }

  /* ---------- specs: the small saved description of a sheet ---------- */
  function sanitizeSpec(raw) {
    if (raw && typeof raw === 'object') {
      if (raw.id === 'custom') {
        const checked = checkCorners(raw.pts);
        if (checked.ok) return { id: 'custom', pts: checked.pts };
      } else if (PRESETS.some(p => p.id === raw.id)) return { id: raw.id };
    }
    return { id: 'square' };
  }

  const sameSpec = (a, b) => JSON.stringify(sanitizeSpec(a)) === JSON.stringify(sanitizeSpec(b));

  /* ---------- the sheet itself ---------- */
  const cache = new Map();

  function make(rawSpec) {
    const spec = sanitizeSpec(rawSpec);
    const key = JSON.stringify(spec);
    if (cache.has(key)) return cache.get(key);

    const preset = PRESETS.find(p => p.id === spec.id);
    const poly = (preset ? preset.poly() : spec.pts).map(p => p.slice());
    const n = poly.length;
    const isSquare = spec.id === 'square';
    const box = G.bounds(poly);
    const width = box.x1 - box.x0;
    const height = box.y1 - box.y0;
    const margin = Math.max(width, height) * 200;
    const reach = { x0: box.x0 - margin, y0: box.y0 - margin, x1: box.x1 + margin, y1: box.y1 + margin };
    const centre = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];

    const corners = poly.map((p, i) => Object.freeze({ t: 'p', x: p[0], y: p[1], name: NAMES[i], fixed: true }));
    const lines = isSquare
      ? SQUARE_EDGES
      : poly.map((p, i) => G.lineThrough(p, poly[(i + 1) % n]));
    const edges = lines.map((e, i) => Object.freeze({ t: 'l', a: e.a, b: e.b, c: e.c, name: 'e' + sub(i + 1), fixed: true }));
    const outline = Object.freeze(poly.map(p => Object.freeze(p)));

    const sheet = {
      spec,
      id: spec.id,
      name: preset ? preset.name : CUSTOM.name,
      size: preset ? preset.size : `${n} corners`,
      poly: outline,
      n,
      isSquare,
      box, width, height, centre, reach,
      corners, edges,
      objects: Object.freeze([...corners, ...edges]),
      base: 2 * n,
      contains: (p, t = 1e-7) => (isSquare ? G.insideSquare(p, t) : G.containsPoint(poly, p, t)),
      inReach: p => p[0] >= reach.x0 - 1e-9 && p[0] <= reach.x1 + 1e-9 && p[1] >= reach.y0 - 1e-9 && p[1] <= reach.y1 + 1e-9,
      /* the part of a line on the paper, and the part within reach */
      clip: L => (isSquare ? G.clipLineToSquare(L) : G.clipLineToPolygon(L, poly)),
      window: L => G.clipLineToPolygon(L, G.boxPolygon(reach)),
      isEdge: L => lines.some(E => G.sameLine(L, E)),
      /* the corner opposite corner A, for the first suggested fold */
      across: Math.floor(n / 2)
    };
    Object.freeze(sheet);
    cache.set(key, sheet);
    return sheet;
  }

  const SQUARE = make({ id: 'square' });

  SF.sheet = {
    PRESETS, CUSTOM, MAX_CORNERS, SQUARE, NAMES,
    make, sanitizeSpec, sameSpec, parseCorners, checkCorners, parseNumber
  };
})(globalThis.SF || (globalThis.SF = {}));
