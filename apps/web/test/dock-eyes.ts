import type { Page } from "./browser.ts";

/**
 * Reads the dock as it's painted: a picture of the page is put back into the page, so a colour is
 * the one behind the words, whatever drew it, and not the one a style asked for. For
 * dock-depth.integration.test.ts.
 */

/** Every theme: its name, its `data-theme` and whether the computer is dark. */
export const THEMES = [
  ["Latte", "latte", false],
  ["Frappé", "frappe", true],
  ["Macchiato", "macchiato", true],
  ["Mocha", "mocha", true],
  ["Classic by day", "classic", false],
  ["Classic at night", "classic", true],
] as const;

/** What a check found wrong, each in a few words; and how many things it looked at. */
export type Seen = { bad: string[]; count: number };

/** `window.eyes`: what the checks share, in the page. */
const EYES = `window.eyes ??= (() => {
  const one = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  /** Any CSS colour as red, green and blue in 255, and its alpha from 0 to 1. */
  const rgb = (css) => {
    one.clearRect(0, 0, 1, 1);
    one.fillStyle = css;
    one.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = one.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const light = (c) => {
    const [r, g, b] = c.map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [x, y] = [light(a), light(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const apart = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const hex = ([r, g, b]) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  /** One of the dock's own names for a colour, as it comes out there. */
  const token = (name) => {
    const probe = document.createElement("i");
    probe.style.cssText = "display:none;color:var(" + name + ")";
    document.querySelector("#dock").append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return rgb(c);
  };
  /** What of \`el\`'s box \`r\` is in sight: inside the window and every box round it that hides or scrolls. */
  const cropped = (el, r) => {
    let [l, t, x, b] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
    for (let up = el; up; up = up.parentElement) {
      if (getComputedStyle(up).overflow === "visible") continue;
      const o = up.getBoundingClientRect();
      [l, t, x, b] = [Math.max(l, o.left), Math.max(t, o.top), Math.min(x, o.right), Math.min(b, o.bottom)];
    }
    return { left: l, top: t, right: x, bottom: b, width: x - l, height: b - t };
  };
  const opacity = (el) => {
    let o = 1;
    for (let up = el; up; up = up.parentElement) o *= Number(getComputedStyle(up).opacity);
    return o;
  };
  const off = (el) => !!el.closest(':disabled, [aria-disabled="true"], [inert]');
  const name = (el) => {
    const e = el.closest("[aria-label], button, section") ?? el;
    return (e.getAttribute("aria-label") || e.textContent.trim() || e.tagName).slice(0, 40);
  };
  /** The colour painted at a point, from the last picture taken. */
  const at = (x, y) => {
    const { data, width, height, left, top } = window.picture;
    const [px, py] = [Math.floor((x - left) * devicePixelRatio), Math.floor((y - top) * devicePixelRatio)];
    const i = (Math.min(height - 1, Math.max(0, py)) * width + Math.min(width - 1, Math.max(0, px))) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const clear = (el) => rgb(getComputedStyle(el).backgroundColor)[3] === 0;
  /** The nearest of \`el\` and what's round it with a ground of its own. */
  const painted = (el) => {
    while (el && clear(el)) el = el.parentElement;
    return el;
  };
  /** The sliders with a handle, as the hexagons have a puck. */
  const sliders = () => [...document.querySelectorAll('#dock [role="slider"]:not([data-wheel])')].filter((s) => {
    const r = cropped(s, s.getBoundingClientRect());
    return r.height > 28 && r.width > 0 && !off(s);
  });
  /** Where a slider's value is along it: the middle of its handle. */
  const handle = (s) => {
    const r = s.getBoundingClientRect();
    const [v, lo, hi] = ["now", "min", "max"].map((k) => Number(s.getAttribute("aria-value" + k)));
    return { x: r.left + ((v - lo) / (hi - lo)) * r.width, y: r.top + r.height / 2, r };
  };
  return { rgb, ratio, apart, hex, token, cropped, opacity, off, name, at, clear, painted, sliders, handle, light };
})()`;

