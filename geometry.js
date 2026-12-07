/* geometry.js: lines, convex polygons and rigid motions in the plane.
   No DOM access, so the same file runs in the browser and in tests.js.

   A line is {a, b, c}: every point with a·x + b·y = c, where (a, b) is a unit normal.
   A motion is {a, b, c, d, e, f}: (x, y) → (a·x + c·y + e, b·x + d·y + f). */
(function (SF) {
  'use strict';

  const EPS = 1e-9;

  const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const signedDistance = (L, p) => L.a * p[0] + L.b * p[1] - L.c;

  function line(a, b, c) {
    const h = Math.hypot(a, b);
    return h < EPS ? null : { a: a / h, b: b / h, c: c / h };
  }

  function lineThrough(p, q) {
    if (distance(p, q) < EPS) return null;
    const a = p[1] - q[1];
    const b = q[0] - p[0];
    return line(a, b, a * p[0] + b * p[1]);
  }

  /* Perpendicular bisector of pq. p ends up on the negative side, q on the positive side. */
  function bisector(p, q) {
    const a = q[0] - p[0];
    const b = q[1] - p[1];
    if (Math.hypot(a, b) < EPS) return null;
    return line(a, b, (a * (p[0] + q[0]) + b * (p[1] + q[1])) / 2);
  }

  function reflect(L, p) {
    const d = 2 * signedDistance(L, p);
    return [p[0] - d * L.a, p[1] - d * L.b];
  }

  function intersect(l, m) {
    const d = l.a * m.b - l.b * m.a;
    if (Math.abs(d) < 1e-9) return null;
    return [(l.c * m.b - l.b * m.c) / d, (l.a * m.c - l.c * m.a) / d];
  }

  function sameLine(l, m, tolerance = 1e-7) {
    const d = l.a * m.a + l.b * m.b;
    return Math.abs(Math.abs(d) - 1) < 1e-9 && Math.abs(l.c - Math.sign(d) * m.c) < tolerance;
  }

  const insideSquare = (p, t = 1e-7) => p[0] > -t && p[0] < 1 + t && p[1] > -t && p[1] < 1 + t;

  /* The segment of a line that lies on the unit square, or null. */
  function clipLineToSquare(L) {
    const fx = L.a * L.c;
    const fy = L.b * L.c;
    const dx = -L.b;
    const dy = L.a;
    let lo = -Infinity;
    let hi = Infinity;
    for (const [f, d] of [[fx, dx], [fy, dy]]) {
      if (Math.abs(d) < 1e-12) {
        if (f < -1e-9 || f > 1 + 1e-9) return null;
      } else {
        const u = -f / d;
        const v = (1 - f) / d;
        lo = Math.max(lo, Math.min(u, v));
        hi = Math.min(hi, Math.max(u, v));
      }
    }
    return hi - lo > 1e-7 ? [[fx + dx * lo, fy + dy * lo], [fx + dx * hi, fy + dy * hi]] : null;
  }

  /* The segment of a line that lies on a convex polygon (either winding), or null. */
  function clipLineToPolygon(L, poly) {
    const turn = Math.sign(signedArea(poly)) || 1;
    const fx = L.a * L.c;
    const fy = L.b * L.c;
    const dx = -L.b;
    const dy = L.a;
    let lo = -Infinity;
    let hi = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const len = distance(p, q);
      if (len < EPS) continue;
      /* inward distance of the point foot + t·dir from this edge: s0 + t·s1 ≥ 0 */
      const nx = (-(q[1] - p[1]) / len) * turn;
      const ny = ((q[0] - p[0]) / len) * turn;
      const s0 = nx * (fx - p[0]) + ny * (fy - p[1]);
      const s1 = nx * dx + ny * dy;
      if (Math.abs(s1) < 1e-12) {
        if (s0 < -1e-9) return null;
      } else if (s1 > 0) lo = Math.max(lo, -s0 / s1);
      else hi = Math.min(hi, -s0 / s1);
    }
    return hi - lo > 1e-7 ? [[fx + dx * lo, fy + dy * lo], [fx + dx * hi, fy + dy * hi]] : null;
  }

  const boxPolygon = b => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];

  function tidy(poly) {
    const out = [];
    for (const p of poly) {
      if (!out.length || distance(p, out[out.length - 1]) > 1e-9) out.push(p);
    }
    if (out.length > 1 && distance(out[0], out[out.length - 1]) <= 1e-9) out.pop();
    return out;
  }

  /* Keep the part of a convex polygon where side·signedDistance ≥ 0. */
  function clipPolygon(poly, L, side) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      let a = side * signedDistance(L, p);
      let b = side * signedDistance(L, q);
      if (Math.abs(a) < EPS) a = 0;
      if (Math.abs(b) < EPS) b = 0;
      if (a >= 0) out.push(p);
      if (a * b < 0) {
        const t = a / (a - b);
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
    return tidy(out);
  }

  function clipSegment(seg, L, side) {
    const [p, q] = seg;
    const a = side * signedDistance(L, p);
    const b = side * signedDistance(L, q);
    if (a < -EPS && b < -EPS) return null;
    if (a >= -EPS && b >= -EPS) return seg;
    const t = a / (a - b);
    const m = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
    return a > 0 ? [p, m] : [m, q];
  }

  function signedArea(poly) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      s += p[0] * q[1] - q[0] * p[1];
    }
    return s / 2;
  }
  const area = poly => (poly.length < 3 ? 0 : Math.abs(signedArea(poly)));

  function centroid(poly) {
    let x = 0;
    let y = 0;
    for (const p of poly) {
      x += p[0];
      y += p[1];
    }
    return [x / poly.length, y / poly.length];
  }

  function bounds(points) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of points) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return { x0, y0, x1, y1 };
  }

  function nearestOnSegment(p, a, b) {
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const len = vx * vx + vy * vy;
    const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / len)) : 0;
    return [a[0] + t * vx, a[1] + t * vy];
  }

  /* Point in a convex polygon, boundary included. */
  function containsPoint(poly, p, tolerance = 1e-7) {
    const turn = Math.sign(signedArea(poly)) || 1;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const len = distance(a, b);
      if (len < EPS) continue;
      const cross = ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len;
      if (cross * turn < -tolerance) return false;
    }
    return true;
  }

  function distanceToPolygon(poly, p) {
    if (containsPoint(poly, p)) return 0;
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      best = Math.min(best, distance(p, nearestOnSegment(p, poly[i], poly[(i + 1) % poly.length])));
    }
    return best;
  }

  /* Area shared by two convex polygons. */
  function overlapArea(P, Q) {
    const bp = bounds(P);
    const bq = bounds(Q);
    if (bp.x1 < bq.x0 + EPS || bq.x1 < bp.x0 + EPS || bp.y1 < bq.y0 + EPS || bq.y1 < bp.y0 + EPS) return 0;
    const turn = Math.sign(signedArea(Q)) || 1;
    let out = P;
    for (let i = 0; i < Q.length && out.length > 2; i++) {
      const edge = lineThrough(Q[i], Q[(i + 1) % Q.length]);
      if (!edge) continue;
      /* lineThrough's normal (−dy, dx) points left of the edge: inward for a counter-clockwise polygon */
      out = clipPolygon(out, edge, turn);
    }
    return area(out);
  }

  /* Stretches of boundary that two polygons have in common. */
  function sharedSegments(P, Q, tolerance = 1e-8) {
    const found = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i];
      const b = P[(i + 1) % P.length];
      const len = distance(a, b);
      if (len < tolerance) continue;
      const ux = (b[0] - a[0]) / len;
      const uy = (b[1] - a[1]) / len;
      for (let j = 0; j < Q.length; j++) {
        const c = Q[j];
        const d = Q[(j + 1) % Q.length];
        if (Math.abs(ux * (c[1] - a[1]) - uy * (c[0] - a[0])) > tolerance) continue;
        if (Math.abs(ux * (d[1] - a[1]) - uy * (d[0] - a[0])) > tolerance) continue;
        const s = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy;
        const t = (d[0] - a[0]) * ux + (d[1] - a[1]) * uy;
        const lo = Math.max(0, Math.min(s, t));
        const hi = Math.min(len, Math.max(s, t));
        if (hi - lo > 1e-7) found.push([[a[0] + ux * lo, a[1] + uy * lo], [a[0] + ux * hi, a[1] + uy * hi]]);
      }
    }
    return found;
  }

  const IDENTITY = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  const apply = (T, p) => [T.a * p[0] + T.c * p[1] + T.e, T.b * p[0] + T.d * p[1] + T.f];
  const compose = (S, T) => ({
    a: S.a * T.a + S.c * T.b,
    b: S.b * T.a + S.d * T.b,
    c: S.a * T.c + S.c * T.d,
    d: S.b * T.c + S.d * T.d,
    e: S.a * T.e + S.c * T.f + S.e,
    f: S.b * T.e + S.d * T.f + S.f
  });
  const determinant = T => T.a * T.d - T.b * T.c;
  /* Inverse of a rigid motion: the linear part is orthogonal, so its inverse is its transpose. */
  const invert = T => ({ a: T.a, b: T.c, c: T.b, d: T.d, e: -(T.a * T.e + T.b * T.f), f: -(T.c * T.e + T.d * T.f) });
  const reflection = L => ({
    a: 1 - 2 * L.a * L.a,
    b: -2 * L.a * L.b,
    c: -2 * L.a * L.b,
    d: 1 - 2 * L.b * L.b,
    e: 2 * L.c * L.a,
    f: 2 * L.c * L.b
  });
  function rotation(angle, centre) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      a: cos, b: sin, c: -sin, d: cos,
      e: centre[0] - cos * centre[0] + sin * centre[1],
      f: centre[1] - sin * centre[0] - cos * centre[1]
    };
  }

  /* Number formatting: exact fractions and square roots where the value is one. */
  function formatNumber(x, places = 4) {
    const v = +x.toFixed(places);
    return String(v === 0 ? 0 : v);
  }

  function fraction(x, maxDenominator = 96) {
    for (let q = 1; q <= maxDenominator; q++) {
      const p = Math.round(x * q);
      if (Math.abs(p / q - x) < 1e-9) return q === 1 ? String(p) : `${p}/${q}`;
    }
    return null;
  }

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  function surd(x) {
    const square = x * x;
    for (let q = 1; q <= 48; q++) {
      const p = Math.round(square * q);
      if (!p || Math.abs(p / q - square) > 1e-9) continue;
      let m = p * q;
      let k = 1;
      for (let f = 2; f * f <= m; f++) {
        while (m % (f * f) === 0) {
          m /= f * f;
          k *= f;
        }
      }
      if (m === 1 || m > 200) return null;
      const g = gcd(k, q);
      const top = (k / g === 1 ? '' : k / g) + '√' + m;
      return (x < 0 ? '−' : '') + (q / g === 1 ? top : `${top}/${q / g}`);
    }
    return null;
  }

  const formatExact = x => fraction(x) || surd(x) || formatNumber(x);

  SF.geometry = {
    distance, signedDistance, line, lineThrough, bisector, reflect, intersect, sameLine,
    insideSquare, clipLineToSquare, clipLineToPolygon, boxPolygon, clipPolygon, clipSegment, signedArea, area, centroid, bounds,
    nearestOnSegment, containsPoint, distanceToPolygon, overlapArea, sharedSegments,
    IDENTITY, apply, compose, determinant, invert, reflection, rotation,
    formatNumber, fraction, formatExact
  };
})(globalThis.SF || (globalThis.SF = {}));
