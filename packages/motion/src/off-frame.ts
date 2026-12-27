/** A text the frame cuts: the sides it runs off, and the second it had come to rest there. */
export type CutText = {
  text: string;
  at: number;
  sides: string[];
  /** The same for one text, whatever a counter in it has counted to. */
  key: string;
};

/**
 * Page script that finds text cut by the frame (#1124). `offFrame.look(ms)` is called after a
 * frame `offFrame.due(ms)` asked for, five a second: reading where every text is in each frame
 * would slow the render. A text counts once it's at rest: one that slides in ends up inside,
 * one that slides out was inside before, and a ticker never rests. `offFrame.cut()` gives the
 * ones that rested cut and never whole.
 *
 * A canvas keeps no text, so what's drawn with fillText and strokeText is noted with its box, and
 * goes along when that canvas is drawn on another, as a style's layers and the kit's blur are.
 * A page with thousands of texts at once, a rain of letters or a picture made of them, isn't
 * looked at: that would slow its render, and nobody reads those as text.
 * ponytail: text drawn in WebGL or as shapes isn't seen, nor what `clip()` hides. A canvas on show
 * is taken as drawn anew by each frame that runs the page's code; one drawn once beside it isn't seen.
 */
export const offFrameWatch = `
  const offFrame = (() => {
    const EVERY = 200, REST = 150;
    /** Texts written on one canvas or in the page, and steps of work in one frame, before the page isn't looked at any more. */
    const TEXTS = 1000, MOST = 20000;
    /** Steps of work spent on layers in frames nobody looks at. */
    const SPARE = 10000;
    /** Copies of one text kept apart. */
    const COPIES = 50;
    /** Each canvas's texts: \`em\` is the letters' size and \`box\` [left, top, right, bottom], in its pixels. */
    const notes = new WeakMap();
    const sizes = new Map();
    let on = window === top, step = 0, looking = true, last = -Infinity, before = -Infinity;
    let work = 0, spare = 0;
    let tracks = new Map();
    const past = [];
    /** The texts seen at rest and whole, by key: how long the longest was. A small number that fits says nothing of a big one. */
    const wholes = new Map();
    const wasWhole = ({ key, text }) => text.length <= (wholes.get(key) ?? 0);
    /** Whether it gave up on this page, which the answer says. */
    let crowded = false;
    const giveUp = () => {
      on = false;
      crowded = true;
    };
    /** Counts \`n\` steps of work, and gives up on a page that takes too many. */
    const spend = (n) => {
      work += n;
      if (!looking) spare += n;
      if (work > MOST) giveUp();
    };
    const boxOf = (m, l, t, r, b) => {
      const xs = [], ys = [];
      for (const [x, y] of [[l, t], [r, t], [l, b], [r, b]]) {
        xs.push(m.a * x + m.c * y + m.e);
        ys.push(m.b * x + m.d * y + m.f);
      }
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    };
    /** Pulls in each side of \`box\` that \`edge\` hides within a picture this wide and high: the frame doesn't cut it there. */
    const within = (box, [l, t, r, b], w, h) => {
      if (l > 1) box[0] = Math.max(box[0], l);
      if (t > 1) box[1] = Math.max(box[1], t);
      if (r < w - 1) box[2] = Math.min(box[2], r);
      if (b < h - 1) box[3] = Math.min(box[3], b);
      return box;
    };
    /** Notes \`x\` in \`kept\`, unless it has that text there already: drawn again for its outline or its glow. */
    const first = (kept, x) => {
      const { text, em, box: [l, t, r, b] } = x;
      const same = kept.get(text);
      if (same?.length >= COPIES) return false;
      if (same?.some(({ box }) => Math.abs(box[0] + box[2] - l - r) < em * 0.2 && Math.abs(box[1] + box[3] - t - b) < em * 0.6)) return false;
      if (same) same.push(x);
      else kept.set(text, [x]);
      return true;
    };
    const add = (canvas, more, written) => {
      let had = notes.get(canvas);
      if (had?.step !== step) notes.set(canvas, (had = { step, texts: [], kept: new Map(), count: 0 }));
      for (const x of more) {
        const isNew = first(had.kept, x);
        if (isNew) had.texts.push(x);
        // A glow draws the same text on itself again and again: that costs less, and isn't more text,
        // nor is a layer drawn on another.
        const again = !isNew && had.kept.get(x.text).length < COPIES;
        if (written && !again && ++had.count > TEXTS) giveUp();
        spend(again ? 0.3 : 1);
      }
    };
    // Only a frame that's looked at needs what's on show; a layer may be drawn once and used later.
    // One drawn in every frame is only noted in those once that has cost enough. What it held is dropped then: it has moved on.
    const wanted = (c) => {
      if (!on || c.globalAlpha < 0.05) return false;
      if (looking) return true;
      if (c.canvas.isConnected) return false;
      if (spare < SPARE) return true;
      notes.delete(c.canvas);
      return false;
    };
    /** The empty room a text's font leaves at its left and right, in ems: a thin letter's is wide in some fonts. */
    const roomOf = (c, w) => {
      const em = parseFloat(/([\\d.]+)px/.exec(c.font)?.[1]) || 10;
      const rtl = c.direction === "rtl";
      const before = { left: 0, right: 1, center: 0.5, start: rtl ? 1 : 0, end: rtl ? 0 : 1 }[c.textAlign] * w.width;
      return [(before - w.actualBoundingBoxLeft) / em, (w.width - before - w.actualBoundingBoxRight) / em];
    };
    const note = (c, text, x, y, max, paint) => {
      if (!wanted(c) || !text.trim() || (typeof paint === "string" && / 0\\)$/.test(paint))) return;
      const key = [c.font, c.textAlign, c.textBaseline, c.letterSpacing, c.wordSpacing, c.direction, c.fontStretch, c.fontVariantCaps, text].join("|");
      let s = sizes.get(key);
      if (!s) {
        const w = c.measureText(text);
        s = { l: w.actualBoundingBoxLeft, r: w.actualBoundingBoxRight, room: roomOf(c, w), t: w.actualBoundingBoxAscent, b: w.actualBoundingBoxDescent, width: w.width, em: parseFloat(/([\\d.]+)px/.exec(c.font)?.[1]) || 10 };
        if (sizes.size > 5000) sizes.clear();
        sizes.set(key, s);
      }
      const k = max < s.width ? max / s.width : 1;
      const m = c.getTransform();
      add(c.canvas, [{ text, room: s.room, em: s.em * Math.hypot(m.c, m.d), box: boxOf(m, x - s.l * k, y - s.t, x + s.r * k, y + s.b) }], true);
    };
    for (const P of [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype]) {
      const { fillText, strokeText, drawImage, clearRect, reset } = P;
      P.fillText = function (text, x, y, ...max) {
        fillText.call(this, text, x, y, ...max);
        if (on) note(this, String(text), +x, +y, max[0], this.fillStyle);
      };
      P.strokeText = function (text, x, y, ...max) {
        strokeText.call(this, text, x, y, ...max);
        if (on) note(this, String(text), +x, +y, max[0], this.strokeStyle);
      };
      P.drawImage = function (image, ...at) {
        drawImage.call(this, image, ...at);
        const from = on && notes.get(image);
        if (!from || !from.texts.length || !wanted(this)) return;
        const [sx, sy, sw, sh, dx, dy, dw, dh] = at.length > 4 ? at : [0, 0, image.width, image.height, at[0], at[1], at[2] ?? image.width, at[3] ?? image.height];
        const [kx, ky] = [dw / sw, dh / sh];
        const m = this.getTransform();
        const down = Math.hypot(m.c, m.d) * Math.abs(ky);
        const edge = boxOf(m, dx, dy, dx + dw, dy + dh);
        const { width, height } = this.canvas;
        const texts = from.texts.map(({ text, room, em, box: [l, t, r, b] }) => ({
          text,
          room,
          em: em * down,
          box: within(boxOf(m, dx + (l - sx) * kx, dy + (t - sy) * ky, dx + (r - sx) * kx, dy + (b - sy) * ky), edge, width, height),
        }));
        add(this.canvas, texts);
      };
      P.reset = function () {
        notes.delete(this.canvas);
        reset.call(this);
      };
      P.clearRect = function (x, y, w, h) {
        clearRect.call(this, x, y, w, h);
        const had = on && notes.get(this.canvas);
        if (!had) return;
        spend(had.texts.length);
        const [l, t, r, b] = boxOf(this.getTransform(), x, y, x + w, y + h);
        const left = had.texts.filter(({ box }) => box[0] < l || box[1] < t || box[2] > r || box[3] > b);
        had.kept.clear();
        had.texts = left.filter((x) => first(had.kept, x));
      };
    }
    for (const C of [HTMLCanvasElement, OffscreenCanvas])
      for (const side of ["width", "height"]) {
        const d = Object.getOwnPropertyDescriptor(C.prototype, side);
        Object.defineProperty(C.prototype, side, { ...d, set(v) { notes.delete(this); d.set.call(this, v); } });
      }

    const out = ([l, t, r, b]) => {
      const by = Math.max(2, 0.004 * Math.min(innerWidth, innerHeight));
      return [l < -by && "left", t < -by && "top", r > innerWidth + by && "right", b > innerHeight + by && "bottom"].filter(Boolean);
    };
    const onCanvases = () =>
      [...document.querySelectorAll("canvas")].flatMap((el) => {
        const texts = notes.get(el)?.texts ?? [];
        if (!texts.length || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
        const at = el.getBoundingClientRect();
        const [kx, ky] = [at.width / el.width, at.height / el.height];
        return texts.map(({ text, room, em, box: [l, t, r, b] }) => {
          const box = [at.left + l * kx, at.top + t * ky, at.left + r * kx, at.top + b * ky];
          within(box, [at.left, at.top, at.right, at.bottom], innerWidth, innerHeight);
          return { text, room, em: em * ky, box };
        });
      });
    const inPage = () => {
      const found = [];
      let count = 0;
      if (!document.body) return found;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement;
        const text = n.textContent.replace(/\\s+/g, " ").trim();
        if (!text || !el || el.closest("script, style, noscript, template, canvas")) continue;
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (++count > TEXTS) return giveUp(), [];
        range.selectNodeContents(n);
        const at = range.getBoundingClientRect();
        // A line is taller than its letters.
        const spare = 0.2 * (range.getClientRects()[0]?.height ?? 0);
        const box = [at.left, at.top + spare, at.right, at.bottom - spare];
        let seen = 1;
        if (out(box).length)
          for (let p = el; p && p !== document.body; p = p.parentElement) {
            const css = getComputedStyle(p);
            seen *= css.opacity;
            if (css.overflow === "visible") continue;
            const e = p.getBoundingClientRect();
            within(box, [e.left, e.top, e.right, e.bottom], innerWidth, innerHeight);
          }
        if (seen >= 0.05) found.push({ text, em: parseFloat(getComputedStyle(el).fontSize), box });
      }
      return found;
    };
    /** Texts as they're read: a word drawn letter by letter is one, and so is one drawn twice for its outline or glow. */
    const lines = (texts) => {
      const kept = new Map();
      const all = [];
      for (const x of texts) {
        const [l, t, r, b] = x.box;
        if (!(r > l && b > t)) continue;
        if (!first(kept, x)) continue;
        const p = all.at(-1);
        const gap = p && Math.max(l - p.last[2], p.last[0] - r);
        if (p && Math.abs(p.em - x.em) < 0.1 * x.em && gap < 0.6 * x.em && gap > -0.5 * x.em && Math.min(b, p.box[3]) - Math.max(t, p.box[1]) > 0.3 * Math.min(b - t, p.box[3] - p.box[1])) {
          // Between two letters there's only the room their font leaves; a space is more.
          const [a, z] = [p.room ?? [0, 0], x.room ?? [0, 0]];
          const room = l - p.last[2] > p.last[0] - r ? a[1] + z[0] : a[0] + z[1];
          p.text += (gap > (0.12 + Math.max(0.03, room)) * x.em || /\\s$/.test(p.end) || /^\\s/.test(x.text) ? " " : "") + x.text.trim();
          p.end = x.text;
          p.last = x.box;
          p.room = x.room;
          p.box = [Math.min(p.box[0], l), Math.min(p.box[1], t), Math.max(p.box[2], r), Math.max(p.box[3], b)];
        } else all.push({ text: x.text.trim(), end: x.text, em: x.em, last: x.box, room: x.room, box: x.box });
      }
      return all;
    };
    return {
      /** Before the page's code runs for the frame at \`ms\`: whether to look at it. */
      due(ms, shown) {
        step++;
        work = 0;
        return (looking = on && shown && ms - last >= EVERY - 1);
      },
      /** The page's code is about to draw this frame, again if a font came late: what it drew before is gone. */
      fresh() {
        for (const el of document.querySelectorAll("canvas")) notes.delete(el);
      },
      /** Another tab sees the same frames, and one looking is enough. */
      off: () => (on = false),
      /** A font has loaded, so texts are another size. */
      forget: () => sizes.clear(),
      look(ms) {
        [before, last] = [last, ms];
        const [W, H] = [innerWidth, innerHeight];
        const now = new Map();
        const copies = new Map();
        for (const { text, box } of lines([...onCanvases(), ...inPage()])) {
          const [l, t, r, b] = box;
          const shows = Math.max(0, Math.min(r, W) - Math.max(l, 0)) * Math.max(0, Math.min(b, H) - Math.max(t, 0));
          if (shows < 0.1 * (r - l) * (b - t)) continue; // out of sight, or as good as
          // A counter is one text, whatever it has counted to.
          const name = text.replace(/\\d[\\d.,]*/g, "0");
          const nth = copies.get(name) ?? 0;
          copies.set(name, nth + 1);
          const key = nth ? name + "\\n" + nth : name;
          const sides = out(box);
          const had = tracks.get(key);
          const x = had?.seen === before ? had : {};
          if (had && had !== x) past.push(had);
          const most = Math.max(3, ((0.03 * Math.max(W, H)) * (ms - before)) / 1000);
          const still = had === x && box.every((v, i) => Math.abs(v - x.box[i]) <= most);
          if (!sides.length) {
            if (still) wholes.set(key, Math.max(text.length, wholes.get(key) ?? 0));
            x.since = undefined;
          } else if (!still || x.since === undefined) x.since = still ? before : ms;
          else if (ms - x.since >= REST && !(x.cut && !wasWhole(x.cut))) x.cut = { key, text, at: x.since / 1000, sides };
          now.set(key, Object.assign(x, { box, seen: ms }));
        }
        for (const [key, x] of tracks) if (!now.has(key)) past.push(x);
        tracks = now;
      },
      cut: () => [...past, ...tracks.values()].flatMap(({ cut }) => (cut && !wasWhole(cut) ? [cut] : [])),
      crowded: () => crowded,
    };
  })();
`;