/** Stops the page's transitions, so a colour is never read half way, and gives it \`window.eyes\`. */
export async function open(page: Page) {
  await page.eval(`(() => {
    const still = document.createElement("style");
    still.textContent = "*, *::before, *::after { transition: none !important }";
    document.head.append(still);
    ${EYES};
  })()`);
}

/** Puts a theme on, and waits for its colours and for what's drawn with them. */
export async function wear(page: Page, id: string) {
  await page.eval(`document.documentElement.dataset.theme = "${id}"`);
  await settle(page);
}

/** Waits for a theme's fade, the animations and two frames, by when a canvas is drawn again. */
export async function settle(page: Page) {
  await page.until(`!("theming" in document.documentElement.dataset) &&
    [...document.querySelectorAll("#dock img")].every((i) => i.complete) &&
    document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`);
  await page.eval("new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))");
}

/** Takes the picture of the dock `eyes.at` reads, without the dock's words: what's behind them shows. */
export async function look(page: Page, words = false) {
  const part = await page.eval<{ x: number; y: number; width: number; height: number }>(`(() => {
    window.blank = document.createElement("style");
    blank.textContent = ${words} ? "" : "#dock * { -webkit-text-fill-color: transparent !important; caret-color: transparent !important }";
    document.head.append(blank);
    // And 8 px round it, for a line on its edge.
    const { left, top } = document.querySelector("#dock").getBoundingClientRect();
    const [x, y] = [Math.max(0, Math.floor(left) - 8), Math.max(0, Math.floor(top) - 8)];
    return { x, y, width: innerWidth - x, height: innerHeight - y };
  })()`);
  const png = await page.png(part);
  await page.eval(`(async () => {
    blank.remove();
    const b = await createImageBitmap(await (await fetch("data:image/png;base64,${png.toString("base64")}")).blob());
    const c = new OffscreenCanvas(b.width, b.height).getContext("2d");
    c.drawImage(b, 0, 0);
    const { data, width, height } = c.getImageData(0, 0, b.width, b.height);
    window.picture = { data, width, height, left: ${part.x}, top: ${part.y} };
  })()`);
}

/** The dock's words and numbers under 4.5:1 on what's behind them, and its errors' icons and lone ones under 3:1. */
export const faint = (page: Page) =>
  page.eval<Seen>(`(() => {
    const { rgb, ratio, hex, cropped, opacity, off, name, at } = eyes;
    const bad = new Set();
    let count = 0;
    const check = (el, colour, r, least, spots, what) => {
      const o = opacity(el);
      if (r.width <= 2 || r.height <= 2 || !o || off(el)) return;
      count++;
      const [cr, cg, cb, a] = rgb(colour);
      let [worst, on] = [99, []];
      for (const [u, v] of spots) {
        const under = at(r.left + 1 + u * (r.width - 2), r.top + 1 + v * (r.height - 2));
        const drawn = [cr, cg, cb].map((c, i) => c * a * o + under[i] * (1 - a * o));
        const got = ratio(drawn, under);
        if (got < worst) [worst, on] = [got, under];
      }
      if (worst < least) bad.add(what + " " + worst.toFixed(2) + ":1, " + hex([cr, cg, cb]) + " on " + hex(on));
    };
    const all = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((u) => [0.2, 0.5, 0.8].map((v) => [u, v]));
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]];
    const texts = document.createTreeWalker(document.querySelector("#dock"), NodeFilter.SHOW_TEXT);
    const words = document.createRange();
    while (texts.nextNode()) {
      const el = texts.currentNode.parentElement;
      if (!texts.currentNode.data.trim() || el.closest("option, style") || !el.checkVisibility({ visibilityProperty: true })) continue;
      words.selectNodeContents(texts.currentNode);
      check(el, getComputedStyle(el).color, cropped(el, words.getBoundingClientRect()), 4.5, all, '"' + texts.currentNode.data.trim().slice(0, 30) + '"');
    }
    for (const el of document.querySelectorAll('#dock :is(select, input:not([type="file"]))')) {
      const r = cropped(el, el.getBoundingClientRect());
      // A list's arrow is in its padding, right of its words.
      r.width -= parseFloat(getComputedStyle(el).paddingRight);
      check(el, getComputedStyle(el).color, r, 4.5, all, name(el));
    }
    // An arrow beside a word only repeats it, so it can be fainter.
    const alone = [...document.querySelectorAll("#dock svg.lucide")].filter(
      (el) => el.closest('[role="alert"]') || el.closest("button")?.innerText.trim() === "");
    for (const el of alone)
      check(el, getComputedStyle(el).color, cropped(el, el.getBoundingClientRect()), 3, corners, "the icon of " + name(el));
    return { bad: [...bad], count };
  })()`);

