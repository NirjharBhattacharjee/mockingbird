import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { scan } from "./axe.ts";
import { dockShows, type launch, type Page } from "./browser.ts";
import { clips, fill, history, pick, press, q, saved, versions } from "./hand-page.ts";
import { servePage } from "./serve.ts";

/**
 * The Timeline tab's tracks and the bar over them, on the fake (`?fake`) in the pinned Chrome: each
 * clip's voice stays where it's heard whatever is done to the clip, and what the bar does.
 * `&tracks=` is the fake's other timelines (dev/fake-tracks.ts).
 */

/** A bar and its wave: where they are along, in seconds of the video, and what the wave says it drew. */
type Heard = {
  id: string;
  /** From the bar's left edge to its right. */
  at: [number, number];
  state: string;
  start: number;
  end: number;
  from: number;
  to: number;
  /** How wide the drawing is, in px. */
  drawn: number;
};
const ZOOM = `document.querySelector("#dock [data-zoom]")`;
const SLIDER = q('input[aria-label="Zoom"]');
const TIME = q("[data-timecode]");
const SPLIT = q('[data-hand="Split here"]');

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the timeline's tracks", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let close: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof Bun.serve>;
  let last: Page | undefined;

  beforeAll(async () => {
    ({ server, chrome, close } = await servePage());
  });
  afterAll(() => close?.());

  const open = async (at = "", size: { width: number; height: number; dark?: boolean } = WIDE) => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view(size);
    await page.goto(`http://127.0.0.1:${server.port}/?fake${at}#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    if (size.width >= 1024) await dockShows(page, "Timeline");
    await page.until(q('[data-row="Voice"] [data-voice]'));
    return page;
  };
  const WIDE = { width: 1440, height: 900 };

  /** Every voice, or every bar of a row of sounds, once two frames have been drawn. */
  const heard = (page: Page, row = "Voice") =>
    page.eval<Heard[]>(`(async () => {
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
      const row = ${q(`[data-row="${row}"]`)};
      const box = row.getBoundingClientRect();
      const length = ${lengthOf};
      return [...row.querySelectorAll("[data-wave]")].map((w) => {
        const r = w.closest("[data-voice], [data-bar]").getBoundingClientRect();
        const { wave: id, state, start, end, from, to } = w.dataset;
        return {
          id, state, start: +start, end: +end, from: +from, to: +to,
          at: [r.left, r.right].map((x) => ((x - box.left) / box.width) * length),
          drawn: w.querySelector("path").getBBox().width,
        };
      });
    })()`);
  /** Seconds, from the bar's own timecode, which on the fake is of 60 frames a second. */
  const lengthOf = `(${TIME}.innerText.split(" / ")[1].split(":").reduce((s, n, i) => s + n * [3600, 60, 1, 1 / 60][i], 0))`;
  /** Where each clip is seen, in seconds, by its id. */
  const seen = (page: Page) =>
    page.eval<Record<string, [number, number]>>(`(() => {
      const row = ${q('[data-row="Clips"]')};
      const box = row.getBoundingClientRect();
      return Object.fromEntries([...row.querySelectorAll("[data-bar]")].map((b) => {
        const r = b.getBoundingClientRect();
        return [b.dataset.bar, [r.left, r.right].map((x) => ((x - box.left) / box.width) * ${lengthOf})];
      }));
    })()`);
  const close2 = (a: number[], b: number[]) => {
    for (const [i, n] of a.entries()) expect(Math.abs(n - (b[i] as number))).toBeLessThan(0.05);
  };
  const click = async (page: Page, x: number, y: number) => {
    await page.mouse("down", x, y);
    await page.mouse("up", x, y);
  };
  /** The middle of what `el` finds, or `share` of the way along it. */
  const point = (page: Page, el: string, share = 0.5) =>
    page.eval<{ x: number; y: number }>(`(() => {
      const r = ${el}.getBoundingClientRect();
      return { x: r.left + r.width * ${share}, y: r.top + r.height / 2 };
    })()`);
  const slide = (page: Page, to: number) =>
    page.eval(`(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(${SLIDER}, "${to}");
      ${SLIDER}.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
  const zoomed = (page: Page) => page.eval<number>(`Number(${ZOOM}.dataset.zoom)`);

  test("each voice stays under its clip, through a zoom, a scroll, a trim, a split, a move and going back", async () => {
    const page = await open();
    /** Every voice as long and in the place its clip is, but for the J cut into "The laugh". */
    const under = async (jcut?: [string, string]) => {
      const [where, all] = [await seen(page), await heard(page)];
      expect(all.map((h) => h.id)).toEqual(Object.keys(where));
      for (const h of all) {
        const [start, end] = where[h.id] as [number, number];
        close2(h.at, [
          start - (h.id === jcut?.[1] ? 1.5 : 0),
          end - (h.id === jcut?.[0] ? 1.5 : 0),
        ]);
      }
    };
    await page.until(`${q('[data-row="Voice"] [data-state="drawn"]')}`);
    await under(["c2", "c3"]);
    await slide(page, 0.5);
    await page.until(`${ZOOM}.dataset.zoom === "5.66"`);
    await under(["c2", "c3"]);
    await page.eval(`${ZOOM}.scrollLeft = 2000; 0`);
    await under(["c2", "c3"]);
    // What's drawn is what's in view, and the part of the file that is.
    const view = await page.eval<[number, number]>(`(() => {
      const [row, view] = [${q('[data-row="Clips"]')}, ${ZOOM}].map((e) => e.getBoundingClientRect());
      return [view.left, view.right].map((x) => ((x - row.left) / row.width) * 96);
    })()`);
    const lisbon = (await heard(page)).find((h) => h.id === "c2") as Heard;
    expect(lisbon.start).toBeLessThanOrEqual(Math.max(12, view[0]));
    expect(lisbon.end).toBeGreaterThanOrEqual(Math.min(41.5, view[1]) - 0.01);
    expect(lisbon.from - 30).toBeCloseTo(lisbon.start - 12, 1);
    await page.click("Fit", "#dock-panel button");
    await page.until(`${ZOOM}.dataset.zoom === "1.00"`);

    const start = await versions(page);
    await pick(page, "Clips", "Moving here");
    await fill(page, "Starts at", "105");
    await saved(page, start);
    await under(["c2", "c3"]);
    expect((await heard(page)).find((h) => h.id === "c4")?.from).toBeCloseTo(105, 1);

    const middle = await point(page, q('[data-bar="c4"]'));
    await click(page, middle.x, middle.y);
    await press(page, "Split here");
    await saved(page, start + 1);
    await under(["c2", "c3"]);
    const halves = (await heard(page)).filter((h) => h.from >= 105 && h.to <= 127.1);
    expect(halves).toHaveLength(2);
    expect(halves[1]?.from).toBeCloseTo(halves[0]?.to as number, 1);

    // "Last word" first: its voice goes with it.
    await pick(page, "Clips", "Last word");
    for (let n = 0; n < 5; n++) {
      await press(page, "Move earlier");
      await saved(page, start + 2 + n);
    }
    expect((await clips(page))[0]).toBe("Last word");
    const first = (await heard(page))[0] as Heard;
    close2(first.at, [0, 18]);
    // At double speed, 18 seconds of the video are 36 of the file.
    close2([first.from, first.to], [140, 176]);

    await history(page);
    // The row the last moves share opens to the first of them; the newest version goes back one.
    await page.click("Go back to this", "#review-panel button");
    await page.click("Go back", '[role="dialog"] button');
    await saved(page, start + 7);
    const [where, all] = [await seen(page), await heard(page)];
    expect(all.map((h) => h.id)).toEqual(Object.keys(where));
  }, 60_000);

  test("a voice is where it's heard: early for a J cut, on past the picture for an L cut, twice as fast at 2x", async () => {
    const page = await open("&tracks=full");
    await page.until(
      `${q('[data-row="Voice"]')}.querySelectorAll('[data-state="drawn"]').length === 5`,
    );
    const of = Object.fromEntries((await heard(page)).map((h) => [h.id, h]));
    // Opening line is seen until 0:12 and heard until 0:14, and the next waits for it.
    close2(of.c1?.at ?? [], [0, 14]);
    close2([of.c1?.from ?? 0, of.c1?.to ?? 0], [4, 18]);
    close2(of.c2?.at ?? [], [14, 41.5]);
    close2([of.c2?.from ?? 0], [32]);
    // The laugh is heard a second and a half before it's seen.
    close2(of.c3?.at ?? [], [41.5, 51]);
    close2([of.c3?.from ?? 0], [78.5]);
    expect((await seen(page)).c3?.[0]).toBeCloseTo(43, 1);
    close2([of.c5?.from ?? 0, of.c5?.to ?? 0], [140, 176]);
    expect(await page.eval<string>(`${q('[data-bar="c5"]')}.innerText`)).toContain("2x");
    expect(await page.eval<string>(`${q('[data-bar="c1"]')}.innerText`)).not.toContain("x");
    // Moving here fades in over two seconds of The laugh, on both rows and nowhere else.
    const wedges = `[...document.querySelectorAll("#dock [data-over]")].map((e) => e.closest("[data-bar], [data-voice]"))`;
    expect(
      await page.eval<string[]>(`${wedges}.map((e) => e.dataset.bar ?? e.dataset.voice)`),
    ).toEqual(["c4", "c4"]);
    // Music that starts over is drawn all along, from what's skipped of its file.
    const [piano] = await heard(page, "Sound");
    close2([piano?.start ?? 0, piano?.end ?? 0, piano?.from ?? 0, piano?.to ?? 0], [0, 96, 4, 100]);
  }, 30_000);

  test("sounds heard at once are on lanes of their own, three at most, and a lone one on one", async () => {
    const rows = `[...document.querySelectorAll("#dock [data-row]")].map((r) => [r.dataset.row, r.previousElementSibling.innerText.replace(/\\s+/g, " "), [...r.querySelectorAll("[data-bar]")].map((b) => b.dataset.bar).join()])`;
    let page = await open("&tracks=full");
    expect(await page.eval<string[][]>(rows)).toEqual([
      ["Text", "V3 Titles", "x1,x2,x3"],
      ["Overlays", "V2 Overlays", "i1,i3,i2"],
      ["Clips", "V1 Main", "c1,c2,c3,c4,c5"],
      ["Voice", "A1 Voice", ""],
      ["Sound", "A2 Music", "s1"],
      ["Sound 2", "A3 Music", "s2,s5"],
      ["Sound 3", "A4 Music", "s3,s4"],
      ["Captions", "C1 Captions", "captions"],
    ]);
    // One on the third lane is still a sound to change.
    await pick(page, "Sound 3", "Crowd");
    await page.until(q('section[aria-label="Sound: Crowd"]'));

    // Footage no one has touched is its picture, its voice and whether it has captions.
    page = await open("&tracks=plain");
    expect((await page.eval<string[][]>(rows)).map((r) => r[0])).toEqual([
      "Clips",
      "Voice",
      "Captions",
    ]);
  }, 30_000);

  test("a press on a voice selects its clip and moves the player there, and both are marked", async () => {
    const page = await open();
    const at = await point(page, q('[data-voice="c4"]'));
    await click(page, at.x, at.y);
    await page.until(q('section[aria-label="Clip: Moving here"]'));
    const marked = `[...document.querySelectorAll("#dock .face[data-on]")].map((f) => f.parentElement.dataset.bar ?? f.parentElement.dataset.voice)`;
    expect(await page.eval<string[]>(marked)).toEqual(["c4", "c4"]);
    // 0:51 to 1:18, so its middle is at 1:04.5.
    expect(await page.eval<string>(`${TIME}.innerText`)).toMatch(/^00:01:04:\d\d \/ 00:01:36:00$/);
    // S is the timeline's still, with the voice clicked.
    const before = (await clips(page)).length;
    await page.eval(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true }))`,
    );
    await page.until(
      `${q('[data-row="Clips"]')}.querySelectorAll("[data-bar]").length === ${before + 1}`,
    );
  }, 30_000);

  test("a voice heard before its picture can be listened to from there", async () => {
    const page = await open("&tracks=full");
    // Heard from 0:41.5 and seen from 0:43. A twentieth along its 9.5 s is before the picture.
    const at = await point(page, q('[data-voice="c3"]'), 0.05);
    await click(page, at.x, at.y);
    await page.until(q('section[aria-label="Clip: The laugh"]'));
    expect(await page.eval<string>(`${TIME}.innerText`)).toMatch(/^00:00:4[12]:/);
  }, 30_000);

  test("a selected clip that fades in is ringed all round, and its voice isn't cut on a slant", async () => {
    const page = await open("&tracks=full");
    await pick(page, "Clips", "Moving here");
    const cut = (of: string) =>
      page.eval<string[]>(
        `[".face", ".face-body"].map((c) => getComputedStyle(${q(of)}.querySelector(c)).clipPath.slice(0, 7))`,
      );
    expect(await cut('[data-bar="c4"]')).toEqual(["none", "polygon"]);
    expect(await cut('[data-voice="c4"]')).toEqual(["none", "none"]);
  }, 30_000);

  test("with more tracks than fit, there's a sign of them, and the ruler and the scrollbar stay", async () => {
    const page = await open("&tracks=full", { width: 1280, height: 760 });
    await pick(page, "Clips", "Moving here");
    await page.until(q("[data-more]"));
    await slide(page, 0.4);
    await page.until(`${ZOOM}.scrollWidth > ${ZOOM}.clientWidth`);
    const places = () =>
      page.eval<number[]>(`(() => {
        const [box, ruler, row] = [${ZOOM}, ${q("[data-ruler]")}, ${q('[data-row="Clips"]')}].map((e) => e.getBoundingClientRect());
        // A press on the ruler is still the ruler's, and not on what's scrolled up under it.
        const on = document.elementFromPoint(box.left + 300, ruler.top + 11).closest("[data-ruler]");
        const line = ${q("[data-line]")}.getBoundingClientRect();
        return [ruler.top - box.top, line.top - box.bottom, on ? 1 : 0, row.top];
      })()`);
    const [top, gap, ruler, row] = await places();
    expect([top, gap, ruler]).toEqual([0, 0, 1]);
    await page.eval(`${ZOOM}.scrollTop = 1000; 0`);
    await page.until(`!${q("[data-more]")}`);
    const after = await places();
    expect(after.slice(0, 3)).toEqual([0, 0, 1]);
    expect(after[3]).toBeLessThan((row ?? 0) - 20);
  }, 30_000);

  test("Tab to a bar under the names scrolls it clear of them", async () => {
    const page = await open();
    await slide(page, 0.15);
    const [title, view] = [q('[data-bar="x1"]'), ZOOM].map((e) => `${e}.getBoundingClientRect()`);
    await page.eval(`${q('button[title="Show the whole video"]')}.focus(); 0`);
    // The first title is at the view's left edge, and ends before the names do.
    await page.eval(`${ZOOM}.scrollLeft += ${title}.left - ${view}.left - 2; 0`);
    expect(await page.eval<number>(`${title}.right - ${view}.left`)).toBeLessThan(104);
    await page.key("Tab");
    expect(await page.eval<string>("document.activeElement.dataset.bar")).toBe("x1");
    await page.until(`${title}.left - ${view}.left >= 103`, 3000);
  }, 30_000);

  test("Tab meets each clip once, and the voices not at all", async () => {
    const page = await open();
    await page.eval(`${q('[data-tools] button[aria-label="Play"]')}.focus()`);
    const stops: string[] = [];
    for (let n = 0; n < 24; n++) {
      await page.key("Tab");
      const stop = await page.eval<string>(`(() => {
        const e = document.activeElement;
        const row = e.closest("#dock [data-row]")?.dataset.row;
        return e.closest("#dock") ? (row ? row + " " : "") + (e.dataset.bar ?? e.ariaLabel ?? e.innerText) : "";
      })()`);
      if (!stop) break;
      stops.push(stop);
    }
    // At 0:00 there's nothing to split, and no closer out than all of it.
    expect(stops).toEqual([
      "Zoom",
      "Zoom in",
      ...["x1", "x2", "x3"].map((id) => `Text ${id}`),
      ...["i1", "i3", "i2"].map((id) => `Overlays ${id}`),
      ...["c1", "c2", "c3", "c4", "c5"].map((id) => `Clips ${id}`),
      "Sound s1",
      "Captions captions",
    ]);
    expect(
      await page.eval<boolean>(`!!${q('[data-row="Voice"]')}.closest("[aria-hidden=true]")`),
    ).toBe(true);
  }, 30_000);

  test("a sound that can't be read is a line, and everything else works", async () => {
    const page = await open("&nowaves");
    await page.until(
      `[...document.querySelectorAll("#dock [data-wave]")].every((w) => w.dataset.state === "none")`,
    );
    const start = await versions(page);
    await pick(page, "Clips", "The laugh");
    await press(page, "Delete");
    await saved(page, start);
    expect(await clips(page)).not.toContain("The laugh");
    expect(
      await page.eval<number>(`document.querySelectorAll('#dock [role="alert"]').length`),
    ).toBe(0);
  }, 30_000);

  test("a clip is at the same place along on every tab, zoomed and scrolled too, and with more tracks than fit", async () => {
    const places = `[...${q('[data-row="Clips"]')}.querySelectorAll("[data-bar]")].map((b) => { const r = b.getBoundingClientRect(); return [r.left, r.width]; })`;
    for (const size of [WIDE, { width: 1024, height: 760 }]) {
      const page = await open("&tracks=full", size);
      for (const to of [0, 0.6]) {
        await slide(page, to);
        await page.until(`${ZOOM}.dataset.zoom === "${(32 ** to).toFixed(2)}"`);
        // Where it's scrolled to is kept as the page hears of it, which is with the next frame.
        if (to)
          await page.eval(
            `new Promise((r) => { ${ZOOM}.addEventListener("scroll", () => setTimeout(r), { once: true }); ${ZOOM}.scrollLeft = 700; })`,
          );
        const was = await page.eval<number[][]>(places);
        for (const tab of ["Basic", "Match"]) {
          await dockShows(page, tab);
          await page.until(`${q('[data-row="Clips"]')}?.ariaLabel === "Clips"`);
          // It starts at the same place, and ends there too but for the space a grading page keeps after it.
          const now = await page.eval<number[][]>(places);
          expect(now.map(([x]) => x)).toEqual(was.map(([x]) => x));
          for (const [i, [, width = 0]] of now.entries())
            expect(Math.abs(width + 2 - (was[i]?.[1] ?? 0))).toBeLessThan(0.1);
        }
        await dockShows(page, "Timeline");
        await page.until(q("[data-tools]"));
        expect(await page.eval<number[][]>(places)).toEqual(was);
      }
    }
  }, 60_000);

  test("an hour zoomed in to five seconds draws no wave past the view and half of it each side", async () => {
    const page = await open("&tracks=hour");
    await slide(page, 1);
    await page.until(`${ZOOM}.dataset.zoom === "720.00"`);
    for (const share of [0, 0.4, 1]) {
      await page.eval(`${ZOOM}.scrollLeft = ${ZOOM}.scrollWidth * ${share}; 0`);
      const all = [...(await heard(page)), ...(await heard(page, "Sound"))];
      const view = await page.eval<number>(`${ZOOM}.clientWidth`);
      expect(all.length).toBeGreaterThan(20);
      for (const h of all) expect(h.drawn).toBeLessThanOrEqual(view * 2 + 2);
      // The music is all along, so it's drawn from one edge of what's in sight to the other.
      const [music] = await heard(page, "Sound");
      const [from, to] = await page.eval<[number, number]>(`(() => {
        const row = ${q('[data-row="Sound"]')}.getBoundingClientRect();
        const box = ${ZOOM}.getBoundingClientRect();
        return [box.left + 104, box.right].map((x) => ((x - row.left) / row.width) * 3600);
      })()`);
      expect(music?.drawn).toBeGreaterThan(view * 0.9);
      expect(music?.start ?? to).toBeLessThanOrEqual(from + 0.1);
      expect(music?.end ?? from).toBeGreaterThanOrEqual(Math.min(3600, to) - 0.1);
    }
  }, 30_000);

  test("the zoom is about the playhead, or the middle of the view once that's out of sight", async () => {
    const page = await open();
    const head = () => page.eval<number>(`${q("[data-playhead]")}.getBoundingClientRect().left`);
    const ruler = await point(page, q("[data-ruler]"), 0.7);
    await click(page, ruler.x, ruler.y);
    const at = await head();
    await page.click("", '#dock button[aria-label="Zoom in"]');
    await page.until(`${ZOOM}.dataset.zoom === "2.00"`);
    expect(Math.abs((await head()) - at)).toBeLessThan(2);
    await slide(page, 1);
    await page.until(`${ZOOM}.dataset.zoom === "32.00"`);
    expect(Math.abs((await head()) - at)).toBeLessThan(2);
    // Far enough in, the ruler says parts of a second.
    expect(await page.eval<string>(`${q("[data-ruler]")}.innerText`)).toContain("1:07.5");
    expect(await page.eval<boolean>(`${q('button[aria-label="Zoom in"]')}.disabled`)).toBe(true);

    // The second in the middle of the view stays there.
    const middle = `(() => {
      const [row, view] = [${q('[data-row="Clips"]')}, ${ZOOM}].map((e) => e.getBoundingClientRect());
      return (((view.left + 104 + view.right) / 2 - row.left) / row.width) * 96;
    })()`;
    await page.eval(`${ZOOM}.scrollLeft = 5000; 0`);
    const was = await page.eval<number>(middle);
    await page.click("", '#dock button[aria-label="Zoom out"]');
    await page.until(`${ZOOM}.dataset.zoom === "16.00"`);
    expect(Math.abs((await page.eval<number>(middle)) - was)).toBeLessThan(0.05);

    // Let go of, the slider leaves Space to the player.
    const knob = await point(page, SLIDER, 0.3);
    await click(page, knob.x, knob.y);
    expect(await zoomed(page)).toBeLessThan(5);
    expect(await page.eval<boolean>(`document.activeElement === document.body`)).toBe(true);
  }, 30_000);

  test("Split cuts at the player, and is shut with its reason where S would refuse", async () => {
    const page = await open();
    const why = () =>
      page.eval<string>(
        `document.getElementById(${SPLIT}.getAttribute("aria-describedby"))?.innerText ?? ""`,
      );
    expect(await page.eval<boolean>(`${SPLIT}.disabled`)).toBe(true);
    expect(await why()).toStartWith("Move the player inside a clip");
    expect(await page.eval<string>(`${SPLIT}.parentElement.title`)).toBe(await why());

    // With nothing selected: it's the clip under the player that's cut.
    const start = await versions(page);
    const at = await point(page, q("[data-ruler]"), 0.3);
    await click(page, at.x, at.y);
    await page.until(`!${SPLIT}.disabled`);
    await page.eval("window.slowFake = 300");
    const button = await point(page, SPLIT);
    await click(page, button.x, button.y);
    // Off while that's saved, so a second press can't cut the timeline as it was.
    await page.until(`${SPLIT}.disabled`);
    await saved(page, start);
    expect((await clips(page)).filter((c) => c === "Why Lisbon")).toHaveLength(2);

    // The agent is working in the fake's first thread.
    await page.eval(`location.hash = "t1"`);
    await page.until(`${SPLIT}?.parentElement.title.startsWith("The agent is working")`);
    const there = await point(page, q("[data-ruler]"), 0.3);
    await click(page, there.x, there.y);
    await page.until(`${TIME}.innerText.startsWith("00:00:28")`);
    expect(await page.eval<boolean>(`${SPLIT}.disabled`)).toBe(true);
    expect(await why()).toStartWith("The agent is working");
  }, 30_000);

  test("the line under the tracks opens for what's selected or said, and shuts after", async () => {
    const page = await open();
    const line = () => page.eval<number>(`${q("[data-line]")}.offsetHeight`);
    expect(await line()).toBe(0);
    await page.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "s" }))`);
    await page.until(`${q("[data-line]")}.innerText.includes("Move the player inside a clip")`);
    expect(await line()).toBeGreaterThan(40);
    await page.until(`${q("[data-line]")}.offsetHeight === 0`, 8000);
    await pick(page, "Clips", "The laugh");
    expect(await line()).toBeGreaterThan(40);
    // Nothing is said twice: the bar has Split, and the ruler neither the time nor the length.
    expect(
      await page.eval<number>(`document.querySelectorAll('#dock [data-hand="Split here"]').length`),
    ).toBe(1);
    expect(
      await page.eval<number>(
        `document.querySelectorAll('#dock button[aria-label="Play"]').length`,
      ),
    ).toBe(1);
    expect(await page.eval<boolean>(`!${q("[data-ruler] [data-end]")}`)).toBe(true);
    // All of it shows at the dock's own height.
    expect(
      await page.eval<number>(
        `${q("[data-tracks]")}.scrollHeight - ${q("[data-tracks]")}.clientHeight`,
      ),
    ).toBe(0);
  }, 30_000);

  test("another theme and another size draw the waves again", async () => {
    const page = await open();
    await page.until(q('[data-voice="c2"] [data-state="drawn"]'));
    const path = q('[data-voice="c2"] path');
    const look = () =>
      page.eval<[string, number]>(`[getComputedStyle(${path}).fill, ${path}.getBBox().width]`);
    const [light, wide] = await look();
    await page.eval(`document.documentElement.dataset.theme = "mocha"; 0`);
    const [dark] = await look();
    expect(dark).not.toBe(light);
    await page.view({ width: 1100, height: 900 });
    await page.until(`${path}.getBBox().width < ${wide - 50}`);
    const [voice] = (await heard(page)).filter((h) => h.id === "c2");
    close2([voice?.start ?? 0, voice?.end ?? 0], [12, 41.5]);
  }, 30_000);

  test("the names on the tracks can be read in all six themes, with a clip selected", async () => {
    for (const [theme, dark] of [
      ["latte", false],
      ["frappe", true],
      ["macchiato", true],
      ["mocha", true],
      ["classic", false],
      ["classic", true],
    ] as const) {
      const page = await open("&tracks=full", { ...WIDE, dark });
      await page.eval(`document.documentElement.dataset.theme = "${theme}"; 0`);
      await pick(page, "Clips", "Moving here");
      expect({ theme, dark, found: await scan(page, "#dock") }).toEqual({ theme, dark, found: [] });
    }
  }, 60_000);

  test("the narrow window has the voices and every row tall enough for a finger, and no bar", async () => {
    const page = await openNarrow();
    const rows = await page.eval<[string, number][]>(
      `[...document.querySelectorAll("[data-row]")].map((r) => [r.dataset.row, r.offsetHeight])`,
    );
    expect(rows.map((r) => r[0])).toEqual([
      ...["Clips", "Voice", "Text", "Overlays", "Sound", "Captions"],
    ]);
    for (const [, height] of rows) expect(height).toBeGreaterThanOrEqual(40);
    expect(await page.eval<boolean>(`!document.querySelector("[data-tools]")`)).toBe(true);
    expect(await page.eval<string>(`document.querySelector("[data-end]").innerText`)).toBe("1:36");
  }, 30_000);
  const openNarrow = async () => {
    await last?.close();
    const page = await chrome.open("about:blank");
    last = page;
    await page.view({ width: 390, height: 844 });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    await page.click("Tabs", "header button");
    await page.until(`document.querySelector("[data-rows]")`);
    await page.click("All rows", "button");
    await page.until(`document.querySelector('[data-row="Voice"] [data-state="drawn"]')`);
    return page;
  };
});