/** Without the marks that turn text around, which would turn the rest of the answer too, or a space nobody can tell. */
const plain = (text: string) =>
  text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\u00a0\u202f]/g, " ");

/** What the result says about the texts each tab found cut, or nothing if there are none. */
export function offFrameWarning(found: CutText[]): string | undefined {
  const cuts = new Map<string, CutText>();
  for (const c of [...found].sort((a, b) => a.at - b.at))
    if (!cuts.has(c.key)) cuts.set(c.key, { ...c, text: plain(c.text) });
  // Once for a line that's typed out, whole, and for one that's spaced out as it comes in.
  const letters = (t: string) => t.replace(/\s/g, "");
  const texts = [...cuts.values()].filter((c, i, all) => {
    const mine = letters(c.text);
    return !all.some(({ text }, j) => {
      const other = letters(text);
      return other === mine ? j < i : other.includes(mine);
    });
  });
  if (!texts.length) return;
  const said = texts.slice(0, 5).map(({ text, at, sides }) => {
    const short = [...text].length > 60 ? `${[...text].slice(0, 59).join("")}…` : text;
    return `${JSON.stringify(short)} (${sides.join(" and ")}, from ${at.toFixed(1)} s)`;
  });
  const more = texts.length > 5 ? `, and ${texts.length - 5} more` : "";
  return `Text runs off the frame: ${said.join(", ")}${more}. If that's meant, leave it.`;
}