/** The sliders whose handle isn't 3:1 on the ground over its groove, or isn't an upright one. */
export const handles = (page: Page) =>
  page.eval<Seen>(`(() => {
    const { ratio, hex, at, sliders, handle, name } = eyes;
    const all = sliders();
    return { count: all.length, bad: all.flatMap((s) => {
      const { x, y, r } = handle(s);
      const ground = at(x + (x > r.left + r.width / 2 ? -14 : 14), y - 7);
      // Its ends, over and under where the groove is, and either side of its middle.
      const least = Math.min(...[[0, -7], [0, 7], [-3, -7], [3, 7]].map(([u, v]) => ratio(at(x + u, y + v), ground)));
      return least >= 3 ? [] : [name(s) + " " + least.toFixed(2) + ":1 on " + hex(ground)];
    }) };
  })()`);

/** What's picked, each a selector, with no line of the theme's own colour along its bottom edge, or one under 3:1. A picture's sky can be that colour, its ground never is. */
export const rings = (page: Page, picked: string[]) =>
  page.eval<Seen>(`(() => {
    const { apart, at, hex, ratio, token } = eyes;
    const primary = token("--primary");
    const bad = [];
    for (const css of ${JSON.stringify(picked)}) {
      const el = document.querySelector(css);
      if (!el) { bad.push("no " + css); continue; }
      const r = el.getBoundingClientRect();
      const x = r.left + r.width * 0.4;
      const on = Array.from({ length: 40 }, (_, i) => r.bottom + 6 - i / 4).filter((y) => apart(at(x, y), primary) < 40);
      if (on.length < 6) { bad.push("no ring on " + css); continue; }
      const got = ratio(primary, at(x, on[0] + 1));
      if (got < 3) bad.push(css + " " + got.toFixed(2) + ":1 on " + hex(at(x, on[0] + 1)));
    }
    return { bad, count: ${picked.length} };
  })()`);

/**
 * Where the dock's parts don't meet as they should: each tool panel and the scope is square, and
 * 1 px from the part to its left and the one over it, with the seam's colour between them.
 */
export const seams = (page: Page) =>
  page.eval<Seen>(`(() => {
    const { apart, at, painted, rgb, token, hex } = eyes;
    const [seam, raised, well] = ["--seam", "--raised", "--well"].map(token);
    const near = (a, b) => apart(a, b) <= 6;
    const bad = [];
    const dock = document.querySelector("#dock").getBoundingClientRect();
    const parts = [...document.querySelectorAll("#dock-panel section[aria-label]")].filter((s) => s.checkVisibility() && !s.parentElement.closest("section:not(#dock)"));
    for (const part of parts) {
      const [r, name] = [part.getBoundingClientRect(), part.getAttribute("aria-label")];
      const ground = rgb(getComputedStyle(part).backgroundColor);
      if (!near(ground, name === "Scope" ? well : raised)) bad.push(name + " is on " + hex(ground));
      if (getComputedStyle(part).borderRadius !== "0px") bad.push(name + " has round corners");
      const beside = [
        ["left", r.left - 6, r.top + r.height / 2, r.left - dock.left > 3, (o) => r.left - o.right],
        ["top", r.left + r.width / 2, r.top - 2, true, (o) => r.top - o.bottom],
      ];
      for (const [side, x, y, has, gap] of beside) {
        if (!has) { if (r.left - dock.left > 0.5) bad.push(name + " isn't at the dock's edge"); continue; }
        const other = painted(document.elementFromPoint(x, y));
        if (!other || other.contains(part)) { bad.push(name + " has nothing to its " + side); continue; }
        const px = gap(other.getBoundingClientRect());
        if (Math.abs(px - 1) > 0.1) bad.push(name + " is " + px.toFixed(1) + " px from what's to its " + side);
        // Between the two, the middle of the 1 px that's left.
        const line = side === "left" ? at(r.left - 0.5, y) : at(x, r.top - 0.5);
        // Over the scope it's in the tools' shadow.
        const shaded = name === "Scope" && eyes.light(line) < eyes.light(seam);
        if (!near(line, seam) && !shaded) bad.push("the seam to the " + side + " of " + name + " is " + hex(line));
      }
    }
    return { bad, count: parts.length };
  })()`);

