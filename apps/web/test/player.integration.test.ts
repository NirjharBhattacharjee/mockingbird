import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type launch, type Page, pickIn, sideShows } from "./browser.ts";
import { fill, pick, rows, saved, versions } from "./hand-page.ts";
import { servePage, shot } from "./serve.ts";

/**
 * The player's own controls, under the picture, and the row of renders under them, in the pinned
 * headless Chrome on the in-page fake server. The fake's clip is about 2 s long.
 */

const VIDEO = `document.querySelector("#review-panel video")`;
const BAR = `document.querySelector("[data-controls]")`;
const TRACK = `document.querySelector('[role="slider"][aria-label="Playhead"]')`;
const ROW = `document.querySelector("[data-render-row]")`;
const control = (name: string) => `${BAR}.querySelector('[aria-label="${name}"]')`;
const rect = (page: Page, el: string) =>
  page.eval<{ x: number; y: number; w: number; h: number }>(
    `(() => { const r = ${el}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`,
  );
const key = (page: Page, el: string, k: string) =>
  page.eval(
    `${el}.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`,
  );
/** Where the playhead is, as a share of the video. */
const share = (page: Page) => page.eval<number>(`${VIDEO}.currentTime / ${VIDEO}.duration`);
const press = async (page: Page, el: string, at = 0.5) => {
  const r = await rect(page, el);
  await page.mouse("down", r.x + r.w * at, r.y + r.h / 2);
  await page.mouse("up", r.x + r.w * at, r.y + r.h / 2);
};
/** Picks from the speed menu, as a person's pick reaches the page. */
const speed = (page: Page, to: number) =>
  page.eval(
    `(() => { const s = ${control("Speed")}; s.value = "${to}"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
/** Every control of the bar and the row that's on screen. */
const CONTROLS = `[...document.querySelectorAll("[data-controls], [data-render-row]")].flatMap((r) => [...r.querySelectorAll('button, select, a, input, [role="slider"]')]).filter((e) => e.offsetParent)`;
/** Counts plays and pauses from now on. */
const count = (page: Page) =>
  page.eval(
    `window.acts = []; for (const e of ["play", "pause"]) ${VIDEO}.addEventListener(e, () => acts.push(e)); 0`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the player's controls", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  const pages: Page[] = [];
  const open = async (
    o: { width?: number; height?: number; at?: string; panel?: number; dark?: boolean } = {},
    before?: string,
  ) => {
    for (const p of pages.splice(0)) await p.close();
    const page = await chrome.open("about:blank");
    pages.push(page);
    const { width = 1440, height = 900, at = "#t2", panel, dark } = o;
    await page.view({ width, height, dark });
    if (before) await page.first(before);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${at}`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // Nothing kept from the test before: the pages share one browser's storage.
    const layout = panel && { "layout.review": panel / (width - 288) };
    await page.eval(
      `localStorage.clear(); localStorage.setItem("mockingbird:prefs", ${JSON.stringify(JSON.stringify(layout ?? {}))}); window.old = true; location.reload()`,
    );
    await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
    if (width < 1024) await page.click("Tabs", "header button");
    return page;
  };
  const ready = (page: Page) => page.until(`${VIDEO}?.readyState >= 2 && ${VIDEO}.duration < 9`);

  test("under the picture, it plays, and its track and time follow the playhead", async () => {
    const page = await open();
    await ready(page);
    expect(await page.eval<boolean>(`${VIDEO}.controls`)).toBe(false);
    const picture = await rect(page, VIDEO);
    expect((await rect(page, BAR)).y).toBeGreaterThanOrEqual(picture.y + picture.h);
    await press(page, control("Play the video"));
    await page.until(control("Pause the video"));
    // Read in one frame: the track is where the video is.
    await page.until(`${VIDEO}.currentTime > 0.3`);
    const off = await page.eval<number>(`new Promise((done) => requestAnimationFrame(() =>
      done(Math.abs(parseFloat(${TRACK}.style.getPropertyValue("--at")) - ${VIDEO}.currentTime / ${VIDEO}.duration))))`);
    expect(off).toBeLessThan(0.06);
    await press(page, control("Pause the video"));
    await page.until(`${VIDEO}.paused && ${control("Play the video")}`);
    // The length the fake's clip was recorded with: under its 2 s on a busy computer (#1419).
    const length = await page.eval<number>(`${VIDEO}.duration`);
    expect(length).toBeGreaterThan(1);
    expect(length).toBeLessThan(3);
    const of = `0:0${(Math.round(length * 10) / 10).toFixed(1)}`.replace(".", "\\.");
    expect(await page.eval<string>(`${BAR}.innerText`)).toMatch(new RegExp(`0:0\\d\\.\\d / ${of}`));
    expect(await page.eval<string>(`${TRACK}.ariaValueText`)).toMatch(
      new RegExp(`^0:0\\d\\.\\d of ${of}$`),
    );
    // At both ends the knob is inside the track, in line with the picture, and the time isn't past the length.
    for (const [k, at] of [
      ["Home", 0],
      ["End", 1],
    ] as const) {
      await key(page, TRACK, k);
      await page.until(`parseFloat(${TRACK}.style.getPropertyValue("--at")) === ${at}`);
      const knob = await rect(page, `${TRACK}.querySelector("[data-knob]")`);
      const track = await rect(page, TRACK);
      expect(knob.x).toBeGreaterThanOrEqual(track.x - 0.5);
      expect(knob.x + knob.w).toBeLessThanOrEqual(track.x + track.w + 0.5);
      const [now, of] = (await page.eval<string>(`${TRACK}.ariaValueText`)).split(" of ");
      expect(at === 1 ? now : "0:00.0").toBe(at === 1 ? (of as string) : (now as string));
    }
  }, 30_000);

  test("it's followed once a frame however it's paused, and one that breaks part way stops", async () => {
    const page = await open();
    await ready(page);
    await page.eval(`${VIDEO}.loop = true`);
    await press(page, control("Play the video"));
    await page.until(`!${VIDEO}.paused && ${VIDEO}.currentTime > 0`);
    /** Frames asked for while ten are drawn. */
    const asked = () =>
      page.eval<number>(`(async () => {
        const real = window.requestAnimationFrame;
        let n = 0;
        window.requestAnimationFrame = (f) => (n++, real(f));
        for (let i = 0; i < 10; i++) await new Promise((done) => real(done));
        window.requestAnimationFrame = real;
        return n;
      })()`);
    const before = await asked();
    expect(before).toBeGreaterThan(5);
    await page.eval(
      `for (let i = 0; i < 5; i++) { ${VIDEO}.pause(); ${VIDEO}.play().catch(() => {}); } 0`,
    );
    await page.until(`!${VIDEO}.paused`);
    await Bun.sleep(100);
    expect(await asked()).toBeLessThan(before + 10);
    // The browser says a video broke without saying it stopped.
    await page.eval(`${VIDEO}.dispatchEvent(new Event("error"))`);
    await page.until(`${VIDEO}.paused && ${control("Play the video")}`);
  }, 30_000);

  test("the track is dragged by the mouse, and plays on after if it was playing", async () => {
    const page = await open();
    await ready(page);
    const r = await rect(page, TRACK);
    expect(r.h).toBeGreaterThanOrEqual(24);
    const y = r.y + 2; // its edge, not only the thin line
    await page.mouse("down", r.x + r.w / 4, y);
    await page.until(`Math.abs(${VIDEO}.currentTime / ${VIDEO}.duration - 0.25) < 0.02`);
    // Off the track, the pointer still has it.
    await page.mouse("move", r.x + r.w * 0.75, y - 60);
    await page.until(`Math.abs(${VIDEO}.currentTime / ${VIDEO}.duration - 0.75) < 0.02`);
    await page.mouse("move", r.x + r.w * 0.1, y);
    await page.mouse("up", r.x + r.w * 0.1, y);
    await page.until(`Math.abs(${VIDEO}.currentTime / ${VIDEO}.duration - 0.1) < 0.02`);
    expect(await page.eval<boolean>(`${VIDEO}.paused`)).toBe(true);
    // Let go, it no longer follows.
    await page.mouse("move", r.x + r.w * 0.9, y);
    expect(await share(page)).toBeLessThan(0.15);

    await page.eval(`${VIDEO}.loop = true; ${VIDEO}.play()`);
    await page.until(`!${VIDEO}.paused`);
    await page.mouse("down", r.x + r.w * 0.2, y);
    await page.until(`${VIDEO}.paused`);
    await page.mouse("up", r.x + r.w * 0.2, y);
    await page.until(`!${VIDEO}.paused`);

    // Another tab picked with the track still held: it isn't heard from there. What the video says
    // it did comes late, so it's read as the track is let go.
    await page.mouse("down", r.x + r.w * 0.2, y);
    await page.until(`${VIDEO}.paused`);
    await sideShows(page, "Files");
    await page.eval(
      `document.addEventListener("lostpointercapture", () => { window.after = ${VIDEO}.paused ? "paused" : "playing"; }); 0`,
    );
    await page.mouse("up", r.x + r.w * 0.2, y);
    await page.until("window.after");
    expect(await page.eval<string>("window.after")).toBe("paused");
  }, 30_000);

  test("the keys do what the browser's player did, each once", async () => {
    const page = await open();
    await ready(page);
    const near = (to: number) =>
      page.until(`Math.abs(${VIDEO}.currentTime / ${VIDEO}.duration - ${to}) < 0.005`);
    await key(page, TRACK, "End");
    await near(1);
    await key(page, TRACK, "Home");
    await near(0);
    await key(page, TRACK, "PageUp");
    await near(0.1);
    await key(page, TRACK, "ArrowRight");
    await near(0.11);
    await key(page, TRACK, "ArrowUp");
    await near(0.12);
    await key(page, TRACK, "ArrowLeft");
    await key(page, TRACK, "ArrowDown");
    await near(0.1);
    await key(page, TRACK, "PageDown");
    await near(0);

    // A click on the picture plays, and leaves the keyboard on it; a second pauses.
    await count(page);
    await press(page, VIDEO, 0.1);
    await page.until(`!${VIDEO}.paused`);
    await press(page, VIDEO, 0.1);
    await page.until(`acts.join() === "play,pause"`);
    expect(await page.eval<boolean>(`document.activeElement === ${VIDEO}`)).toBe(true);
    // Space there, and on the track and the volume: once each, though the timeline listens too.
    await page.eval("acts.length = 0");
    await key(page, VIDEO, " ");
    await page.until(`acts.join() === "play"`);
    await key(page, TRACK, " ");
    await page.until(`acts.join() === "play,pause"`);
    await key(page, control("Volume"), " ");
    await page.until(`acts.join() === "play,pause,play"`);
    await Bun.sleep(100);
    expect(await page.eval<string>("acts.join()")).toBe("play,pause,play");
    await page.eval(`${VIDEO}.pause()`);
    // The arrows on the picture: a frame at a time, as on the timeline, and the volume.
    await key(page, VIDEO, "Home");
    await near(0);
    // The fake's timeline has 60 a second.
    const at = (n: number) => page.until(`Math.abs(${VIDEO}.currentTime * 60 - ${n}) < 0.1`);
    await key(page, VIDEO, "ArrowRight");
    await at(1);
    await key(page, VIDEO, "ArrowRight");
    await at(2);
    await key(page, VIDEO, "ArrowLeft");
    await at(1);
    await key(page, VIDEO, "ArrowDown");
    await page.until(`Math.abs(${VIDEO}.volume - 0.95) < 0.001`);
    // Turned down while muted, it stays muted; turned up, it's heard.
    await page.eval(`${VIDEO}.muted = true`);
    await key(page, VIDEO, "ArrowDown");
    await page.until(`Math.abs(${VIDEO}.volume - 0.9) < 0.001`);
    expect(await page.eval<boolean>(`${VIDEO}.muted`)).toBe(true);
    await key(page, VIDEO, "ArrowUp");
    await page.until(`!${VIDEO}.muted`);
    // With the keyboard nowhere, Space is still the timeline's.
    await page.eval("acts.length = 0; document.activeElement.blur()");
    await key(page, "document.body", " ");
    await page.until(`acts.join() === "play"`);
  }, 30_000);

  test("Space pressed on each control does its own job, once", async () => {
    const page = await open();
    await ready(page);
    await count(page);
    const acts = async (el: string, want: string) => {
      await page.eval(`acts.length = 0; ${el}.focus()`);
      await page.key(" ");
      if (want) await page.until(`acts.join() === "${want}"`);
      await Bun.sleep(100);
      expect(await page.eval<string>("acts.join()")).toBe(want);
    };
    await acts(control("Play the video"), "play");
    await acts(control("Pause the video"), "pause");
    await acts(TRACK, "play");
    await acts(control("Volume"), "pause");
    await acts(VIDEO, "play");
    await acts(control("Mute"), "");
    expect(await page.eval<boolean>(`${VIDEO}.muted`)).toBe(true);
    await acts(VIDEO, "pause");
  }, 30_000);

  test("S splits at the player after a click on the picture", async () => {
    const page = await open();
    await ready(page);
    await press(page, VIDEO, 0.1);
    await page.until(`!${VIDEO}.paused && ${VIDEO}.currentTime > 0.5`);
    await press(page, VIDEO, 0.1);
    await page.until(`${VIDEO}.paused && document.activeElement === ${VIDEO}`);
    const clips = `document.querySelectorAll('[data-row="Clips"] [data-bar]').length`;
    const had = await page.eval<number>(clips);
    expect(had).toBeGreaterThan(0);
    await key(page, VIDEO, "s");
    await page.until(`${clips} === ${had + 1}`);
  }, 30_000);

  test("a click on a mark picks it and doesn't play", async () => {
    const page = await open();
    await ready(page);
    await page.until(`document.querySelector('[data-mark="captions"]')`);
    await count(page);
    await press(page, `document.querySelector('[data-mark="captions"]')`);
    await page.until(
      `document.querySelector('[data-mark="captions"]').getAttribute("aria-pressed") === "true"`,
    );
    // Dragged and let go over the picture, it's still only the mark's.
    const r = await rect(page, `document.querySelector('[data-mark="captions"]')`);
    await page.mouse("down", r.x + r.w / 2, r.y + r.h / 2);
    await page.mouse("move", r.x + r.w / 2, r.y - 20);
    await page.mouse("move", r.x + r.w / 2, r.y - 40);
    await page.mouse("up", r.x + r.w / 2, r.y - 40);
    await Bun.sleep(100);
    expect(await page.eval<number>("acts.length")).toBe(0);
  }, 30_000);

  test("the volume, mute and speed are kept over a new render and a new visit", async () => {
    const page = await open();
    await ready(page);
    const state = `[${VIDEO}.volume, ${VIDEO}.muted, ${VIDEO}.playbackRate].join()`;
    await page.eval(`${control("Volume")}.focus()`);
    for (let n = 0; n < 4; n++) await page.key("ArrowLeft");
    await page.until(`Math.abs(${VIDEO}.volume - 0.8) < 0.001`);
    await press(page, control("Mute"));
    await page.until(`${VIDEO}.muted && ${control("Mute")}.ariaPressed === "true"`);
    await speed(page, 1.5);
    await page.until(`${state} === "0.8,true,1.5"`);

    await page.eval(`window.was = ${VIDEO}; 0`);
    await page.click("Render a preview", "button:not(:disabled)");
    await page.until(`${VIDEO} && ${VIDEO} !== window.was && ${VIDEO}.readyState >= 1`);
    expect(await page.eval<string>(state)).toBe("0.8,true,1.5");
    expect(await page.eval<string>(`${control("Speed")}.value`)).toBe("1.5");
    await press(page, control("Mute"));
    await page.until(`${state} === "0.8,false,1.5"`);

    await page.eval("window.old = true; location.reload()");
    await page.until(`!window.old && ${VIDEO}?.readyState >= 1`);
    expect(await page.eval<string>(state)).toBe("0.8,false,1.5");
  }, 30_000);

  test("the bar says how loud a new render is, when another window changed it", async () => {
    const page = await open();
    await ready(page);
    const muted = (is: boolean) =>
      page.until(`${VIDEO}.muted === ${is} && ${control("Mute")}.ariaPressed === "${is}"`);
    await press(page, control("Mute"));
    await muted(true);
    // The other window turns the sound on, all the way up, as every new player starts.
    await page.eval(`(() => {
      const key = "mockingbird:prefs";
      const all = { ...JSON.parse(localStorage.getItem(key)), "player.muted": false, "player.volume": 1 };
      localStorage.setItem(key, JSON.stringify(all));
      dispatchEvent(new StorageEvent("storage", { key }));
      window.was = ${VIDEO};
    })()`);
    await page.click("Render a preview", "button:not(:disabled)");
    await page.until(`${VIDEO} && ${VIDEO} !== window.was && ${VIDEO}.readyState >= 1`);
    await muted(false);
    expect(await page.eval<string>(`${control("Volume")}.value`)).toBe("1");
    await press(page, control("Mute"));
    await muted(true);
  }, 30_000);

  test("full screen takes the picture and the bar, and isn't offered where it can't be", async () => {
    const page = await open();
    await ready(page);
    await press(page, control("Full screen"));
    await page.until(`document.fullscreenElement?.contains(${BAR})`);
    expect(await page.eval<boolean>(`document.fullscreenElement.contains(${VIDEO})`)).toBe(true);
    await page.until(control("Leave full screen"));
    // The bar is on screen under the picture, which grew.
    await page.until(`${VIDEO}.getBoundingClientRect().width > 800`);
    const bar = await rect(page, BAR);
    const picture = await rect(page, VIDEO);
    expect(bar.y).toBeGreaterThanOrEqual(picture.y + picture.h);
    expect(bar.y + bar.h).toBeLessThanOrEqual(900);
    await shot(page, "full-screen");
    await press(page, control("Play the video"));
    await page.until(`!${VIDEO}.paused`);
    // Clicked in or out of it, Space plays and pauses, and doesn't go back.
    await page.key(" ");
    await page.until(`${VIDEO}.paused`);
    await press(page, control("Leave full screen"));
    await page.until(`!document.fullscreenElement && ${control("Full screen")}`);
    await page.until(`document.activeElement === ${VIDEO}`);
    await page.key(" ");
    await page.until(`!${VIDEO}.paused`);
    expect(await page.eval<boolean>("!document.fullscreenElement")).toBe(true);
    // A double click on the picture, as in the browser's own player.
    const twice = () =>
      page.eval(`${VIDEO}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await page.until(control("Pause the video"));
    await press(page, control("Pause the video")); // the page has to have been used
    await twice();
    await page.until(`document.fullscreenElement?.contains(${BAR})`);
    await twice();
    await page.until("!document.fullscreenElement");

    const none = await open(
      {},
      `Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false })`,
    );
    await ready(none);
    expect(await none.eval<boolean>(`!${control("Full screen")}`)).toBe(true);
  }, 30_000);

  test("on a phone, full screen is the whole screen, and the picture isn't held to half of it", async () => {
    const page = await open({ width: 390, height: 844, at: "&shape=9x16#t2" });
    await ready(page);
    expect((await rect(page, VIDEO)).h).toBeLessThanOrEqual(844 / 2 + 1);
    await press(page, control("Full screen"));
    await page.until(`document.fullscreenElement?.contains(${BAR})`);
    await page.until(`${VIDEO}.getBoundingClientRect().height > 600`);
    const bar = await rect(page, BAR);
    expect(bar.y + bar.h).toBeGreaterThan(800);
    expect(bar.y + bar.h).toBeLessThanOrEqual(844);
  }, 30_000);

  test("a file that won't play says so in words", async () => {
    const page = await open();
    await ready(page);
    const said = `document.querySelector('[data-player] [role="alert"]')?.innerText`;
    expect(await page.eval<boolean>(`!${said}`)).toBe(true);
    const marks = `document.querySelectorAll("[data-mark]").length`;
    await page.until(`${marks} > 0`);
    await page.eval(
      `window.src = ${VIDEO}.src; ${VIDEO}.src = URL.createObjectURL(new Blob(["not a video"], { type: "video/webm" })); 0`,
    );
    await page.until(said);
    expect(await page.eval<string>(said)).toBe(
      "This video can't be played. Its file may have been moved or deleted.",
    );
    // Nor are there marks behind the words, for Tab to land on.
    expect(await page.eval<number>(marks)).toBe(0);
    await shot(page, "wont-play");
    // One that loads after all takes the words away.
    await page.eval(`${VIDEO}.src = window.src`);
    await page.until(`!${said}`);
  }, 30_000);

  test("the render's name is plain with one, and a menu with more", async () => {
    const page = await open({ at: "#t4" });
    await page.click("Render a preview", "#review-panel button:not(:disabled)");
    await page.until(`${ROW}?.innerText.includes("just now")`);
    expect(
      await page.eval<number>(`${ROW}.querySelectorAll('[aria-haspopup="menu"]').length`),
    ).toBe(0);
    await page.click("Render a preview", "#review-panel button:not(:disabled)");
    const menu = `${ROW}.querySelector('[aria-haspopup="menu"]')`;
    await page.until(menu);
    expect(await page.eval<string>(`${menu}.innerText`)).toMatch(/^Preview · /);
    // The dot isn't read out, so the words on each side of it have a space of their own.
    const heard = `(() => { const m = ${menu}.cloneNode(true); for (const e of m.querySelectorAll("[aria-hidden]")) e.remove(); return m.textContent; })()`;
    expect(await page.eval<string>(heard)).toMatch(/^Preview +just now/);
    await press(page, menu);
    await page.until(`document.querySelectorAll('[role="menuitem"]').length === 2`);
  }, 30_000);

  // A wide font as well, about as wide as the one Linux gives the page.
  const wide = `addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--font-ui", 'Verdana, "DejaVu Sans", sans-serif'))`;
  for (const [panel, lines, font] of [
    [360, 2, "own"],
    [484, 1, "own"],
    [360, 2, "wide"],
    [444, 1, "wide"], // about the narrowest that's one line, with the least room for words
    [484, 1, "wide"],
  ] as const) {
    test(`at ${panel} px in ${font === "wide" ? "a wide" : "its own"} font the row is ${lines === 1 ? "one line" : "two lines"}, as tall through a render`, async () => {
      const page = await open({ at: "#t4", panel }, font === "wide" ? wide : undefined);
      expect(
        (
          await page.eval<string>(`getComputedStyle(${ROW} ?? document.body).fontFamily`)
        ).startsWith("Verdana"),
      ).toBe(font === "wide");
      const width = `document.querySelector("#review-panel").getBoundingClientRect().width`;
      expect(Math.abs((await page.eval<number>(width)) - panel)).toBeLessThan(2);
      await page.click("Render the full video", "#review-panel button:not(:disabled)");
      await page.until(`${ROW}?.innerText.includes("Final")`);
      await page.until(`${ROW}.querySelectorAll("[data-make]:not(:disabled)").length === 2`);
      // Everything in it is inside the panel, on as many lines as said.
      const look = () =>
        page.eval<{ h: number; tops: number; out: boolean }>(`(() => {
          const r = ${ROW}.getBoundingClientRect();
          const on = [...${ROW}.children].map((e) => Math.round(e.getBoundingClientRect().top));
          // The bar is in the gap under the row, 4 px of the 8 there are.
          const out = [...${ROW}.querySelectorAll("a, button, span, [role=progressbar]")].some((e) => {
            const b = e.getBoundingClientRect();
            if (e.closest(".sr-only") || !b.width) return false;
            return b.left < r.left - 9 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 4.5;
          });
          return { h: r.height, tops: new Set(on).size, out };
        })()`);
      const idle = await look();
      expect(idle).toEqual({ h: lines === 1 ? 32 : 68, tops: lines, out: false });
      await shot(page, `row-${panel}-${font}`);
      await page.eval("window.holdFake = true");
      await page.eval(`${ROW}.querySelector("[data-make]:last-of-type").focus()`);
      await page.click("Render the full video", "#review-panel button:not(:disabled)");
      await page.until(`${ROW}.innerText.includes("Making the full video, 80%")`);
      const stop = `${ROW}.querySelector('[aria-label="Stop making the full video"]')`;
      expect(await page.eval<boolean>(`!!${stop}`)).toBe(true);
      expect(await look()).toEqual(idle);
      // The button pressed has gone, and the keyboard is still in the row.
      expect(await page.eval<boolean>(`${ROW}.contains(document.activeElement)`)).toBe(true);
      await shot(page, `row-${panel}-${font}-rendering`);
      await page.eval(`${stop}.focus(); ${stop}.click()`);
      await page.until(`!${ROW}.querySelector('[role="progressbar"]')`);
      expect(await look()).toEqual(idle);
      expect(await page.eval<boolean>(`document.activeElement.matches("[data-make]")`)).toBe(true);

      await page.eval("window.holdFake = true");
      await page.click("Render the full video", "#review-panel button:not(:disabled)");
      await page.until(`${ROW}.innerText.includes("Making the full video, 80%")`);
      // A change made meanwhile has more to say, all of it in sight and clear of the bar.
      const change = async (size: string) => {
        const start = await versions(page);
        await pick(page, "Text", "Episode 12");
        await fill(page, "Size", size);
        await saved(page, start);
      };
      /** The row once it says `words`, as tall as ever and with the words whole. */
      const says = async (words: string, name: string) => {
        const said = `[...${ROW}.querySelectorAll("span")].find((s) => s.textContent.endsWith("${words}") && !s.querySelector("span"))`;
        await page.until(said);
        expect(await look()).toEqual(idle);
        expect(
          await page.eval<boolean>(
            `${said}.scrollHeight <= ${said}.clientHeight + 1 && ${said}.scrollWidth <= ${said}.clientWidth + 1`,
          ),
        ).toBe(true);
        await shot(page, `row-${panel}-${font}-${name}`);
      };
      await rows(page);
      await change("2");
      await says("Full video, 80%. Your change shows next.", "waiting");
      // Stopped, the change's preview starts at once, and the keyboard is still in the row.
      await page.eval(`${stop}.focus(); ${stop}.click()`);
      await page.until(`${ROW}.innerText.includes("Making a preview")`);
      expect(await page.eval<boolean>(`${ROW}.contains(document.activeElement)`)).toBe(true);
      await page.eval("delete window.holdFake");
      await page.until(`!${ROW}.querySelector('[role="progressbar"]')`);

      // Nor does one that waits for another video on the computer, or a change after it (#1360):
      // here beside the full video from before, which has a button of its own in the row.
      await pickIn(page, '[data-render-row] [aria-haspopup="menu"]', "Final");
      await page.until(`${ROW}.querySelector("a[download]")`);
      await page.eval("window.busyFake = true");
      await page.click("Render the full video", "#review-panel button:not(:disabled)");
      await says("Waiting for another video to finish", "turn");
      await change("1");
      await says("Full video, waiting. Your change shows next.", "turn-waiting");
    }, 30_000);
  }

  for (const width of [360, 900]) {
    test(`every control is 40 px at ${width} px, and none goes past the panel`, async () => {
      const page = await open({ width, height: 740 });
      await ready(page);
      // The full video, which can be saved as well.
      await pickIn(page, '[data-render-row] [aria-haspopup="menu"]', "Final");
      await page.until(`${ROW}.querySelector("a[download]")`);
      const found = await page.eval<{ name: string; h: number; left: number; right: number }[]>(
        `${CONTROLS}.map((e) => { const b = e.getBoundingClientRect(); return { name: e.ariaLabel ?? e.innerText, h: b.height, left: b.left, right: b.right }; })`,
      );
      expect(found.length).toBeGreaterThan(6);
      expect(found.filter((e) => e.h < 40)).toEqual([]);
      const panel = await rect(page, `document.querySelector("#review-panel")`);
      expect(
        found.filter((e) => e.left < panel.x || e.right > panel.x + panel.w).map((e) => e.name),
      ).toEqual([]);
    }, 30_000);
  }
});
