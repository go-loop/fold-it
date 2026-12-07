/* e2e.js: drives the real page with real mouse and touch input.  Run with:  node e2e.js
   Needs Playwright (npm i playwright) and a Chrome or Chromium; set CHROME_PATH if Playwright has none of its own. */
'use strict';

const path = require('path');
const { chromium } = require('playwright');

const failures = [];
let passed = 0;
async function test(name, body) {
  try {
    await body();
    passed++;
    console.log('  ok    ' + name);
  } catch (error) {
    failures.push(name);
    console.log('  FAIL  ' + name + '\n        ' + error.message);
  }
}
const check = (condition, message) => { if (!condition) throw new Error(message); };

async function launch(options = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: options.width || 1100, height: options.height || 760 }, hasTouch: Boolean(options.touch), isMobile: Boolean(options.touch) });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('file://' + path.join(__dirname, 'index.html'));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.SF && SF.viewFold && SF.viewFold.debug().camera.w > 0);
  const app = {
    browser, page, errors,
    px: p => page.evaluate(([x, y]) => {
      const box = document.getElementById('table').getBoundingClientRect();
      const [sx, sy] = SF.viewFold.debug().camera.screen([x, y]);
      return [box.left + sx, box.top + sy];
    }, p),
    ops: () => page.evaluate(() => JSON.parse(JSON.stringify(SF.viewFold.history().ops.slice(0, SF.viewFold.history().index)))),
    title: () => page.locator('#fold-title').innerText(),
    wait: ms => page.waitForTimeout(ms || 450),
    async mouse(from, to, { hold = false, button = 'left', steps = 8 } = {}) {
      const a = await app.px(from);
      const b = await app.px(to);
      await page.mouse.move(a[0], a[1]);
      await page.mouse.down({ button });
      await page.mouse.move(b[0], b[1], { steps });
      if (!hold) { await page.mouse.up({ button }); await app.wait(); }
    },
    undo: async () => { await page.keyboard.press('Control+z'); await app.wait(300); }
  };
  return app;
}

