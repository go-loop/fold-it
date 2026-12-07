/* ui.js: what the views share: DOM helpers, the 2D camera, pointer gestures,
   origami diagram marks, storage and file handling. */
(function (SF) {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const escapeHTML = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* Rewrites a region only when it changed, and keeps keyboard focus where it was. */
  function setHTML(element, html) {
    if (element.sfHTML === html) return;
    const focused = element.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    element.innerHTML = html;
    element.sfHTML = html;
    if (focused) {
      const again = element.querySelector(`[data-key="${focused}"]`);
      if (again && !again.disabled) again.focus({ preventScroll: true });
    }
  }

  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const reducedMotion = () => reducedQuery.matches;

  let colourCache = {};
  const colour = name => colourCache[name] || (colourCache[name] = getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim());
  const forgetColours = () => { colourCache = {}; };

  const SANS = "'SF Sans', system-ui, sans-serif";
  const SERIF = "'SF Serif', 'SF Sans', Georgia, serif";
  const font = (size, weight = 500, family = SANS) => `${weight} ${size}px ${family}`;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = t => t * t * (3 - 2 * t);
  const easeOut = t => 1 - Math.pow(1 - t, 3);

  function fitCanvas(canvas) {
    const box = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, box.width);
    const h = Math.max(1, box.height);
    const W = Math.round(w * ratio);
    const H = Math.round(h * ratio);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, w, h };
  }

  /* Maps paper coordinates (y up) to the canvas. "home" says what to frame and with what margins. */
  class Camera {
    constructor(canvas, home, redraw) {
      Object.assign(this, { canvas, home, redraw, x: 0.5, y: 0.5, s: 100, w: 0, h: 0, manual: false, move: 0 });
    }
    resize() {
      const { ctx, w, h } = fitCanvas(this.canvas);
      this.ctx = ctx;
      this.w = w;
      this.h = h;
      if (!this.manual) {
        this.stop();
        Object.assign(this, this.framing());
      }
    }
    framing() {
      const { box, inset } = this.home();
      const across = Math.max(40, this.w - inset.left - inset.right);
      const down = Math.max(40, this.h - inset.top - inset.bottom);
      const s = Math.min(across / (box.x1 - box.x0), down / (box.y1 - box.y0));
      const px = inset.left + across / 2;
      const py = inset.top + down / 2;
      return { s, x: (box.x0 + box.x1) / 2 - (px - this.w / 2) / s, y: (box.y0 + box.y1) / 2 + (py - this.h / 2) / s };
    }
    sx(x) { return (x - this.x) * this.s + this.w / 2; }
    sy(y) { return this.h / 2 - (y - this.y) * this.s; }
    screen(p) { return [this.sx(p[0]), this.sy(p[1])]; }
    world(px, py) { return [(px - this.w / 2) / this.s + this.x, this.y - (py - this.h / 2) / this.s]; }
    limit(s) {
      const base = this.framing().s;
      return clamp(s, base * 0.04, base * 16);
    }
    zoomTarget(factor, px = this.w / 2, py = this.h / 2) {
      const [wx, wy] = this.world(px, py);
      const s = this.limit(this.s * factor);
      return { s, x: wx - (px - this.w / 2) / s, y: wy + (py - this.h / 2) / s };
    }
    zoomAt(factor, px, py) {
      this.stop();
      this.manual = true;
      Object.assign(this, this.zoomTarget(factor, px, py));
      this.redraw();
    }
    pan(dx, dy) {
      this.manual = true;
      this.x -= dx / this.s;
      this.y += dy / this.s;
      this.redraw();
    }
    zoomBy(factor) {
      this.manual = true;
      this.glide(this.zoomTarget(factor));
    }
    fit(delay = 0) {
      this.manual = false;
      this.glide(this.framing(), delay);
    }
    stop() { this.move++; }
    glide(to, delay = 0) {
      const id = ++this.move;
      if (reducedMotion() || !this.w) {
        Object.assign(this, to);
        this.redraw();
        return;
      }
      let from = null;
      const start = performance.now() + delay;
      const step = now => {
        if (id !== this.move) return;
        if (now >= start) {
          from = from || { x: this.x, y: this.y, s: this.s };
          const k = Math.min(1, (now - start) / 280);
          const e = easeOut(k);
          this.x = from.x + (to.x - from.x) * e;
          this.y = from.y + (to.y - from.y) * e;
          this.s = from.s * Math.pow(to.s / from.s, e);
          this.redraw();
          if (k >= 1) return;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  /* One place for mouse, pen and touch: hover, tap, drag, two-finger zoom and wheel.
     handlers.down may return 'pan' to drag the view instead of the paper.

     While something is being dragged, handlers.alt(press, direction) means "show me the next
     choice": a right click, a turn of the wheel, or a second finger put down. Touch can also
     press and hold without moving (handlers.hold). */
  const HOLD_MS = 450;
  function gestures(canvas, camera, handlers) {
    const pointers = new Map();
    let press = null;
    let pinch = null;
    let spare = null; /* a second finger that is choosing, not pinching */
    let turn = 0;
    let turnAt = 0;
    const dragging = () => Boolean(press && press.moved && press.data && press.data !== 'pan' && handlers.alt);
    const at = e => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return { span: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    };
    const stopHold = () => {
      if (press && press.timer) clearTimeout(press.timer);
      if (press) press.timer = 0;
    };
    const cancel = () => {
      stopHold();
      if (press && handlers.cancel) handlers.cancel(press);
      press = null;
    };

    /* the second finger can come down anywhere on the screen, not only on the paper */
    document.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch' || e.target === canvas || !press || pinch || !dragging()) return;
      spare = e.pointerId;
      handlers.alt(press, 1);
    }, true);

    canvas.addEventListener('pointerdown', e => {
      /* a right click while the left button holds the paper asks for the next choice; on its own it
         only does something on screens that ask for it (handlers.rightDrag) */
      if (e.pointerType === 'mouse' && e.button === 2) {
        if (press) {
          if (handlers.alt) handlers.alt(press, 1);
          return;
        }
        if (!handlers.rightDrag) return;
      }
      /* a second finger put down while a fold is being dragged asks for the next choice, it does not pinch */
      if (e.pointerType === 'touch' && press && dragging() && !pinch) {
        spare = e.pointerId;
        pointers.set(e.pointerId, at(e));
        handlers.alt(press, 1);
        return;
      }
      try { canvas.setPointerCapture(e.pointerId); } catch (error) { /* the pointer may already be gone */ }
      pointers.set(e.pointerId, at(e));
      if (camera) camera.stop();
      if (pointers.size === 2) {
        cancel();
        const { span, mid } = spread();
        pinch = { span, s: camera ? camera.s : 1, anchor: camera ? camera.world(...mid) : null, last: span };
        return;
      }
      if (pointers.size > 2) return;
      const p = at(e);
      press = { id: e.pointerId, start: p, last: p, moved: false, slop: e.pointerType === 'mouse' ? 5 : 10, coarse: e.pointerType === 'touch', button: e.button, buttons: e.buttons };
      press.data = e.button === 1 ? 'pan' : handlers.down(p, press);
      if (press.coarse && handlers.hold && press.data && press.data !== 'pan') {
        const mine = press;
        press.timer = setTimeout(() => {
          mine.timer = 0;
          if (press === mine && !mine.moved) handlers.hold(mine);
        }, HOLD_MS);
      }
    });

    canvas.addEventListener('pointermove', e => {
      const p = at(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (pinch && pointers.size >= 2) {
        const { span, mid } = spread();
        if (camera) {
          camera.manual = true;
          const s = camera.limit(pinch.s * span / pinch.span);
          camera.s = s;
          camera.x = pinch.anchor[0] - (mid[0] - camera.w / 2) / s;
          camera.y = pinch.anchor[1] + (mid[1] - camera.h / 2) / s;
          camera.redraw();
        } else if (handlers.pinch) handlers.pinch(span / pinch.last);
        pinch.last = span;
        return;
      }
      if (!press) {
        if (!pointers.size && handlers.hover) handlers.hover(p);
        return;
      }
      if (press.id !== e.pointerId) return;
      /* a second mouse button pressed while the first is held does not make a pointerdown: it arrives
         as a move with that button newly down. That right click asks for the next choice. */
      if (e.pointerType === 'mouse' && handlers.alt && press.button !== 2 && (e.buttons & 2) && !(press.buttons & 2) && dragging()) {
        handlers.alt(press, 1);
      }
      press.buttons = e.buttons;
      if (!press.moved && Math.hypot(p[0] - press.start[0], p[1] - press.start[1]) > press.slop) {
        press.moved = true;
        stopHold();
      }
      if (!press.moved) return;
      if (press.data === 'pan' && camera) camera.pan(p[0] - press.last[0], p[1] - press.last[1]);
      else handlers.drag(p, press);
      press.last = p;
    });

    const release = e => {
      pointers.delete(e.pointerId);
      if (spare === e.pointerId) spare = null;
      if (pointers.size < 2) pinch = null;
    };
    canvas.addEventListener('pointerup', e => {
      release(e);
      if (!press || press.id !== e.pointerId) return;
      stopHold();
      const done = press;
      press = null;
      if (!done.moved) {
        if (handlers.tap) handlers.tap(at(e), done);
      } else if (done.data !== 'pan' && handlers.drop) handlers.drop(at(e), done);
    });
    canvas.addEventListener('pointercancel', e => {
      release(e);
      if (press && press.id === e.pointerId) cancel();
    });
    canvas.addEventListener('pointerleave', () => { if (!press && handlers.leave) handlers.leave(); });
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      /* while a fold is being dragged the wheel picks between choices instead of zooming */
      if (dragging()) {
        const now = performance.now();
        if (now - turnAt > 250) turn = 0;
        turnAt = now;
        turn += e.deltaY * (e.deltaMode ? 20 : 1);
        if (Math.abs(turn) >= 40) {
          handlers.alt(press, turn > 0 ? 1 : -1);
          turn = 0;
        }
        return;
      }
      const factor = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015));
      if (camera) camera.zoomAt(factor, ...at(e));
      else if (handlers.pinch) handlers.pinch(factor);
    }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    return { cancel, busy: () => Boolean(press) };
  }

  /* ---------- drawing ---------- */
  const DASH = { valley: [9, 6], mountain: [13, 4, 2.5, 4, 2.5, 4] };

  function path(ctx, points, closed = true) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (closed) ctx.closePath();
  }
  function stroke(ctx, style, width, dash = [], alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  function fill(ctx, style, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = style;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  function circle(ctx, p, radius) {
    ctx.beginPath();
    ctx.arc(p[0], p[1], radius, 0, Math.PI * 2);
  }
  const ring = (ctx, p, radius, style, width = 1.8) => { circle(ctx, p, radius); stroke(ctx, style, width); };
  function label(ctx, text, x, y, ink, halo) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = halo;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
  }

  /* A diagram arrow from where the paper is to where it goes. A filled head means a
     valley fold, a single barb a mountain fold; "returns" adds the open head of fold-and-unfold. */
  function foldArrow(ctx, from, to, ink, halo, { mountain = false, returns = false } = {}) {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (length < 26) return;
    let nx = -(to[1] - from[1]) / length;
    let ny = (to[0] - from[0]) / length;
    if (ny > 0) { nx = -nx; ny = -ny; }
    const bow = Math.min(64, length * 0.26);
    const mid = [(from[0] + to[0]) / 2 + nx * bow, (from[1] + to[1]) / 2 + ny * bow];
    const unit = (a, b) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    };
    const inward = (p, d) => { const u = unit(p, mid); return [p[0] + u[0] * d, p[1] + u[1] * d]; };
    const a = inward(from, 9);
    const b = inward(to, 10);
    const curve = () => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(mid[0], mid[1], b[0], b[1]); };
    ctx.lineCap = 'round';
    curve(); stroke(ctx, halo, 5, [], 0.85);
    curve(); stroke(ctx, ink, 1.8);
    const head = (tip, barbs, filled) => {
      const d = unit(mid, tip);
      const base = [tip[0] - d[0] * 11, tip[1] - d[1] * 11];
      const left = [base[0] - d[1] * 5.5, base[1] + d[0] * 5.5];
      const right = [base[0] + d[1] * 5.5, base[1] - d[0] * 5.5];
      if (barbs === 1) {
        path(ctx, [tip, left, base], true);
        fill(ctx, halo);
        stroke(ctx, ink, 1.6);
      } else {
        path(ctx, [tip, left, [base[0] + d[0] * 3, base[1] + d[1] * 3], right], true);
        fill(ctx, filled ? ink : halo);
        stroke(ctx, ink, 1.4);
      }
    };
    head(b, mountain ? 1 : 2, true);
    if (returns) head(a, 2, false);
  }

  /* ---------- notices ---------- */
  let toastTimer = 0;
  function toast(message) {
    const element = $('#toast');
    element.textContent = message;
    element.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { element.hidden = true; }, 3600);
  }
  let announceTimer = 0;
  function announce(message) {
    const element = $('#announce');
    element.textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { element.textContent = message; }, 40);
  }

  /* ---------- storage and files ---------- */
  const KEY = 'foldit.v2';
  const OLD_KEY = 'sevenfolds.v2'; /* the name this app was saved under before it became Fold It */
  const storage = {
    read() {
      let text = null;
      try { text = localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY); } catch (error) { return { data: null, damaged: false }; }
      if (!text) return { data: null, damaged: false };
      try {
        const data = JSON.parse(text);
        const ok = Boolean(data) && typeof data === 'object';
        return { data: ok ? data : null, damaged: !ok };
      } catch (error) {
        return { data: null, damaged: true };
      }
    },
    write(data) {
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (error) { /* private windows refuse; carry on */ }
    },
    clear() {
      try { localStorage.removeItem(KEY); } catch (error) { /* nothing to clear */ }
    },
    /* what the first version (then called Seven Folds) left behind, if anything */
    readVersion1() {
      try { return JSON.parse(localStorage.getItem('sevenfolds.v1')); } catch (error) { return null; }
    }
  };

  /* Inside a published claude.ai artifact a page cannot start a download itself and has
     to ask the viewer. Opened any other way, there is no window.claude and a link will do. */
  const hosted = Boolean(window.claude && typeof window.claude.use === 'function');
  const host = hosted ? window.claude.use('downloads').catch(() => null) : null;

  async function askToSave(filename, text) {
    const downloads = await host;
    if (!downloads) {
      toast('Saving files is not available in this view.');
      return;
    }
    try {
      await downloads.save({ filename, data: text });
    } catch (error) {
      if (error && error.code === 'declined') return;
      toast(error && error.code === 'rate_limited' ? 'A save is already waiting. Try again in a moment.' : 'That file could not be saved here.');
    }
  }

  function download(filename, text, type) {
    if (hosted) {
      askToSave(filename, text);
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const svgDocument = (viewBox, body) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="800" height="800" font-family="sans-serif">\n${body}\n</svg>\n`;

  SF.ui = {
    $, $$, escapeHTML, setHTML, reducedMotion, colour, forgetColours, font, SERIF, clamp, smooth, easeOut,
    fitCanvas, Camera, gestures, DASH, path, stroke, fill, circle, ring, label, foldArrow,
    toast, announce, storage, download, svgDocument
  };
})(globalThis.SF || (globalThis.SF = {}));