/** What in the dock is cut off, past its edges or its part's, or scrolls. `down` false looks only sideways. */
export const fits = (page: Page, down = true) =>
  page.eval<Seen>(`(() => {
    const { name } = eyes;
    const down = ${down};
    const panel = document.querySelector("#dock-panel");
    const edge = panel.getBoundingClientRect();
    const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && el.checkVisibility(); };
    const all = [...panel.querySelectorAll("*")].filter(seen);
    const bad = [];
    for (const el of all) {
      const css = getComputedStyle(el);
      const [wide, tall] = [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight];
      if (down && /auto|scroll/.test(css.overflowY) && tall > 1) bad.push(name(el) + " scrolls " + tall + " px");
      if (/auto|scroll/.test(css.overflowX) && wide > 1 && !el.querySelector('[aria-label="References"]')) bad.push(name(el) + " scrolls sideways " + wide + " px");
      // A clip's name is as long as the clip lets it be, and a match's note opens in full.
      if (/hidden|clip/.test(css.overflowX) && wide > 1 && el.textContent.trim() && !el.closest("[data-bar], [data-ruler], summary")) bad.push(name(el) + " is cut short by " + wide + " px");
    }
    const controls = all.filter((el) => el.matches("button, input, select, canvas, img, h4, label, p, [role=slider], [role=application]") && !el.closest("[data-row], [aria-label='References']"));
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      const part = el.closest("section[aria-label]:not(#dock)")?.getBoundingClientRect() ?? edge;
      // A canvas has room round it for its glow, and a number's box hangs 5 px out of its column.
      const room = el.matches("canvas") ? 40 : 1;
      if (r.left < part.left - room || r.right > part.right + room) bad.push(name(el) + " is past the side of its part");
      if (down && (r.top < part.top - room || r.bottom > part.bottom + room || r.bottom > edge.bottom + (room - 1))) bad.push(name(el) + " is past the end of its part");
    }
    return { bad: [...new Set(bad)], count: controls.length };
  })()`);

/** What in the dock has a gradient, but for a slider's coloured track and what's still loading. */
export const gradients = (page: Page) =>
  page.eval<string[]>(`[...document.querySelectorAll("#dock, #dock *")].flatMap((el) =>
    [null, "::before", "::after"].filter((part) => {
      const { backgroundImage, borderImageSource, maskImage } = getComputedStyle(el, part);
      return /gradient/.test(backgroundImage + borderImageSource + maskImage);
    }).map((part) => {
      const slider = el.closest('[role="slider"]')?.getAttribute("aria-label") ?? "";
      return /^(Temp$|Tint$|Shifted colour's )/.test(slider) || el.closest(".skeleton") || el.matches("[data-over]") ? "" : eyes.name(el) + (part ?? "");
    })).filter(Boolean)`);