(async () => {
  console.log('\nThe panel shows what the moment needs');
  {
    const a = await launch();
    const { page } = a;
    await test('before the first fold: paper shapes and guides are offered', async () => {
      check(await page.locator('#paper-choice').isVisible(), 'no paper picker');
      check(await page.locator('#fold-models').isVisible(), 'no guides');
    });
    await test('there are no mode toggles at all', async () => {
      check(!(await page.locator('#fold-mode, #fold-who').count()), 'the Valley/Mountain or layers toggle is back');
    });
    await a.mouse([0, 0], [1, 1]);
    await test('after the first fold: the paper picker and the guides are gone', async () => {
      check(!(await page.locator('#paper-choice').isVisible()), 'paper picker still showing');
      check(!(await page.locator('#fold-models').isVisible()), 'guides still showing');
      check(await page.locator('#crease-map').isVisible(), 'crease pattern should appear');
    });
    await a.undo();
    await test('undoing back to a flat sheet brings them back', async () => {
      check(await page.locator('#paper-choice').isVisible(), 'paper picker missing after undo');
    });
    await a.browser.close();
  }

  console.log('\nChoosing the layer by gesture, with no buttons');
  {
    const a = await launch();
    const { page } = a;
    await a.mouse([0, 0], [1, 1]);
    const corner = [1, 1];
    const into = [0.6, 0.6];
    const last = async () => (await a.ops()).at(-1);
    await test('a shared corner lifts both layers by default, and says so', async () => {
      await a.mouse(corner, into, { hold: true });
      check(/all 2 layers/.test(await a.title()), 'label: ' + (await a.title()));
      await page.mouse.up(); await a.wait();
      const op = await last();
      check(op.m === 'v' && op.d === 2, JSON.stringify(op));
      await a.undo();
    });
    await test('Space while dragging chooses the top layer alone', async () => {
      await a.mouse(corner, into, { hold: true });
      await page.keyboard.press('Space');
      check(/top layer/.test(await a.title()), 'label: ' + (await a.title()));
      await page.mouse.up(); await a.wait();
      const op = await last();
      check(op.m === 'v' && !op.d, JSON.stringify(op));
      await a.undo();
    });
    await test('turning the wheel while dragging steps through the choices', async () => {
      await a.mouse(corner, into, { hold: true });
      const before = await a.title();
      await page.mouse.wheel(0, 120);
      await a.wait(100);
      check((await a.title()) !== before, 'the wheel changed nothing');
      await page.mouse.up(); await a.wait(); await a.undo();
    });
    await test('a right click while dragging steps through the choices', async () => {
      await a.mouse(corner, into, { hold: true });
      const before = await a.title();
      await page.mouse.down({ button: 'right' });
      await page.mouse.up({ button: 'right' });
      await a.wait(100);
      check((await a.title()) !== before, 'the chorded right click changed nothing');
      await page.mouse.up(); await a.wait(); await a.undo();
    });
    await test('a right-button drag starts with a mountain fold', async () => {
      await a.mouse(corner, into, { button: 'right' });
      const op = await last();
      check(op && op.m === 'm', JSON.stringify(op));
      await a.undo();
    });
    await test('every layer of a three-layer stack can be asked for', async () => {
      const seen = await page.evaluate(() => {
        const h = SF.viewFold.history();
        return SF.paper.foldOptions(h.states[h.index], [1, 1], [0.6, 0.6]).map(o => o.label);
      });
      for (const want of ['Valley · all 2 layers', 'Valley · top layer', 'Mountain · bottom layer', 'Mountain · all 2 layers']) check(seen.includes(want), `missing "${want}" in ${seen}`);
    });
    check(!a.errors.length, 'page errors: ' + a.errors.join('; '));
    await a.browser.close();
  }

  console.log('\nRe-folding along a crease');
  {
    const a = await launch();
    const { page } = a;
    await a.mouse([0, 0], [0.4, 0.2]);
    await page.click('#unfold'); await a.wait();
    await test('a drop a few pixels off an old crease still folds exactly along it', async () => {
      for (const miss of [0, 3, 6]) {
        await a.mouse([0, 0], [0.4 + miss * 0.0025, 0.2 - miss * 0.0025]);
        const facets = await page.evaluate(() => SF.viewFold.history().states.at(-1).facets.length);
        check(facets === 2, `${miss}px off left ${facets} facets (a sliver)`);
        await a.undo();
      }
    });
    await a.browser.close();
  }

  console.log('\nGuided models can be followed by hand');
  {
    const probe = await launch();
    const ids = await probe.page.evaluate(() => SF.library.MODELS.map(m => m.id));
    await probe.browser.close();
    for (const id of ids) {
      await test(`${id}: every step can be dragged, and the guide is kept`, async () => {
        const a = await launch();
        const { page } = a;
        await page.click(`#fold-models button[data-model="${id}"]`);
        await a.wait();
        await page.click('#view-fold [data-step="out"]');
        await page.click('#view-fold [data-step="out"]');
        const total = await page.evaluate(() => SF.viewFold.history().ops.length);
        for (let i = 0; i < total; i++) {
          const op = await page.evaluate(n => SF.viewFold.history().ops[n], i);
          if (op.t === 'f') await a.mouse([op.g[0] + 0.004, op.g[1] - 0.003], [op.c[0] - 0.003, op.c[1] + 0.004]);
          else { await page.click('#model-guide [data-model-do="next"]'); await a.wait(); }
          const h = await page.evaluate(() => ({ index: SF.viewFold.history().index, model: Boolean(SF.viewFold.history().model) }));
          check(h.index === i + 1 && h.model, `step ${i + 1} left the guide (index ${h.index}, model ${h.model})`);
        }
        check(!a.errors.length, 'page errors: ' + a.errors.join('; '));
        await a.browser.close();
      });
    }
  }

  console.log('\nTouch');
  {
    const a = await launch({ touch: true, width: 420, height: 820 });
    const { page } = a;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id: id || 0 })) });
    const slide = async (from, to, id = 0) => { for (let i = 1; i <= 6; i++) await touch('touchMove', [[from[0] + (to[0] - from[0]) * i / 6, from[1] + (to[1] - from[1]) * i / 6, id]]); };
    let p = await a.px([0, 0]);
    let q = await a.px([1, 1]);
    await touch('touchStart', [[p[0], p[1]]]); await slide(p, q); await touch('touchEnd', []); await a.wait();
    p = await a.px([1, 1]);
    q = await a.px([0.6, 0.6]);
    await test('a second finger anywhere on the screen steps to the next choice, and does not pinch', async () => {
      const zoom = await page.evaluate(() => SF.viewFold.debug().camera.s);
      await touch('touchStart', [[p[0], p[1], 0]]); await slide(p, q);
      check(/all 2 layers/.test(await a.title()), 'label: ' + (await a.title()));
      await touch('touchStart', [[q[0], q[1], 0], [60, 700, 1]]); await a.wait(100);
      check(/top layer/.test(await a.title()), 'label: ' + (await a.title()));
      check((await page.evaluate(() => SF.viewFold.debug().camera.s)) === zoom, 'it pinched');
      await touch('touchEnd', [[60, 700, 1]]); await touch('touchEnd', [[q[0], q[1], 0]]); await a.wait();
      const op = (await a.ops()).at(-1);
      check(op.m === 'v' && !op.d, JSON.stringify(op));
      await a.undo();
    });
    await test('press and hold, then drag, starts on the next choice', async () => {
      await touch('touchStart', [[p[0], p[1], 0]]); await page.waitForTimeout(650); await slide(p, q);
      check(/top layer/.test(await a.title()), 'label: ' + (await a.title()));
      await touch('touchEnd', []); await a.wait(); await a.undo();
    });
    await test('a hold that is let go without dragging leaves nothing behind', async () => {
      await touch('touchStart', [[p[0], p[1], 0]]); await page.waitForTimeout(650); await touch('touchEnd', []); await a.wait(200);
      check(await page.evaluate(() => !SF.viewFold.debug().state.drag), 'a drag was left hanging');
      check((await a.ops()).length === 1, 'a fold was made');
    });
    await test('two fingers with nothing being dragged still pinch to zoom', async () => {
      const zoom = await page.evaluate(() => SF.viewFold.debug().camera.s);
      const m = await a.px([0.5, 0.5]);
      await touch('touchStart', [[m[0] - 40, m[1], 0], [m[0] + 40, m[1], 1]]);
      for (let i = 1; i <= 6; i++) await touch('touchMove', [[m[0] - 40 - i * 8, m[1], 0], [m[0] + 40 + i * 8, m[1], 1]]);
      await touch('touchEnd', []);
      check((await page.evaluate(() => SF.viewFold.debug().camera.s)) > zoom * 1.2, 'the view did not zoom');
    });
    check(!a.errors.length, 'page errors: ' + a.errors.join('; '));
    await a.browser.close();
  }

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  process.exitCode = failures.length ? 1 : 0;
})().catch(error => { console.error(error); process.exit(1); });
