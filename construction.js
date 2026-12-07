/* construction.js: a construction is an ordered list of steps, replayed into points and lines.

   Steps:  {k:'p', x, y, r:[]}       place a point
           {k:'i', r:[line, line]}   mark where two lines cross
           {k:1…7, r:[refs], i}      fold with an axiom, taking solution number i
   A ref is an index into the object list: the sheet's corners, then its edges (0–3 and 4–7
   on the square), then one object per step. Points and fold images may lie beyond the
   paper, anywhere within the sheet's reach. Every function that depends on the sheet takes
   it as a last argument and assumes the unit square when it is left out. */
(function (SF) {
  'use strict';

  const G = SF.geometry;
  const A = SF.axioms;

  const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉';
  const sub = n => String(n).replace(/\d/g, d => SUBSCRIPTS[d]);

  const SQUARE = SF.sheet.SQUARE;
  const CORNERS = SQUARE.corners;
  const EDGES = SQUARE.edges;
  const BASE = SQUARE.base;
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const MAX_STEPS = 400;

  /* points are lettered after the corners: E, F, G… on a four-cornered sheet */
  const pointName = (n, sheet) => {
    const letters = ALPHABET.slice(sheet.n);
    return letters[n % letters.length] + (n < letters.length ? '' : sub(Math.floor(n / letters.length) + 1));
  };

  function wellFormed(step, objects, sheet = SQUARE) {
    if (!step || typeof step !== 'object') return false;
    if (step.k === 'p') {
      return Number.isFinite(step.x) && Number.isFinite(step.y) && sheet.inReach([step.x, step.y]);
    }
    const refs = step.r;
    if (!Array.isArray(refs) || !refs.every(j => Number.isInteger(j) && j >= 0 && j < objects.length)) return false;
    const types = refs.map(j => objects[j].t).join('');
    if (step.k === 'i') return types === 'll';
    if (!Number.isInteger(step.k) || step.k < 1 || step.k > 7) return false;
    return types === A.LIST[step.k - 1].slots && Number.isInteger(step.i) && step.i >= 0 && step.i < 8;
  }

  /* The object a step creates, or null if it cannot be made within the sheet's reach. */
  function resolve(step, objects, sheet = SQUARE) {
    if (!wellFormed(step, objects, sheet)) return null;
    if (step.k === 'p') return { t: 'p', x: step.x, y: step.y };
    const inputs = step.r.map(j => objects[j]);
    if (step.k === 'i') {
      const p = G.intersect(inputs[0], inputs[1]);
      return p && sheet.inReach(p) ? { t: 'p', x: p[0], y: p[1] } : null;
    }
    const L = A.validFolds(step.k, inputs, sheet)[step.i];
    return L ? { t: 'l', a: L.a, b: L.b, c: L.c } : null;
  }

  /* Replays steps. Stops at the first one that cannot be built, so damaged data
     keeps its good beginning instead of breaking the whole construction. */
  function build(steps, sheet = SQUARE) {
    const objects = [...sheet.objects];
    let points = 0;
    let lines = 0;
    for (let i = 0; i < steps.length; i++) {
      const object = resolve(steps[i], objects, sheet);
      if (!object) break;
      object.step = i;
      object.name = object.t === 'p' ? pointName(points++, sheet) : 'ℓ' + sub(++lines);
      objects.push(object);
    }
    return objects;
  }

  function cleanStep(s) {
    if (!s || typeof s !== 'object') return s;
    if (s.k === 'p') return { k: 'p', x: s.x, y: s.y, r: [] };
    const r = Array.isArray(s.r) ? s.r.slice(0, 4) : s.r;
    return s.k === 'i' ? { k: 'i', r } : { k: s.k, r, i: s.i };
  }

  function sanitize(data, sheet = SQUARE) {
    const raw = data && Array.isArray(data.steps) ? data.steps.slice(0, MAX_STEPS).map(cleanStep) : [];
    const good = build(raw, sheet).length - sheet.base;
    const steps = raw.slice(0, good);
    const count = data && Number.isInteger(data.count) ? Math.max(0, Math.min(data.count, good)) : good;
    return { steps, count, dropped: raw.length - good };
  }

  /* Places where creases and edges cross, within reach, that are not points yet. */
  function crossings(objects, sheet = SQUARE) {
    const lines = [];
    objects.forEach((o, i) => { if (o.t === 'l') lines.push(i); });
    const points = objects.filter(o => o.t === 'p');
    const found = [];
    for (let u = 0; u < lines.length; u++) {
      for (let v = u + 1; v < lines.length; v++) {
        const p = G.intersect(objects[lines[u]], objects[lines[v]]);
        if (!p || !sheet.inReach(p)) continue;
        if (points.some(o => Math.hypot(o.x - p[0], o.y - p[1]) < 1e-7)) continue;
        if (found.some(q => Math.hypot(q.x - p[0], q.y - p[1]) < 1e-7)) continue;
        found.push({ x: p[0], y: p[1], a: lines[u], b: lines[v] });
      }
    }
    return found;
  }

  function option(objects, k, refs, L, i, of) {
    const twin = objects.find(o => o.t === 'l' && G.sameLine(o, L));
    return { k, refs, line: { a: L.a, b: L.b, c: L.c }, i, of, beyond: Boolean(L.beyond), existing: twin ? twin.name : null };
  }

  function foldsFor(objects, k, refs, sheet = SQUARE) {
    const lines = A.validFolds(k, refs.map(j => objects[j]), sheet);
    return lines.map((L, i) => option(objects, k, refs, L, i, lines.length));
  }

  /* Every fold some axiom can make from the selected objects, in the solver's slot order. */
  function candidates(objects, selected, sheet = SQUARE) {
    const p = selected.filter(i => objects[i].t === 'p');
    const l = selected.filter(i => objects[i].t === 'l');
    const out = [];
    const add = (k, refs) => out.push(...foldsFor(objects, k, refs, sheet));
    const shape = `${p.length}${l.length}`;
    if (shape === '20') { add(1, p); add(2, p); }
    if (shape === '02') add(3, l);
    if (shape === '11') add(4, [p[0], l[0]]);
    if (shape === '21') { add(5, [p[0], p[1], l[0]]); add(5, [p[1], p[0], l[0]]); }
    if (shape === '12') { add(7, [p[0], l[0], l[1]]); add(7, [p[0], l[1], l[0]]); }
    if (shape === '22') { add(6, [p[0], p[1], l[0], l[1]]); add(6, [p[0], p[1], l[1], l[0]]); }
    return out.filter((o, i) => out.findIndex(q => q.k === o.k && G.sameLine(q.line, o.line)) === i);
  }

  /* Reads a construction saved by the first version of this app (then called Seven Folds). It also allowed creases
     lying along a sheet edge, which shifts how solutions are numbered, and which are simply
     the edge here. Where a point already lay on its target line its numbering cannot be
     known for certain, so reading stops there: better short than wrong. */
  function fromVersion1(data) {
    const old = data && Array.isArray(data.steps) ? data.steps.slice(0, MAX_STEPS) : [];
    const wanted = data && Number.isInteger(data.stepCount) ? data.stepCount : old.length;
    const objects = [...CORNERS, ...EDGES];
    const then = [...CORNERS, ...EDGES]; /* the objects as the old version numbered and oriented them */
    const renumber = objects.map((o, i) => i); /* old index → index here */
    const steps = [];
    let count = 0;
    for (let n = 0; n < old.length; n++) {
      let step = cleanStep(old[n]);
      if (!step || typeof step !== 'object') break;
      let inputs = [];
      if (step.k !== 'p') {
        if (!Array.isArray(step.r) || !step.r.every(j => Number.isInteger(j) && renumber[j] !== undefined)) break;
        inputs = step.r.map(j => then[j]);
        step = { ...step, r: step.r.map(j => renumber[j]) };
      }
      let line = null;
      if (typeof step.k === 'number') {
        const axiom = A.LIST[step.k - 1];
        if (!axiom || !wellFormed({ ...step, i: 0 }, objects)) break;
        const settled = axiom.moves.some(j => {
          const target = inputs[step.k === 6 ? j + 2 : step.k === 5 ? 2 : step.k === 7 ? 1 : -1];
          return target && Math.abs(G.signedDistance(target, [inputs[j].x, inputs[j].y])) < 1e-6;
        });
        /* axiom VI used to number a vertical crease first or last, depending on rounding */
        if (settled || (step.k === 6 && A.solve(6, inputs).some(L => Math.abs(L.b) < 1e-7))) break;
        line = A.solve(step.k, inputs)
          .filter(L => L && G.clipLineToSquare(L))
          .filter(L => axiom.moves.every(j => G.insideSquare(G.reflect(L, [inputs[j].x, inputs[j].y]))))
          .filter((L, i, all) => all.findIndex(M => G.sameLine(L, M)) === i)[step.i];
        if (!line) break;
        const edge = EDGES.findIndex(E => G.sameLine(line, E));
        if (edge >= 0) {
          then.push({ t: 'l', ...line });
          renumber.push(CORNERS.length + edge);
          continue;
        }
        const i = A.validFolds(step.k, step.r.map(j => objects[j])).findIndex(L => G.sameLine(L, line));
        if (i < 0) break;
        step = { ...step, i };
      }
      const object = resolve(step, objects);
      if (!object) break;
      then.push(line ? { t: 'l', ...line } : object);
      renumber.push(objects.length);
      objects.push(object);
      steps.push(step);
      if (n < wanted) count = steps.length;
    }
    return { steps, count };
  }

  const angleBetween = (l, m) => Math.acos(Math.min(1, Math.abs(l.a * m.a + l.b * m.b))) * 180 / Math.PI;
  const rayAngle = l => ((Math.atan2(l.a, -l.b) * 180 / Math.PI) % 180 + 180) % 180;

  function equation(L) {
    const f = G.formatExact;
    if (Math.abs(L.b) < 1e-9) return `x = ${f(L.c / L.a)}`;
    const slope = -L.a / L.b;
    const rise = L.c / L.b;
    if (Math.abs(slope) < 1e-9) return `y = ${f(rise)}`;
    const mx = Math.abs(slope - 1) < 1e-9 ? 'x' : Math.abs(slope + 1) < 1e-9 ? '−x' : `${f(slope)}·x`;
    if (Math.abs(rise) < 1e-9) return `y = ${mx}`;
    return `y = ${mx} ${rise < 0 ? '−' : '+'} ${f(Math.abs(rise))}`;
  }

  const withApprox = x => {
    const exact = G.formatExact(x);
    const rounded = G.formatNumber(x);
    return exact === rounded ? exact : `${exact} ≈ ${rounded}`;
  };

  /* A plain-language measurement of the current selection. */
  function measure(objects, selected) {
    const s = selected.map(i => objects[i]);
    if (s.length === 1) {
      const o = s[0];
      return o.t === 'p' ? `${o.name} is at (${G.formatExact(o.x)}, ${G.formatExact(o.y)}).` : `${o.name} is the line ${equation(o)}.`;
    }
    if (s.length !== 2) return '';
    const [a, b] = s;
    if (a.t === 'p' && b.t === 'p') return `${a.name} to ${b.name} is ${withApprox(Math.hypot(a.x - b.x, a.y - b.y))}.`;
    if (a.t === 'l' && b.t === 'l') {
      const deg = angleBetween(a, b);
      if (deg < 1e-6) {
        const gap = Math.abs(a.c - Math.sign(a.a * b.a + a.b * b.b) * b.c);
        return `${a.name} and ${b.name} are parallel, ${withApprox(gap)} apart.`;
      }
      return `${a.name} meets ${b.name} at ${G.formatNumber(deg)}°.`;
    }
    const p = a.t === 'p' ? a : b;
    const l = a.t === 'l' ? a : b;
    return `${p.name} is ${withApprox(Math.abs(G.signedDistance(l, [p.x, p.y])))} from ${l.name}.`;
  }

  function describe(objects, steps, i, sheet = SQUARE) {
    const s = steps[i];
    const made = objects[sheet.base + i];
    const names = (s.r || []).map(j => objects[j].name);
    if (s.k === 'p') return { title: `Point ${made.name}`, detail: `at (${G.formatExact(s.x)}, ${G.formatExact(s.y)})` };
    if (s.k === 'i') return { title: `Point ${made.name}`, detail: `where ${names[0]} crosses ${names[1]}` };
    return { title: `Crease ${made.name}`, detail: A.LIST[s.k - 1].say(names), axiom: A.ROMAN[s.k - 1] };
  }

  /* The side of crease L (+1 or −1) that a person would pick up: the side holding the
     point being folded, otherwise the smaller part of the sheet. */
  function movingSide(L, point, sheet = SQUARE) {
    if (point) {
      const d = G.signedDistance(L, point);
      if (Math.abs(d) > 1e-7) return Math.sign(d);
    }
    return G.area(G.clipPolygon(sheet.poly, L, 1)) <= G.area(G.clipPolygon(sheet.poly, L, -1)) ? 1 : -1;
  }

  SF.construction = {
    BASE, CORNERS, EDGES, SQUARE, MAX_STEPS, sub, build, resolve, sanitize, crossings, foldsFor,
    candidates, measure, describe, equation, angleBetween, rayAngle, movingSide, fromVersion1
  };
})(globalThis.SF || (globalThis.SF = {}));