export type Control = {
  on: string;
  /** What the line is drawn round, when it isn't what has the focus. */
  round?: string;
  /** A side that has a line already. */
  but?: "top";
};
/**
 * Whether the keyboard's focus shows on each of `controls`: a line that stands out from what was
 * there (3:1), along most of each of its sides.
 */
export async function focused(page: Page, controls: Control[]) {
  const bad: string[] = [];
  await page.key("Tab"); // from here on a focus is the keyboard's
  await page.eval("document.activeElement.blur()");
  await settle(page);
  await look(page, true);
  await page.eval("window.before = window.picture; 0");
  for (const { on, round = on, but } of controls) {
    await page.until(`document.querySelector(${JSON.stringify(on)})`);
    await page.eval(`document.querySelector(${JSON.stringify(on)}).focus({ preventScroll: true })`);
    await settle(page);
    await look(page, true);
    const said = await page.eval<string>(`(() => {
      const el = document.querySelector(${JSON.stringify(on)});
      if (document.activeElement !== el || !el.matches(":focus-visible")) return "can't have the focus";
      const { left, right, top, bottom, width, height } = document.querySelector(${JSON.stringify(round)}).getBoundingClientRect();
      const now = window.picture;
      const moved = (x, y) => {
        window.picture = window.before;
        const was = eyes.at(x, y);
        window.picture = now;
        return eyes.ratio(was, eyes.at(x, y)) >= 3;
      };
      // Of 20 places along a side, how many have a line within 5 px of it, in or out.
      const steps = Array.from({ length: 20 }, (_, i) => 0.1 + (i * 0.8) / 19);
      const depth = Array.from({ length: 21 }, (_, i) => i / 2 - 5);
      const sides = {
        top: (u, d) => [left + u * width, top + d],
        bottom: (u, d) => [left + u * width, bottom + d],
        left: (u, d) => [left + d, top + u * height],
        right: (u, d) => [right + d, top + u * height],
      };
      return Object.entries(sides).filter(([side, p]) => side !== "${but}" && steps.filter((u) => depth.some((d) => moved(...p(u, d)))).length < 15)
        .map(([side]) => "none at the " + side).join(", ");
    })()`);
    if (said) bad.push(`${on}: ${said}`);
    await page.eval("document.activeElement.blur()");
  }
  return bad;
}

/**
 * What's wrong with the three heights: the tools are lighter than the row of tabs and the cuts
 * darker, by enough to be told apart, and the open tab is the tools' ground, down to the page.
 *
 * Told apart is 9 or more in `apart`, about 3 steps of 255 on each channel: the nearest two of the
 * page's own grounds, Classic's at night, are 12, and one colour twice is 0. The scope is in shadow
 * all over, which would part it from a ground of the same colour, so it's its own colour there.
 */
export const grounds = (page: Page) =>
  page.eval<string[]>(`(() => {
    const { apart, at, hex, light, rgb } = eyes;
    const box = (css) => document.querySelector("#dock-panel " + css).getBoundingClientRect();
    const corner = (r) => at(r.right - 3, r.bottom - 3);
    const tabs = [...document.querySelectorAll('#dock [role="tab"]')];
    const open = tabs.find((t) => t.ariaSelected === "true").getBoundingClientRect();
    const bed = at(tabs.at(-1).getBoundingClientRect().right + 12, open.top + open.height / 2);
    const [raised, well] = [corner(box("section[aria-label]:not([aria-label=Scope])")), corner(box("section[aria-label=Scope]"))];
    const own = rgb(getComputedStyle(document.querySelector("#dock-panel section[aria-label=Scope]")).backgroundColor);
    const said = "tabs " + hex(bed) + ", tools " + hex(raised) + ", cuts " + hex(own) + " painted " + hex(well);
    const bad = [];
    if (light(raised) <= light(bed) || light(bed) <= Math.max(light(own), light(well))) bad.push("the heights are out of order: " + said);
    if (apart(raised, bed) < 9 || apart(bed, own) < 9) bad.push("the heights look alike: " + said);
    const row = document.querySelector("#dock-panel > header").getBoundingClientRect();
    const tab = at(open.left + 4, open.bottom - 3);
    if (apart(tab, raised) > 6) bad.push("the open tab is " + hex(tab) + " and its page " + hex(raised));
    if (row.bottom - open.bottom > 1) bad.push("the open tab ends " + (row.bottom - open.bottom) + " px over its page");
    return bad;
  })()`);

