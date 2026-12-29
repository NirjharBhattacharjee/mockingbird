import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FaceFinder } from "@mockingbird/matte/faces";
import { cancellable } from "@mockingbird/motion/children";
import { initProject, walk } from "@mockingbird/versions";
import { drawnFace, H, W } from "../../../packages/matte/test/drawn-face.ts";
import { dropFaceFinder } from "../src/colour/grade.ts";
import { colourTools } from "../src/colour/tools.ts";
import { checkEffects } from "../src/effects/filters.ts";
import type { Mask } from "../src/effects/masks.ts";
import { probe } from "../src/inspect/probe.ts";
import { mcpTools } from "../src/mcp/tools.ts";

type Effect = { name: string } & Record<string, unknown>;

/** `color_grade` on a project's footage (docs/COLOUR_FILM.md): made-up rooms, a screen and a bed of light. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("color_grade (integration)", () => {
  let dir = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  };
  /** Four seconds of a source, through `vf`. */
  const film = (name: string, source: string, vf: string) => {
    const file = join(dir, name);
    ffmpeg(
      ...["-f", "lavfi", "-i", `${source}s=640x360:r=25:d=4`, "-vf", `${vf},format=yuv420p`],
      ...["-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", file],
    );
    return file;
  };
  // Grey light falling off across a wall with a camera's noise: nothing in it is flat.
  // An end past the picture, or no seed, and ffmpeg picks its own: another wall on every run.
  const wall = "gradients=c0=0x181818:c1=0xE0E0E0:x0=0:y0=0:x1=639:y1=359:seed=1:speed=0.00001:";
  const noise = "noise=alls=10:allf=t";
  const grade = async (args: Record<string, unknown>, progress?: (done: number) => void) => {
    const tool = colourTools.find((t) => t.name === "color_grade");
    return JSON.parse(String(await tool?.run(args, { progress } as never)));
  };
  /** A project file of `clips` and whatever else, written as it is. */
  const projectOf = (name: string, clips: object[], more = {}) => {
    const file = join(dir, name, "project.json");
    mkdirSync(join(dir, name), { recursive: true });
    const known = clips.map((c, i) => ({ id: `c${i + 1}`, from: 0, to: 1, ...c }));
    const p = { version: 1, clips: known, texts: [], inserts: [], audio: [], ...more };
    writeFileSync(file, JSON.stringify(p));
    return file;
  };
  const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
  const effects = (file: string, id: string): Effect[] => {
    const { clips, inserts } = read(file);
    return [...clips, ...inserts].find((c: { id: string }) => c.id === id).effects;
  };
  const of = (file: string, id: string) => effects(file, id).find((e) => e.name === "grade");

  const run = async (name: string, args: Record<string, unknown>) => {
    const tools = mcpTools(
      async () => ({}),
      () => {},
    );
    return String(await tools.find((t) => t.name === name)?.run(args));
  };
  const edit = (project: string, ops: unknown[]) => run("edit", { project, ops });
  let project = "";
  let [room, warm] = ["", ""];
  let ids: string[] = [];
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "mb-grade-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    room = film("room.mp4", wall, noise);
    warm = film("warm.mp4", wall, `${noise},colorchannelmixer=rr=1.12:bb=0.8`);
    const screen = film("screen.mp4", "color=c=0xF6F8FA:", "drawgrid=w=40:h=22:t=2:c=0x24292E");
    project = join(dir, "edit.json");
    const clip = (path: string, from: number, more = {}) => ({
      ...{ op: "add", type: "clip", path, from, to: from + 1 },
      ...more,
    });
    await edit(project, [
      clip(room, 0),
      clip(warm, 0, {
        effects: [
          { name: "grade", grain: 0.1, temperature: 5 },
          { name: "denoise", amount: 0.3 },
        ],
      }),
      clip(room, 2),
      clip(room, 1, { effects: [{ name: "grade", saturation: 1.3 }] }),
      clip(screen, 0),
      { op: "add", type: "insert", path: warm, from: 0, to: 1, blend: "screen" },
    ]);
    const p = read(project);
    ids = [...p.clips, ...p.inserts].map((c: { id: string }) => c.id);
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  test("with the face model gone it still grades, and says so", async () => {
    const file = projectOf("faceless", [{ path: room }]);
    // An earlier test, in another file too, may have loaded it: they share one process (#1157).
    dropFaceFinder();
    const load = spyOn(FaceFinder, "load").mockRejectedValue(new Error("no such file"));
    try {
      const r = await grade({ project: file });
      expect(r).toMatchObject({
        saved: file,
        face_model: expect.stringContaining("skin's colour"),
      });
      expect(await grade({ project: file, film: "all" })).toHaveProperty("face_model");
      expect(await grade({ clip: { path: room, from: 0, to: 1 } })).toHaveProperty("face_model");
    } finally {
      load.mockRestore();
    }
    expect(await grade({ project: file })).not.toHaveProperty("face_model");
  }, 60_000);

  test("every film side by side saves nothing", async () => {
    const was = readFileSync(project, "utf8");
    const r = await grade({ project, film: "all", clips: [ids[1]] });
    expect(r).toMatchObject({ saved: null, rows: { 1: ids[1] } });
    expect(r.columns).toEqual(["before", "natural", "warm", "moody", "crisp"]);
    expect(readFileSync(project, "utf8")).toBe(was);
  }, 60_000);

  test("one call grades the footage, keeps what's somebody's own, and draws it before and after", async () => {
    const [a, b, a2, own, screen, over] = ids as [string, string, string, string, string, string];
    const r = await grade({ project });
    expect(r.saved).toBe(project);
    expect(Object.keys(r.left_alone).sort()).toEqual([own, screen, over].sort());
    expect(r.left_alone[own]).toContain("a grade of its own");
    expect(r.left_alone[screen]).toContain("a screen");
    expect(r.left_alone[over]).toContain("blended");
    expect(effects(project, own)).toEqual([{ name: "grade", saturation: 1.3 }]);
    // The two cuts from one take share everything; the other take is fitted on its own.
    expect(r.scenes.map((s: { pairs: string }) => s.pairs)).toEqual([`1: ${a} ${a2}`, `2: ${b}`]);
    expect(of(project, a)).toEqual(of(project, a2) as Effect);
    expect(of(project, b)?.gainB).toBeGreaterThan(1.02);
    // Its place, its other effect, its grain and its temperature are kept.
    expect(effects(project, b).map((e) => e.name)).toEqual(["grade", "denoise"]);
    expect(of(project, b)).toMatchObject({ grain: 0.1, temperature: 5 });
    checkEffects(effects(project, b), "effects");
    expect(r.sheets).toHaveLength(1);
    expect((await probe(r.sheets[0])).size).toBe("1528x860");
  }, 60_000);

  test("graded again it's the same grade, and a named clip takes a new one", async () => {
    const [a, b, , own] = ids as [string, string, string, string];
    const was = of(project, b);
    const again = await grade({ project });
    expect(of(project, b)).toEqual(was as Effect);
    expect(again.left_alone[own]).toContain("a grade of its own");
    const r = await grade({ project, clips: [own], film: "off", light: "white" });
    expect(r.scenes).toHaveLength(1);
    expect(of(project, own)).not.toHaveProperty("saturation");
    expect(of(project, own)).not.toHaveProperty("curve");
    // The point is read for the clips it's said to be for, and no others.
    await expect(grade({ project, white: { x: 0.9, y: 0.9 } })).rejects.toThrow("needs `clips`");
    await grade({ project, clips: [b], white: { x: 0.9, y: 0.9 } });
    expect(of(project, b)?.gainB).toBeGreaterThan(was?.gainB as number);
    expect(of(project, a)).toHaveProperty("curve");
    await expect(grade({ project, clips: ["c99"] })).rejects.toThrow("No clip c99");
  }, 60_000);

  test("what was said of a clip's light holds for every later run, until something else is said", async () => {
    const file = projectOf("light", [{ path: warm }, { path: room }]);
    const blue = () => (of(file, "c1")?.gainB as number | undefined) ?? 1;
    const both = () => [of(file, "c1"), of(file, "c2")];
    await grade({ project: file });
    const auto = blue();
    const [point, keep] = [{ white: { x: 0.8, y: 0.8 } }, { light: "keep" }];
    for (const said of [{ light: "white" }, point, keep]) {
      const [one] = (await grade({ project: file, clips: ["c1"], ...said })).scenes;
      const [was, gain] = [both(), blue()];
      if (said === keep) expect(gain).toBe(1);
      else expect(gain).toBeGreaterThan(auto + 0.05);
      // The whole project again, then the clip at another strength, in another film, and after a change by hand.
      const [again] = (await grade({ project: file })).scenes;
      expect(both()).toEqual(was);
      expect(again).toEqual(one);
      await grade({ project: file, clips: ["c1"], strength: 0.5 });
      expect(blue()).toBeCloseTo(1 + (gain - 1) / 2, 2);
      const mine = { ...(of(file, "c1") as Effect), contrast: 1.2 };
      await edit(file, [{ op: "set", id: "c1", effects: [mine] }]);
      await grade({ project: file, clips: ["c1"], strength: 1 });
      expect(of(file, "c1")).toEqual(was[0] as Effect);
      // The same clip in no project, from the grade it has.
      const clip = { path: warm, from: 0, to: 1 };
      const alone = await grade({ clip, base: of(file, "c1"), strength: 0.5 });
      expect(alone.effect.gainB ?? 1).toBeCloseTo(1 + (gain - 1) / 2, 2);
    }
    await grade({ project: file, clips: ["c1"], light: "auto" });
    expect(blue()).toBe(auto);
  }, 60_000);

  test("another film is as strong as the one before it", async () => {
    const file = projectOf("strength", [{ path: warm }]);
    await grade({ project: file, strength: 0.4 });
    const { scenes } = await grade({ project: file, film: "moody" });
    expect(scenes[0]).toMatchObject({ film: "moody", strength: 0.4 });
    const full = await grade({ project: file, film: "natural", strength: 1 });
    expect(full.scenes[0]).not.toHaveProperty("strength");
  }, 60_000);

  test("a clip that holds two scenes is said to, however long it is", async () => {
    // Two minutes that cut at 60 s: a keyframe at the cut, none near it, and none but the first.
    for (const keys of [
      [],
      ["-sc_threshold", "0", "-g", "77"],
      ["-sc_threshold", "0", "-g", "9999"],
    ]) {
      const file = join(dir, "long.mp4");
      const half = (c: string) => [
        "-f",
        "lavfi",
        "-i",
        `${wall.replaceAll("E0E0E0", c)}s=320x180:r=10:d=60`,
      ];
      ffmpeg(
        ...[...half("E0E0E0"), ...half("605040")],
        ...["-filter_complex", `[1]hflip,vflip[b];[0][b]concat,${noise},format=yuv420p`],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", ...keys, file],
      );
      const long = projectOf("long", [{ path: file, to: 120 }]);
      const [scene] = (await grade({ project: long })).scenes;
      expect(scene.doubts.join()).toContain("c1 cuts to another picture at 60 s of its file, and");
      const one = projectOf("long", [{ path: file, to: 59.5 }]);
      expect(JSON.stringify(await grade({ project: one }))).not.toContain("cuts to another");
    }
  }, 60_000);

  test("a flash isn't a cut to another picture, and a shot of a second is", async () => {
    const size = "s=320x180:r=25:d";
    const flash = `color=c=white:${size}=2`;
    const other = `${wall.replaceAll("E0E0E0", "605040")}${size}=2,hflip,vflip`;
    for (const [source, seconds, says] of [
      [flash, 1 / 25, ""],
      [flash, 4 / 25, ""],
      [other, 1, "cuts to another picture at 2, 3 s"],
    ] as const) {
      // A minute of the wall, with `source` over it from 2 s, and no keyframe but the first.
      const file = join(dir, "flash.mp4");
      ffmpeg(
        ...["-f", "lavfi", "-i", `${wall}${size}=60`, "-f", "lavfi", "-i", source],
        "-filter_complex",
        `[1]setpts=PTS+2/TB[b];[0][b]overlay=enable='between(t,1.99,${1.97 + seconds})',${noise},format=yuv420p`,
        ...["-c:v", "libx264", "-preset", "ultrafast", "-crf", "14"],
        ...["-sc_threshold", "0", "-g", "9999", file],
      );
      // Read whole, and off its keyframe. Named, since a wall this plain can be taken for a drawing.
      for (const to of [6, 60]) {
        const p = projectOf("flash", [{ path: file, to }]);
        const { scenes } = await grade({ project: p, clips: ["c1"] });
        const said = scenes[0].doubts?.join() ?? "";
        if (says) expect(said).toContain(says);
        else expect(said).not.toContain("cuts to another");
      }
    }
  }, 60_000);

  test("a face in shade gets a window of light that follows it, and one more replaces it", async () => {
    // Somebody dark against a bright wall, walking across it.
    const file = join(dir, "shade.mp4");
    const frames = Array.from({ length: 20 }, (_, i) => drawnFace(80 + 8 * i, 80, 36, 0.4, 0.93));
    const bytes = Buffer.concat(frames.map((f) => Uint8Array.from(f, (v) => Math.round(255 * v))));
    const made = Bun.spawnSync(
      [
        ...["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24"],
        ...["-s", `${W}x${H}`, "-r", "5", "-i", "-"],
        ...["-vf", `scale=640:-2,${noise},format=yuv420p`, "-r", "25", "-crf", "12", file],
      ],
      { stdin: bytes },
    );
    expect(made.stderr.toString()).toBe("");
    const shade = join(dir, "shade.json");
    await edit(shade, [{ op: "add", type: "clip", path: file, from: 0, to: 4 }]);
    const { scenes } = await grade({ project: shade, film: "warm", strength: 0.8 });
    expect(scenes[0].doubts.join()).toContain("`relight` 1 to 1.5");
    const main = of(shade, "c1") as Effect;

    const r = await grade({ project: shade, clips: ["c1"], relight: 1.5 });
    expect(r.relit.c1).toContain("the window follows them");
    expect(r).not.toHaveProperty("scenes");
    const [same, window, ...rest] = checkEffects(effects(shade, "c1"), "effects");
    expect([same, rest]).toEqual([main, []]);
    expect(window?.gammaM).toBeGreaterThan(1.2);
    const { path = [] } = (window as Effect).mask as Mask;
    expect((path.at(-1)?.x ?? 0) - (path[0]?.x ?? 0)).toBeWithin(0.3, 0.6);

    // The film and how much of it are kept by a call that says neither, and so is the window.
    const white = await grade({ project: shade, clips: ["c1"], light: "white" });
    expect(white.scenes[0].film).toBe("warm");
    expect(of(shade, "c1")).toMatchObject({ density: main.density as number });
    expect(effects(shade, "c1")[1]).toEqual(window as Effect);
    await grade({ project: shade, clips: ["c1"], relight: 0.7 });
    expect(effects(shade, "c1")).toHaveLength(2);
    expect(effects(shade, "c1")[1]?.gammaM).toBeLessThan(window?.gammaM as number);
    await grade({ project: shade, clips: ["c1"], relight: 0 });
    expect(effects(shade, "c1")).toHaveLength(1);
    await expect(grade({ project: shade, relight: 1 })).rejects.toThrow("needs `clips`");
  }, 60_000);

  test("what somebody does to the project while it's read is kept, and said", async () => {
    const file = projectOf("race", [
      { path: room },
      { path: warm },
      { path: warm, from: 2, to: 3 },
    ]);
    const own = [{ name: "grade", saturation: 1.3 }];
    const r = await grade({ project: file }, (done) => {
      if (done > 1) return;
      const p = read(file);
      p.clips[0].effects = own;
      Object.assign(p.clips[1], { to: 0.5, effects: [{ name: "denoise", amount: 0.3 }] });
      p.clips.pop();
      writeFileSync(file, JSON.stringify(p));
    });
    expect(r.left_alone).toEqual({
      c1: expect.stringContaining("changed while this ran"),
      c3: expect.stringContaining("taken out while this ran"),
    });
    expect(effects(file, "c1")).toEqual(own);
    expect(effects(file, "c2").map((e) => e.name)).toEqual(["grade", "denoise"]);
    expect(read(file).clips[1].to).toBe(0.5);
    // A window is timed from the clip's start, so one that was trimmed gets none.
    const cut = projectOf("trim", [{ path: room, to: 3 }]);
    const late = await grade({ project: cut, clips: ["c1"], light: "white" }, () => {
      const p = read(cut);
      p.clips[0].from = 1;
      writeFileSync(cut, JSON.stringify(p));
    });
    expect(late).toMatchObject({
      saved: null,
      left_alone: { c1: expect.stringContaining("start") },
    });
    // A grade changed by hand is somebody's own from then on.
    const mine = { ...(of(file, "c2") as Effect), contrast: 1.2 };
    await edit(file, [{ op: "set", id: "c2", effects: [mine] }]);
    const again = await grade({ project: file });
    expect(again.saved).toBeNull();
    expect(again.left_alone.c2).toContain("a grade of its own");
  }, 60_000);

  test("a call that's stopped, or can't draw its sheets, saves nothing and leaves nothing behind", async () => {
    const file = projectOf("stop", [{ path: room }, { path: warm }]);
    const was = readFileSync(file, "utf8");
    const sheets = () => readdirSync(tmpdir()).filter((f) => f.startsWith("mockingbird-grade-"));
    const before = sheets();
    const stop = new AbortController();
    const call = cancellable(stop.signal, () =>
      grade({ project: file }, (done) => {
        if (done === 2) stop.abort();
      }),
    );
    await expect(call).rejects.toThrow();
    expect(readFileSync(file, "utf8")).toBe(was);
    expect(sheets().filter((f) => !before.includes(f))).toEqual([]);
  }, 60_000);

  test("what it can't grade is left alone with the reason, and the rest is graded", async () => {
    const page = join(dir, "title.html");
    writeFileSync(page, "<p>Hello</p>");
    const insert = (id: string, path: string, more = {}) => ({ id, path, from: 0, to: 1, ...more });
    const inserts = [
      insert("b1", page),
      insert("b2", warm, { effects: [{ name: "chromakey" }] }),
      insert("b3", warm, { effects: [{ name: "crop", left: 0.4 }] }),
    ];
    const file = projectOf("mixed", [{ path: room }, { path: join(dir, "gone.mp4") }], {
      ...{ size: "640x360", inserts },
    });
    const r = await grade({ project: file });
    expect(r.left_alone).toEqual({
      b1: expect.stringContaining("a motion page"),
      b2: expect.stringContaining("keyed over the cut"),
      c2: expect.stringContaining("gone.mp4"),
    });
    // Before the crop, or what's under the insert would turn black where it's cut away.
    expect(effects(file, "b3").map((e) => e.name)).toEqual(["grade", "crop"]);
    const named = await grade({ project: file, clips: ["b2"] });
    expect(named).toMatchObject({ saved: null, left_alone: { b2: expect.any(String) } });
  }, 60_000);

  test("a sheet shows the picture as it's rendered, before and after, zoomed as the clip is", async () => {
    const shapes =
      "drawbox=x=60:y=40:w=90:h=60:c=0xB04030:t=fill,drawbox=x=300:y=200:w=70:h=90:c=0x3060A0";
    const still = film("still.mp4", wall, `${shapes}:t=fill`);
    const file = projectOf("sheet", [{ path: still, zoom: 1.6, focus: { x: 0.2, y: 0.2 } }], {
      ...{ size: "640x360", fps: 25, look: { skipped: true, by: "agent" } },
    });
    const render = async (name: string) => {
      const out = join(dir, "sheet", name);
      await run("render", { project: file, out });
      return out;
    };
    const plain = await render("plain.mp4");
    // Named, since a clip with no noise in it can pass for a drawing, which is left alone.
    const { sheets } = await grade({ project: file, film: "moody", clips: ["c1"] });
    const graded = await render("graded.mp4");
    const { size } = await probe(sheets[0]);
    const [w = 0, h = 0] = size.split("x").map(Number);
    /** `path`'s first frame, or the half of a sheet at `x`, small. */
    const small = (path: string, crop = "null") => {
      const vf = `${crop},scale=48:27:flags=area:in_color_matrix=bt709,format=rgb24`;
      const args = ["-i", path, "-frames:v", "1", "-vf", vf, "-f", "rawvideo", "-"];
      return Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]).stdout;
    };
    const half = (x: number) => `crop=${w / 2 - 4}:${h - 4}:${x}:0`;
    const apart = (a: Uint8Array, b: Uint8Array) =>
      a.reduce((n, v, i) => n + Math.abs(v - (b[i] as number)), 0) / a.length;
    const [before, after] = [small(sheets[0], half(0)), small(sheets[0], half(w / 2))];
    expect(apart(before, small(plain))).toBeLessThan(5);
    expect(apart(after, small(graded))).toBeLessThan(5);
    expect(apart(before, after)).toBeGreaterThan(12);
  }, 60_000);

  test("each clip is read as its project shows it: its log, its trim, its place in a split", async () => {
    const tone = async (file: string, id: string, args = {}) => {
      const { scenes } = await grade({ project: file, clips: [id], film: "off", ...args });
      return Number(scenes[0].tone.split(" ")[1]);
    };
    const log = { effects: [{ name: "grade", input: "slog3" }] };
    const two = projectOf("log", [{ path: room }, { path: room, ...log }]);
    expect(Math.abs((await tone(two, "c1")) - (await tone(two, "c2")))).toBeGreaterThan(0.05);
    expect(of(two, "c2")).toMatchObject({ input: "slog3" });
    // Dark for two seconds, then light: an insert whose first two were trimmed away is the light.
    const later = film(
      "later.mp4",
      wall,
      `${noise},eq=brightness='if(lt(t,2),-0.4,0.1)':eval=frame`,
    );
    const insert = { id: "b1", path: later, from: 0, to: 1 };
    const [start, end] = [{}, { trimmed: 2.5 }].map((more, i) =>
      projectOf(`trim${i}`, [{ path: room }], { inserts: [{ ...insert, ...more }] }),
    ) as [string, string];
    expect(await tone(end, "b1")).toBeGreaterThan((await tone(start, "b1")) + 0.2);
    // The edges of a split's two pictures aren't the video's.
    const area = { x: 0, y: 0, w: 1, h: 1 };
    const split = projectOf("split", [{ path: room }], { split: { top: area, bottom: area } });
    await grade({ project: split, film: "moody" });
    expect(of(split, "c1")).toHaveProperty("curve");
    expect(of(split, "c1")).not.toHaveProperty("vignette");
  }, 60_000);

  test("`white` is read off the clip it names, or the first in `clips`", async () => {
    const cool = film("cool.mp4", wall, `${noise},colorchannelmixer=rr=0.8:bb=1.12`);
    const blue = async (clips: string[], clip?: string) => {
      const file = projectOf("white", [{ path: warm }, { path: cool }]);
      await grade({ project: file, clips, white: { x: 0.8, y: 0.8, clip }, film: "off" });
      return of(file, "c1")?.gainB as number;
    };
    expect(await blue(["c1", "c2"])).toBeGreaterThan(1.05);
    expect(await blue(["c2", "c1"])).toBeLessThan(0.95);
    expect(await blue(["c2", "c1"], "c1")).toBeGreaterThan(1.05);
  }, 60_000);

  test("a grade is a version, and in a conversation only its own project is graded", async () => {
    const file = projectOf("kept", [{ path: room }]);
    initProject(join(dir, "kept"));
    const n = walk(join(dir, "kept")).length;
    await grade({ project: file });
    expect(walk(join(dir, "kept"))).toHaveLength(n + 1);
    process.env.MOCKINGBIRD_THREAD = join(dir, "thread");
    try {
      await expect(grade({ project: file })).rejects.toThrow("isn't one of its project files");
    } finally {
      delete process.env.MOCKINGBIRD_THREAD;
    }
  }, 60_000);

  test("a file graded with no project gives its effect and saves nothing", async () => {
    const was = readFileSync(project, "utf8");
    const r = await grade({
      clip: { path: join(dir, "warm.mp4"), from: 0, to: 2 },
      base: { exposure: 0.2 },
      film: "moody",
    });
    expect(checkEffects([r.effect], "effects")).toHaveLength(1);
    expect(r.effect).toMatchObject({ name: "grade", exposure: 0.2 });
    expect(existsSync(r.sheets[0])).toBe(true);
    expect(readFileSync(project, "utf8")).toBe(was);
  }, 60_000);
});
