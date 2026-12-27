import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { overlays } from "../src/render/overlays.ts";

/** A page to lay as an overlay, in a home of its own, with a Chrome that never starts. */
async function withPage(run: (page: string, dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "mb-page-trimmed-"));
  const [saved, chrome] = [process.env.MOCKINGBIRD_HOME, process.env.MOCKINGBIRD_CHROME];
  process.env.MOCKINGBIRD_HOME = join(dir, "home");
  // Any program that runs: the draw below never starts it.
  process.env.MOCKINGBIRD_CHROME = process.execPath;
  try {
    const page = join(dir, "card.html");
    writeFileSync(page, "<body></body>");
    await run(page, dir);
  } finally {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
    else process.env.MOCKINGBIRD_CHROME = chrome;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a page insert a trim hid 1 s of is stepped 1 s longer, captured from there, its sounds moved (#649)", () =>
  withPage(async (page, dir) => {
    const [early, late] = [join(dir, "early.wav"), join(dir, "late.wav")];
    for (const f of [early, late]) writeFileSync(f, "");
    // Stands in for Chrome: says what it was asked to draw, makes the file, lists two sounds.
    const asked: Record<string, unknown>[] = [];
    const draw = async (options: object) => {
      asked.push(options as Record<string, unknown>);
      writeFileSync(String((options as { out: string }).out), "");
      const sounds = [
        { path: early, at: 0.5 },
        { path: late, at: 2 },
      ];
      return `${JSON.stringify({ frames: 90, sounds })}\n`;
    };
    const insert = { path: page, from: 2, to: 4, trimmed: 1 };
    const laid = await overlays([insert], { size: "320x180", fps: 30 }, () => {}, undefined, draw);
    // Stepped from its start, as its state may depend on every frame; captured from 1 s in.
    expect(asked[0]).toMatchObject({ duration: 3, start: 1 });
    expect(laid.inserts).toEqual([{ ...insert, path: expect.any(String), drawnFrom: 1 }]);
    expect(laid.sounds).toMatchObject([
      { path: early, at: 2, skip: 0.5 },
      { path: late, at: 3 },
    ]);
    expect(laid.sounds[1]).not.toHaveProperty("skip");
    // No frame time between 2.01 s and 2.02 s into the page: it isn't drawn or laid.
    const sliver = { path: page, from: 2, to: 2.01, trimmed: 2.01 };
    const none = await overlays([sliver], { size: "320x180", fps: 30 }, () => {}, undefined, draw);
    expect(none).toEqual({ inserts: [], sounds: [], warnings: [] });
    expect(asked).toHaveLength(1);
  }));

test("a page's sound from after its insert ends isn't played (#948)", () =>
  withPage(async (page, dir) => {
    const wav = join(dir, "hit.wav");
    writeFileSync(wav, "");
    const draw = async (options: object) => {
      writeFileSync(String((options as { out: string }).out), "");
      return `${JSON.stringify({ sounds: [0, 3.9, 4, 8].map((at) => ({ path: wav, at })) })}\n`;
    };
    const look = { size: "320x180", fps: 30 };
    const heard = async (more: object) => {
      const insert = { path: page, from: 10, to: 14, ...more };
      const { sounds } = await overlays([insert], look, () => {}, undefined, draw);
      return sounds.map((s) => s.at);
    };
    expect(await heard({})).toEqual([10, 13.9]);
    // Its first 4 s cut off, it shows the page's next 4: the sound at 8 s is past them.
    expect(await heard({ trimmed: 4 })).toEqual([10, 10, 10]);
  }));

test("a trimmed page insert draws each frame it's on screen for, or none (#654, #835)", () =>
  withPage(async (page) => {
    for (const [fps, trimmed, shown, none] of [
      [24, 0.043, 0.063, 0.039],
      [30, 0.034, 0.051, 0.03],
      [60, 0.017, 0.026, 0.015],
    ] as const) {
      const frames: number[] = [];
      // Counts its frames as renderHtml does, which throws when there are none to capture.
      const draw = async (options: object) => {
        const o = options as { out: string; duration: number; start: number; fps: number };
        frames.push(Math.round(o.duration * o.fps) - Math.ceil(o.start * o.fps - 1e-6));
        writeFileSync(o.out, "");
        return "{}\n";
      };
      const look = { size: "320x180", fps };
      // From a frame to past half way to the second one after it, so it's on screen for both.
      const insert = { path: page, from: 2, to: 2 + shown, trimmed };
      const laid = await overlays([insert], look, () => {}, undefined, draw);
      expect(laid.inserts).toHaveLength(1);
      expect(frames).toEqual([2]);
      // Ending before the next frame time, it has nothing to draw.
      const between = { ...insert, to: 2 + none };
      const left = await overlays([between], look, () => {}, undefined, draw);
      expect(left.inserts).toEqual([]);
      expect(frames).toEqual([2]);
    }
    // Rounded to the millisecond its end would reach 1/60 s; unrounded it stops short of it.
    const short = { path: page, from: 0, to: 0.0155, trimmed: 0.001 };
    const kept = await overlays(
      [short],
      { size: "320x180", fps: 60 },
      () => {},
      undefined,
      async () => "{}\n",
    );
    expect(kept.inserts).toEqual([]);
  }));

test("a page's warnings come with it, drawn now or before (#985)", () =>
  withPage(async (_page, dir) => {
    // In a folder the cache isn't in, or its writes would change the page's key.
    mkdirSync(join(dir, "pages"));
    const page = join(dir, "pages", "card.html");
    writeFileSync(page, "<body></body>");
    let drawn = 0;
    const draw = async (options: object) => {
      drawn++;
      writeFileSync(String((options as { out: string }).out), "");
      return `${JSON.stringify({ frames: 30, sounds: [], warnings: ["the font X isn't loaded"] })}\n`;
    };
    const lay = (to: number) =>
      overlays(
        [{ path: page, from: 0, to }],
        { size: "320x180", fps: 30 },
        () => {},
        undefined,
        draw,
      );
    const said = ["card.html: the font X isn't loaded"];
    expect((await lay(1)).warnings).toEqual(said);
    expect((await lay(1)).warnings).toEqual(said);
    expect(drawn).toBe(1);
  }));

test("pages report each frame, in order, across several, and a cached one still reports (#734)", () =>
  withPage(async (_page, dir) => {
    // Pages in a folder the cache isn't in, or its writes would change their keys.
    const [one, other] = [join(dir, "pages", "one.html"), join(dir, "pages", "other.html")];
    mkdirSync(join(dir, "pages"));
    writeFileSync(one, "<body>1</body>");
    writeFileSync(other, "<body>2</body>");
    const draw = async (
      options: object,
      _what: string,
      onFrame?: (d: number, c: number) => void,
    ) => {
      writeFileSync(String((options as { out: string }).out), "");
      for (let d = 1; d <= 4; d++) onFrame?.(d, 4);
      return `${JSON.stringify({ frames: 4 })}\n`;
    };
    const look = { size: "320x180", fps: 30 };
    const inserts = [
      { path: one, from: 0, to: 1 },
      { path: join(dir, "b-roll.mp4"), from: 1, to: 2 },
      { path: other, from: 2, to: 3 },
    ];
    const told: number[] = [];
    await overlays(
      inserts,
      look,
      () => {},
      (f) => told.push(f),
      draw,
    );
    // Two pages and a clip between them: each page's frames fill its third, ending at 1.
    expect(told).toEqual([
      0,
      0.25 / 3,
      0.5 / 3,
      0.75 / 3,
      1 / 3,
      1 / 3,
      2 / 3,
      2.25 / 3,
      2.5 / 3,
      2.75 / 3,
      1,
      1,
    ]);
    // Drawn before: no frames come, but the pages are still counted through.
    const again: number[] = [];
    await overlays(
      inserts,
      look,
      () => {},
      (f) => again.push(f),
      draw,
    );
    expect(again).toEqual([0, 1 / 3, 2 / 3, 1]);
  }));

test("saving a project or a render beside a page doesn't draw it again (#897)", () =>
  withPage(async (_page, dir) => {
    let drawn = 0;
    const draw = async (options: object) => {
      drawn++;
      writeFileSync(String((options as { out: string }).out), "");
      return "{}\n";
    };
    // In a folder of its own: the test's home, with the cache, is inside `dir`.
    const folder = join(dir, "video");
    mkdirSync(folder);
    const card = join(folder, "card.html");
    writeFileSync(card, "<body></body>");
    const inserts = [{ path: card, from: 0, to: 1 }];
    const render = () => overlays(inserts, { size: "320x180", fps: 30 }, () => {}, undefined, draw);
    const put = (name: string, text: string) => writeFileSync(join(folder, name), text);
    const project = (size: string) => JSON.stringify({ version: 1, size });
    put("project.json", project("320x180"));
    put("data.json", '{"title":"one"}');
    symlinkSync(join(folder, "gone"), join(folder, "dangling"));
    await render();

    put("project.json", project("640x360"));
    put("b.json", project("1280x720"));
    put("project-render-1.mp4", "a");
    put("project-draft-2.mp4", "b");
    put("project-render-1.srt", "c");
    put("b-sound-1.m4a", "d");
    await render();
    expect(drawn).toBe(1);

    // What the page may use is drawn from: its data, its own file, and a render it names.
    put("data.json", '{"title":"another"}');
    await render();
    expect(drawn).toBe(2);
    put("hero-render-1.mp4", "from another program");
    await render();
    expect(drawn).toBe(3);
    put("card.html", '<video src="project-render-1.mp4"></video>');
    await render();
    expect(drawn).toBe(4);
    put("project-render-1.mp4", "changed");
    await render();
    expect(drawn).toBe(5);
  }));

test("a render named in an escaped form, or by a script or style sheet, is drawn from (#897)", () =>
  withPage(async (_page, dir) => {
    let drawn = 0;
    const draw = async (options: object) => {
      drawn++;
      writeFileSync(String((options as { out: string }).out), "");
      return "{}\n";
    };
    let n = 0;
    // Each way of naming it in a folder of its own, drawn again when the render changes.
    for (const [name, file, text] of [
      ["my film", "card.html", "<video src='my%20film-render-1.mp4'>"],
      ["a&b", "card.html", "<video src='a&amp;b-render-1.mp4'>"],
      ["a&b c", "card.html", "<video src='a&#x26;b%20c-render-1.mp4'>"],
      ["a b", "card.html", "<video src='a&#37;20b-render-1.mp4'>"],
      ["a'b", "card.html", "<video src='a%27b-render-1.mp4'>"],
      ["é(1)", "card.html", "<video src='%c3%a9%281%29-render-1.mp4'>"],
      ["é", "card.html", "<video src='%C3%A9-render-1.mp4'>"],
      ["café", "card.html", "<video src='caf&eacute;-render-1.mp4'>"],
      ["my film", "lib/play.js", "v.src = '../my%20film-render-1.mp4';"],
      ["my film", "play.mjs", "v.src = 'my\\u0020film-render-1.mp4';"],
      ["my film", "card.css", "body { background: url(my\\ film-render-1.mp4) }"],
    ] as const) {
      const folder = join(dir, `video-${n++}`);
      mkdirSync(join(folder, "lib"), { recursive: true });
      const card = join(folder, "card.html");
      writeFileSync(card, "<body></body>");
      writeFileSync(join(folder, file), text);
      writeFileSync(join(folder, `${name}.json`), JSON.stringify({ version: 1 }));
      writeFileSync(join(folder, `${name}-render-1.mp4`), "a");
      const look = { size: "320x180", fps: 30 };
      const render = () =>
        overlays([{ path: card, from: 0, to: 1 }], look, () => {}, undefined, draw);
      await render();
      const before = drawn;
      writeFileSync(join(folder, `${name}-render-1.mp4`), "changed");
      await render();
      expect([name, file, drawn - before]).toEqual([name, file, 1]);
    }
  }));

test("a page that draws the footage is asked once, then drawn again only when what's under it changes (#978)", () =>
  withPage(async (_page, dir) => {
    mkdirSync(join(dir, "pages"));
    const page = join(dir, "pages", "shader.html");
    writeFileSync(page, "<body></body>");
    const asked: Record<string, unknown>[] = [];
    // Stands in for the runner: with no video, the page says it needs one and isn't drawn.
    const draw = async (options: object) => {
      const o = options as { out: string; askVideo?: boolean; video?: string; videoFrom?: number };
      asked.push({ askVideo: o.askVideo, video: !!o.video, videoFrom: o.videoFrom });
      if (o.askVideo) return `${JSON.stringify({ needsVideo: true })}\n`;
      writeFileSync(o.out, "");
      return "{}\n";
    };
    const made: string[] = [];
    const lay = async (key: string) => {
      const make = async (out: string) => {
        made.push(key);
        writeFileSync(out, "");
        return 0.5;
      };
      const laid = await overlays(
        [{ path: page, from: 0, to: 1 }],
        { size: "320x180", fps: 30 },
        () => {},
        undefined,
        draw,
        [],
        async () => ({ key, make }),
      );
      return laid.inserts[0]?.path;
    };
    const first = await lay("a");
    expect(asked).toMatchObject([{ askVideo: true }, { video: true, videoFrom: 0.5 }]);
    expect(await lay("a")).toBe(first);
    expect(made).toEqual(["a"]);
    // Another picture under it: drawn over that at once, with no need to ask.
    expect(await lay("b")).not.toBe(first);
    expect(asked).toHaveLength(3);
    expect(asked[2]).toMatchObject({ askVideo: undefined, video: true });
    // Put back, it's the drawing made before.
    expect(await lay("a")).toBe(first);
    expect(made).toEqual(["a", "b"]);
  }));