/** The same on the timeline: its names and tools aren't raised, its lanes aren't cut in, or its zoom's handle is lost. */
export const tracks = (page: Page) =>
  page.eval<string[]>(`(() => {
    const { apart, at, hex, light, ratio, token } = eyes;
    const box = (css) => document.querySelector("#dock " + css).getBoundingClientRect();
    const [raised, well] = ["--raised", "--well"].map(token);
    const bad = [];
    const on = (name, x, y, ground, near) => {
      const got = at(x, y);
      if (apart(got, ground) > near) bad.push(name + " is on " + hex(got) + ", not " + hex(ground));
    };
    const [tools, zoom, lane] = ["[data-tools]", ".zoom", '[data-row="Text"]'].map(box);
    on("the tools bar", tools.left + 5, tools.top + tools.height / 2, raised, 14);
    // The shadow of the cut, or of what's over it, is on these.
    for (const row of document.querySelectorAll("#dock [data-row]")) {
      const r = row.parentElement.getBoundingClientRect();
      if (r.bottom < box("[data-line]").top) on("the name of " + row.dataset.row, r.left + 5, r.top + r.height / 2, raised, 6);
    }
    on("a track", lane.right - 30, lane.top + lane.height / 2, well, 14);
    // A contrast ratio, as near black a step in linear light is a few thousandths: the nearest, Classic's
    // at night, are 1.11:1.
    if (light(raised) <= light(well) || ratio(raised, well) < 1.05) bad.push("a track is no lower than its name");
    const handle = ratio(at(zoom.left + 5.5, zoom.top + zoom.height / 2 - 6), at(zoom.left + 40, zoom.top + zoom.height / 2 - 6));
    if (handle < 3) bad.push("the zoom's handle is " + handle.toFixed(2) + ":1");
    return bad;
  })()`);

/** The colour painted 4 px in from the left of the first `css`, halfway down, or along its bottom. */
export const painted = (page: Page, css: string, bottom = false) =>
  page.eval<string>(`(() => {
    const r = document.querySelector(${JSON.stringify(css)}).getBoundingClientRect();
    const [x, y] = ${bottom} ? [r.right - 30, r.bottom - 2] : [r.left + 4, r.top + r.height / 2];
    // Past the window's edge the picture has nothing, and \`at\` would read its last row.
    return y < innerHeight ? eyes.hex(eyes.at(x, y)) : "out of sight";
  })()`);

/** The ground each of these has of its own, or the nearest round it has, as the page computes it. */
export const coloured = (page: Page, all: Record<string, string>) =>
  page.eval<
    Record<string, string>
  >(`Object.fromEntries(Object.entries(${JSON.stringify(all)}).map(([name, css]) =>
    [name, eyes.hex(eyes.rgb(getComputedStyle(eyes.painted(document.querySelector(css))).backgroundColor))]))`);

