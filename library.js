/* library.js: ready-made constructions (Construct) and models (Free fold). */
(function (SF) {
  'use strict';

  const G = SF.geometry;
  const C = SF.construction;
  const at = (objects, step) => objects[C.BASE + step];
  const places = x => x.toFixed(6);

  /* Each construction is ordinary steps, each with a note. "result" measures the finished sheet. */
  const CONSTRUCTIONS = [
    {
      id: 'thirds',
      name: 'Divide a side into thirds',
      blurb: 'Two creases cross exactly one third of the way along. No ruler, no guessing.',
      steps: [
        { k: 2, r: [2, 3], i: 0, note: 'Fold C onto D to find the middle of the top edge.' },
        { k: 'i', r: [8, 6], note: 'Mark that midpoint.' },
        { k: 1, r: [0, 9], i: 0, note: 'Crease from corner A to the midpoint.' },
        { k: 1, r: [1, 3], i: 0, note: 'Crease the other diagonal, B to D.' },
        { k: 'i', r: [10, 11], note: 'Mark F, where the two creases cross.' },
        { k: 4, r: [12, 4], i: 0, note: 'Fold square to the bottom edge through F. The side is now cut at one third.' }
      ],
      result: o => `The last crease meets AB at x = ${places(at(o, 5).c / at(o, 5).a)}, which is 1/3.`
    },
    {
      id: 'triangle',
      name: 'Equilateral triangle',
      blurb: 'A perfect 60° triangle standing on one side of the square.',
      steps: [
        { k: 2, r: [2, 3], i: 0, note: 'Fold the square in half.' },
        { k: 5, r: [1, 0, 8], i: 0, note: 'Fold B onto the middle crease, keeping the crease through A.' },
        { k: 4, r: [1, 9], i: 0, note: 'Fold square to that crease through B. This traces where B travelled.' },
        { k: 'i', r: [10, 8], note: 'Mark E, where B landed. This is the apex.' },
        { k: 1, r: [0, 11], i: 0, note: 'Crease A to E.' },
        { k: 1, r: [1, 11], i: 0, note: 'Crease B to E. The triangle is complete.' }
      ],
      result: o => {
        const e = at(o, 3);
        return `AB = 1, AE = ${places(Math.hypot(e.x, e.y))}, BE = ${places(Math.hypot(e.x - 1, e.y))}.`;
      }
    },
    {
      id: 'golden',
      name: 'Golden ratio',
      blurb: 'Cut the right edge so that the longer piece is φ times the shorter.',
      steps: [
        { k: 2, r: [2, 3], i: 0, note: 'Fold the square in half.' },
        { k: 'i', r: [8, 4], note: 'Mark E, the middle of the bottom edge.' },
        { k: 1, r: [9, 2], i: 0, note: 'Crease E to corner C.' },
        { k: 5, r: [1, 9, 10], i: 0, note: 'Fold B onto crease ℓ₂, keeping the new crease through E.' },
        { k: 4, r: [1, 11], i: 0, note: 'Fold square to it through B to trace where B went.' },
        { k: 'i', r: [12, 10], note: 'Mark F, where B landed on ℓ₂.' },
        { k: 5, r: [13, 2, 5], i: 0, note: 'Fold F onto the right edge, keeping the crease through C.' },
        { k: 4, r: [13, 14], i: 0, note: 'Trace where F went.' },
        { k: 'i', r: [15, 5], note: 'Mark G, where F landed on the right edge.' },
        { k: 4, r: [16, 5], i: 0, note: 'Fold across the square at G.' }
      ],
      result: o => {
        const g = at(o, 8);
        return `CG ÷ GB = ${places((1 - g.y) / g.y)}. The golden ratio φ is ${places((1 + Math.sqrt(5)) / 2)}.`;
      }
    },
    {
      id: 'trisect',
      name: 'Trisect an angle',
      blurb: 'Split 60° into three equal parts. Compass and straightedge cannot do this. Axiom VI can.',
      steps: [
        { k: 2, r: [2, 3], i: 0, note: 'First build a 60° angle. Fold the square in half.' },
        { k: 5, r: [1, 0, 8], i: 0, note: 'Fold B onto the middle crease through A.' },
        { k: 4, r: [1, 9], i: 0, note: 'Trace where B travelled.' },
        { k: 'i', r: [10, 8], note: 'Mark where it landed.' },
        { k: 1, r: [0, 11], i: 0, note: 'Crease A to that point. This ray stands at exactly 60°, and we will trisect it.' },
        { k: 2, r: [0, 3], i: 0, note: 'Fold the square in half the other way.' },
        { k: 'i', r: [13, 7], note: 'Mark F, halfway up the left edge.' },
        { k: 2, r: [0, 14], i: 0, note: 'Fold A onto F to make a crease halfway between.' },
        { k: 6, r: [0, 14, 15, 12], i: 0, note: 'Abe’s fold: place A on ℓ₆ and F on ℓ₄ at the same time.' },
        { k: 4, r: [0, 16], i: 0, note: 'Trace where A travelled. This ray is one third of the angle.' },
        { k: 3, r: [12, 17], i: 0, note: 'Fold ℓ₄ onto that ray for the second third.' }
      ],
      result: o => `ℓ₄ stands at ${places(C.rayAngle(at(o, 4)))}°. The trisectors are at ${places(C.rayAngle(at(o, 9)))}° and ${places(C.rayAngle(at(o, 10)))}°.`
    },
    {
      id: 'cube',
      name: 'Double the cube',
      blurb: 'Construct ∛2, the edge of a cube with twice the volume. Another ancient impossibility.',
      steps: [
        { k: 2, r: [2, 3], i: 0, note: 'First cut the left edge into thirds. Fold in half.' },
        { k: 'i', r: [8, 6], note: 'Mark the middle of the top edge.' },
        { k: 1, r: [0, 9], i: 0, note: 'Crease A to that midpoint.' },
        { k: 1, r: [1, 3], i: 0, note: 'Crease the diagonal B to D.' },
        { k: 'i', r: [10, 11], note: 'Mark where they cross, two thirds of the way up.' },
        { k: 4, r: [12, 7], i: 0, note: 'Fold across at that height.' },
        { k: 'i', r: [13, 7], note: 'Mark G on the left edge.' },
        { k: 2, r: [0, 14], i: 0, note: 'Fold A onto G for the one third line.' },
        { k: 'i', r: [15, 7], note: 'Mark H on the left edge.' },
        { k: 6, r: [0, 16, 5, 13], i: 0, note: 'Messer’s fold: place A on the right edge and H on the upper third line.' },
        { k: 4, r: [0, 17], i: 0, note: 'Trace where A travelled.' },
        { k: 'i', r: [18, 5], note: 'I is where A landed on the right edge.' },
        { k: 4, r: [19, 5], i: 0, note: 'Fold across at I. The edge is now split in the ratio ∛2 to 1.' }
      ],
      result: o => {
        const p = at(o, 11);
        return `CI ÷ IB = ${places((1 - p.y) / p.y)}. The cube root of 2 is ${places(Math.cbrt(2))}.`;
      }
    }
  ];

  const stepsOf = item => item.steps.map(({ note, ...step }) => ({ r: [], ...step }));

  /* Models for Free fold. Points are on the table, where the square starts as 0…1. */
  const h = Math.SQRT1_2; /* half a diagonal */
  const diamond = { left: [0.5 - h, 0.5], right: [0.5 + h, 0.5], top: [0.5, 0.5 + h], bottom: [0.5, 0.5 - h] };
  const fold = (g, c, m, w, note) => ({ t: 'f', g, c, m, w, note });

  function cup() {
    const s = 2 / (2 + Math.SQRT2);
    const q = [0.5 - h + s * h, 0.5 + s * h];
    const f = [0.5 + h - s * h, 0.5 + s * h];
    const down = [0.5, 0.5 + 2 * s * h - h];
    return [
      { t: 'r', note: 'Turn the square so that a corner points down.' },
      fold(diamond.bottom, diamond.top, 'v', 'all', 'Fold the bottom corner up to the top.'),
      fold(diamond.right, q, 'v', 'all', 'Fold the right corner across to the left edge, keeping the new top edge level.'),
      fold(diamond.left, f, 'v', 'all', 'Fold the left corner across the same way.'),
      fold(diamond.top, down, 'v', 'flap', 'Fold only the front flap at the top down over the sides.'),
      fold(diamond.top, down, 'm', 'flap', 'Fold the back flap down behind. Open the top and you have a cup.')
    ];
  }

  function helmet() {
    const r = h / 2;
    const base = [0.5, 0.5 - r];
    const centre = [0.5, 0.5];
    const angle = 50 * Math.PI / 180;
    const horn = side => [0.5 + side * r * Math.sin(angle), base[1] + r * Math.cos(angle)];
    const low = diamond.bottom[1];
    const mid = 0.25;
    const edge = (low + mid) / 2;
    return [
      { t: 'r', note: 'Turn the square so that a corner points down.' },
      fold(diamond.top, diamond.bottom, 'v', 'all', 'Fold the top corner down to the bottom.'),
      fold(diamond.left, diamond.bottom, 'v', 'all', 'Fold the left corner down to the bottom point.'),
      fold(diamond.right, diamond.bottom, 'v', 'all', 'Fold the right corner down to match.'),
      fold(diamond.bottom, centre, 'v', 'flap', 'Fold the right flap back up to the top.'),
      fold(diamond.bottom, centre, 'v', 'flap', 'Fold the left flap up too.'),
      fold(centre, horn(-1), 'v', 'flap', 'Swing the left tip outward to make a horn.'),
      fold(centre, horn(1), 'v', 'flap', 'Swing the right tip outward.'),
      fold(diamond.bottom, [0.5, mid], 'v', 'flap', 'Fold the front layer at the bottom up, a little short of the horns.'),
      fold([0.5, edge], [0.5, 2 * base[1] - edge], 'v', 'flap', 'Fold that band up again to form the brim.'),
      fold(diamond.bottom, centre, 'm', 'flap', 'Fold the last layer up behind. The helmet is finished.')
    ];
  }

  function dart() {
    const nose = [0.5, 1];
    const centreLine = [0.5, 1 - Math.SQRT1_2];
    const bis = 1.5 - Math.SQRT2; /* where the second nose fold meets the bottom edge */
    const wing = [1 - bis, 0];
    /* mirror the wing corner in a line from the nose to (0.62, 0) */
    const L = G.lineThrough(nose, [0.62, 0]);
    const landing = G.reflect(L, wing);
    return [
      fold([0, 0.5], [1, 0.5], 'v', 'all', 'Fold the square in half to find the centre line.'),
      { t: 'u', note: 'Open it out again. The crease stays as a guide.' },
      fold([0, 1], [0.5, 0.5], 'v', 'all', 'Fold the top left corner in to the centre line.'),
      fold([1, 1], [0.5, 0.5], 'v', 'all', 'Fold the top right corner in to match.'),
      fold([0, 0.5], centreLine, 'v', 'all', 'Fold the left slanted edge in to the centre line.'),
      fold([1, 0.5], centreLine, 'v', 'all', 'Fold the right slanted edge in.'),
      fold([bis, 0], wing, 'm', 'all', 'Fold the whole dart in half behind itself.'),
      fold(wing, landing, 'v', 'flap', 'Fold the front wing down.'),
      fold(wing, landing, 'm', 'flap', 'Fold the back wing down behind. Ready to fly.')
    ];
  }

  const MODELS = [
    { id: 'cup', name: 'Paper cup', blurb: 'Six moves. Uses one-flap and mountain folds.', ops: cup() },
    { id: 'helmet', name: 'Samurai helmet', blurb: 'The kabuto, with horns and brim.', ops: helmet() },
    { id: 'dart', name: 'Paper dart', blurb: 'Pre-crease, narrow the nose, drop the wings.', ops: dart() }
  ];

  const opsOf = model => model.ops.map(({ note, ...op }) => op);

  SF.library = { CONSTRUCTIONS, MODELS, stepsOf, opsOf };
})(globalThis.SF || (globalThis.SF = {}));