/** With forced colours: a handle or a groove that's lost on its ground, and an open tab like the others. */
export const forced = (page: Page) =>
  page.eval<string[]>(`(() => {
    const { at, handle, name, ratio, sliders } = eyes;
    const bad = [];
    /** Whether anything between two heights at \`x\` is 3:1 on the ground at \`y\`. */
    const line = (x, from, to, ground) => {
      for (let y = from; y <= to; y += 0.5) if (ratio(at(x, y), ground) >= 3) return true;
      return false;
    };
    for (const s of sliders()) {
      const { x, y, r } = handle(s);
      const away = x > r.left + r.width / 2 ? -20 : 20;
      const ground = at(x + away, r.top + 3);
      if (!line(x, y - 11, y - 6, ground)) bad.push(name(s) + " has no handle");
      if (!line(x + away, y - 4, y + 4, ground)) bad.push(name(s) + " has no groove");
    }
    // The open tab has a line, or a ground, that the one after it hasn't.
    const [open, shut] = ["true", "false"].map((is) => {
      const r = document.querySelector('#dock [role="tab"][data-view="' + (is === "true" ? "basic" : "curves") + '"]').getBoundingClientRect();
      const ground = at(r.left + 6, r.top + 9);
      // Inside it: the dock's own edge is over every tab.
      const x = r.left + r.width / 2;
      return line(x, r.top + 0.5, r.top + 5, ground) || line(x, r.bottom - 5, r.bottom - 1, ground);
    });
    if (!open || shut) bad.push("the open tab looks like the others");
    const clip = document.querySelector('#dock [data-bar][aria-current="true"]');
    if (getComputedStyle(clip).outlineStyle !== "solid") bad.push("the picked clip looks like the others");
    return bad;
  })()`);

/**
 * How the first of each selector is drawn: its words and its padding, then each thing painted in
 * it, as "ground, radius, shadow" and its size when it's small. Colours are in hex, so another Chrome says them the same.
 */
export const drawn = (page: Page, all: Record<string, string>) =>
  page.eval<Record<string, string>>(`(() => {
    const { rgb, hex, clear } = eyes;
    const plain = (css) => css.replace(/(rgba?|oklch|oklab|color|color-mix)\\([^()]*\\)/g, (c) => {
      const [r, g, b, a] = rgb(c);
      return hex([r, g, b]) + (a < 1 ? "/" + a.toFixed(2) : "");
    }).replace(/(^|, )#000000\\/0\\.00( -?[\\d.]+px){4}( inset)?/g, "").replace(/^, /, "");
    return Object.fromEntries(Object.entries(${JSON.stringify(all)}).map(([name, css]) => {
      const el = document.querySelector(css);
      if (!el) return [name, "not there"];
      const own = getComputedStyle(el);
      const lines = [plain(own.color) + " " + own.fontWeight + (own.padding === "0px" ? "" : " in " + own.padding)];
      for (const e of [el, ...el.querySelectorAll("*")]) {
        const c = getComputedStyle(e);
        const shadow = c.boxShadow === "none" ? "" : plain(c.boxShadow);
        const edge = parseFloat(c.borderTopWidth) ? " edge " + plain(c.borderTopColor) : "";
        if (!e.checkVisibility() || (clear(e) && c.backgroundImage === "none" && !shadow && !edge)) continue;
        const image = c.backgroundImage === "none" ? "" : " picture";
        const { width, height } = e.getBoundingClientRect();
        const size = width && Math.max(width, height) <= 24 ? ", " + Math.round(width) + "x" + Math.round(height) : "";
        const corner = parseFloat(c.borderRadius) > 999 ? "round" : c.borderRadius;
        lines.push((clear(e) ? "clear" : plain(c.backgroundColor)) + image + ", " + corner + ", " + (shadow || "flat") + edge + size);
      }
      return [name, lines.join(" | ")];
    }));
  })()`);

/** Where what's inside each of these is, from its own top left corner: "x,y widthxheight" in px, and a table's columns. */
export const laid = (page: Page, all: Record<string, [box: string, inside: string]>) =>
  page.eval<Record<string, string>>(`(() =>
    Object.fromEntries(Object.entries(${JSON.stringify(all)}).map(([name, [css, inside]]) => {
      const box = document.querySelector(css);
      const el = box?.querySelector(inside);
      if (!el) return [name, "not there"];
      const [o, r] = [box.getBoundingClientRect(), el.getBoundingClientRect()];
      const size = (r) => Math.round(r.width) + "x" + Math.round(r.height);
      const columns = getComputedStyle(el.closest(".grid") ?? el).gridTemplateColumns;
      return [name, size(o) + ": " + Math.round(r.left - o.left) + "," + Math.round(r.top - o.top) + " " + size(r) + (columns === "none" ? "" : " in " + columns)];
    }))
  )()`);
