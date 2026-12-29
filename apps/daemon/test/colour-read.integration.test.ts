import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { FaceFinder } from "@mockingbird/matte/faces";
import { dropFaceFinder, seeAll } from "../src/colour/grade.ts";
import { seeOnce } from "../src/colour/read/kept.ts";
import { colourTools } from "../src/colour/tools.ts";
import { mockingbirdHome } from "../src/runtime.ts";
import { colorRead, footageIn, hexes } from "./colour-read-setup.ts";

setDefaultTimeout(120_000);

/** What a reply says, in bytes. A file's path isn't counted: where that is, is the computer's own doing. */
const said = (text: string) => Buffer.byteLength(text.replace(/(^|\s)\/\S+/g, "$1"));
/** The most it may say of `n` shots shown, or `n` things measured. */
const most = { shots: (n: number) => 400 * n + 800, things: (n: number) => 300 * n + 800 };

/** `color_read` on whole projects: what it shows, what it leaves alone, how much it says and what it decodes. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("color_read (integration)", () => {
  const f = footageIn("mb-read-");
  afterAll(f.done);
  // Grey light falling off across a wall with a camera's noise: nothing in it is flat.
  const wall = (seed: number, size = "640x360") =>
    `gradients=s=${size}:c0=0x181818:c1=0xE8E8E8:x0=0:y0=0:x1=640:y1=360:speed=0.00001:seed=${seed}`;
  const noise = "noise=alls=8:allf=t";
  const warmth = "colorchannelmixer=rr=1.1:bb=0.85";
  let [room, warm] = ["", ""];
  beforeAll(() => {
    room = f.film("room.mp4", wall(1), noise, 12);
    warm = f.film("warm.mp4", wall(2), `${noise},${warmth}`, 12);
  });
  /** Each ffmpeg started while `run` runs. */
  const decodes = async <T>(run: () => Promise<T>): Promise<[T, number]> => {
    const spy = spyOn(Bun, "spawn");
    try {
      const got = await run();
      const all = spy.mock.calls.map(([cmd]) => (cmd as unknown as string[])[0]);
      return [got, all.filter((c) => c === "ffmpeg").length];
    } finally {
      spy.mockRestore();
    }
  };

  // A mid tone, and one light enough for a camera's curve to have hidden a third of its cast.
  test.each([0.6, 0.85])(
    "a neutral thing's reading at %p of a wall, taken out by temperature and tint, leaves it neutral within 0.05 stops",
    async (at) => {
      const casts = [warmth, "colorchannelmixer=rr=0.85:bb=1.1", "colorchannelmixer=gg=1.08"];
      const files = casts.map((c, i) => f.film(`cast${i}.mp4`, wall(3), `${noise},${c}`));
      const wallIn = (i: number) => ({
        name: "wall",
        clip: `c${i + 1}`,
        x: at,
        y: at,
        is: "white",
      });
      const clips = files.map((path) => ({ path }));
      const cast = (text: string, when: string) =>
        [...text.matchAll(new RegExp(`${when} (\\{[^}]*\\}) luma`, "g"))].map((m) => {
          const c = JSON.parse(m[1] as string);
          return {
            warm: (c.orange ?? 0) - (c.blue ?? 0),
            green: (c.green ?? 0) - (c.magenta ?? 0),
          };
        });
      const things = files.map((_, i) => wallIn(i));
      const { text } = await colorRead({ project: f.project("cast", clips), things });
      // Nothing has changed them, so there's no other picture to say anything of.
      expect(text.split("\n").slice(0, 3).join()).not.toContain("now");
      const read = cast(text, "camera");
      expect(read.map(({ warm }) => Math.abs(warm) > 0.5)).toEqual([true, true, false]);
      expect(read[2]?.green).toBeGreaterThan(0.2);
      const undone = clips.map((c, i) => {
        const { warm, green } = read[i] as { warm: number; green: number };
        const taken = { temperature: -100 * warm, tint: 200 * green, rolloff: 1 };
        return { ...c, effects: [{ name: "grade", ...taken }] };
      });
      const after = await colorRead({ project: f.project("undone", undone), things });
      for (const c of cast(after.text, "now")) {
        expect(Math.abs(c.warm)).toBeLessThan(0.05);
        expect(Math.abs(c.green)).toBeLessThan(0.05);
      }
      // What the camera made is what it was, whatever's done to it since.
      expect(cast(after.text, "camera")).toEqual(read);
    },
  );

  test("a still has 1280 pixels of its own, not 640 made larger", async () => {
    // Lines two pixels wide: at 640 across they'd be one grey.
    const lines = f.film(
      "lines.mp4",
      "color=c=0x404040:s=1280x720",
      "geq=lum='if(lt(mod(X,4),2),60,190)':cb=128:cr=128",
    );
    const { shown } = await colorRead({
      project: f.project("lines", [{ path: lines }]),
      clips: ["c1"],
    });
    const { rgb, w, h } = f.frame(shown[0]?.file as string);
    expect([w, h]).toEqual([1280, 720]);
    const row = Array.from({ length: 400 }, (_, x) => rgb[(360 * w + 400 + x) * 3] as number);
    const swing = row.slice(2).reduce((n, v, i) => n + Math.abs(v - (row[i] as number)), 0) / 398;
    expect(swing).toBeGreaterThan(100);
  });

  test("it says the camera and the time, never the place; hears nothing; and writes nothing", async () => {
    const tags = {
      "com.apple.quicktime.make": "Apple",
      "com.apple.quicktime.model": "iPhone 15 Pro",
      "com.apple.quicktime.creationdate": "2026-11-02T17:41:09+0600",
      "com.apple.quicktime.location.ISO6709": "+12.3456+065.4321/",
      location: "+12.3456+065.4321/",
    };
    const more = Object.entries(tags).flatMap(([k, v]) => ["-metadata", `${k}=${v}`]);
    const phone = f.film("phone.mov", wall(4), noise, 2, [
      ...more,
      "-movflags",
      "use_metadata_tags",
    ]);
    const project = f.project("phone", [{ path: phone }], { look: { mood: "calm,\n honest" } });
    const db = join(mockingbirdHome(), "data.db");
    // Opening one that's there can bring it up to date; none is made.
    const state = () => [readFileSync(project, "utf8"), existsSync(db)];
    const heard = join(mockingbirdHome(), "cache", "words");
    const words = () => (existsSync(heard) ? readdirSync(heard).length : 0);
    const was = [state(), words(), readdirSync(join(f.dir, "phone"))];
    const spy = spyOn(Bun, "spawn");
    const { text } = await colorRead({ project });
    const measured = await colorRead({
      project,
      things: [{ name: "wall", clip: "c1", x: 0.5, y: 0.5 }],
    });
    const ran = JSON.stringify(spy.mock.calls.map(([cmd]) => cmd));
    spy.mockRestore();
    expect(text.split("\n").slice(0, 2)).toEqual([
      "mood: calm, honest",
      "F1 phone.mov: Apple iPhone 15 Pro, filmed 2026-11-02 17:41 +06:00",
    ]);
    expect(text + measured.text).not.toMatch(/12\.34|65\.43|said:/);
    expect(ran).not.toMatch(/whisper|location/i);
    expect([state(), words(), readdirSync(join(f.dir, "phone"))]).toEqual(was);
  });

  test("without the face model it still answers, and says so", async () => {
    dropFaceFinder();
    const load = spyOn(FaceFinder, "load").mockRejectedValue(new Error("no such file"));
    const project = f.project("faceless", [{ path: room }, { path: warm }]);
    try {
      const { text, shown } = await colorRead({ project });
      expect(text).toContain("face_model: The face model couldn't be loaded");
      expect(shown).toHaveLength(3);
      const things = [{ name: "wall", clip: "c1", x: 0.5, y: 0.5 }];
      expect((await colorRead({ project, things })).text).toContain("face_model:");
    } finally {
      load.mockRestore();
    }
    expect((await colorRead({ project })).text).not.toContain("face_model");
  });

  test("what has no picture a camera made is listed with why, and the rest keep their numbers", async () => {
    const page = join(f.dir, "page.html");
    writeFileSync(page, "<p>Title</p>");
    const graded = [
      { name: "color", contrast: 1.2 },
      { name: "vignette", amount: 0.5 },
    ];
    const project = f.project("mixed", [{ path: room }, { path: warm, effects: graded }], {
      inserts: [
        { id: "title", path: page, from: 0, to: 1 },
        { id: "key", path: warm, from: 0, to: 1, effects: [{ name: "chromakey" }] },
        { id: "leak", path: warm, from: 0, to: 1, blend: "screen" },
        {
          id: "cut",
          path: warm,
          clip: "c1",
          from: 1,
          to: 1.8,
          box: { x: 0, y: 0, w: 0.5, h: 0.5 },
        },
      ],
    });
    const { text, shown } = await colorRead({ project });
    expect(text).toContain("not shown: title: a motion page");
    expect(text).toContain("not shown: key: it's keyed over the cut");
    expect(text).toContain("not shown: leak: it's blended over the cut");
    const lines = text.split("\n").filter((l) => /^\d /.test(l));
    expect(lines.map((l) => l.split(" ").slice(0, 4).join(" "))).toEqual([
      "1 c1 0:00.00-0:02.00 F1:",
      "2 cut 0:01.00-0:01.80 F2:",
      "3 c2 0:02.00-0:04.00 F2:",
    ]);
    expect(lines[0]).toContain("not graded");
    expect(lines[2]).toContain("graded by hand");
    expect(lines[2]).toContain("not in its still: vignette");
    // Each label stands by itself, and the strip comes first.
    expect(shown[0]?.label).toContain("shots 1 to 3");
    expect(shown[1]?.label).toMatch(/^Still of shot 1, clip c1 .*x and y are 0 to 1/);

    // Asked for by name: in the order given, with no strip, by the same numbers.
    const two = await colorRead({ project, clips: ["c2", "cut"], camera: true });
    expect(two.shown.map((s) => s.label.slice(0, 24))).toEqual([
      "Still of shot 3, clip c2",
      "Still of shot 2, clip cu",
    ]);
    expect(two.shown[0]?.label).toContain("as the camera made it");
    const things = [{ name: "title", clip: "title", x: 0.5, y: 0.5 }];
    expect(colorRead({ project, things })).rejects.toThrow(
      "things[0] is in title, which has no picture to measure: a motion page",
    );
    const none = f.project("none", [{ path: page }]);
    const empty = await colorRead({ project: none });
    expect(empty.shown).toEqual([]);
    expect(empty.text).toContain("not shown: c1: a motion page");
  });

  test("a picture too big for a reply by itself isn't put in one, even alone", async () => {
    const snow = f.film(
      "snow.mp4",
      "nullsrc=s=1280x720",
      "geq=random(1)*255:random(2)*255:random(3)*255",
    );
    const { text, shown } = await colorRead({
      project: f.project("snow", [{ path: snow }]),
      clips: ["c1"],
    });
    expect(shown).toEqual([]);
    const folder = text.match(/pictures in (.*)/)?.[1] as string;
    expect(statSync(join(folder, "still-1.jpg")).size).toBeGreaterThan(700_000);
    // Its label, with its moment, went with it.
    expect(text).toMatch(/too big together for this reply: still-1\.jpg \(c1 at [\d.]+ s\)/);
    // What was measured is all there is to show for a call, so it's made to fit.
    const things = Array.from({ length: 16 }, (_, i) => ({
      ...{ name: `spot ${i}`, clip: "c1", x: 0.1 + 0.05 * i, y: 0.5 },
    }));
    const m = await colorRead({ project: f.project("spots", [{ path: snow }]), things });
    expect(m.shown).toHaveLength(1);
    expect(m.text).toContain("the squares measured, by number, in this reply");
  });

  test("a graded clip reads as graded whatever else is on it", async () => {
    const project = f.project("cleaned", [{ path: warm }]);
    await colourTools[0]?.run({ project, film: "crisp" });
    const p = JSON.parse(readFileSync(project, "utf8"));
    p.clips[0].effects.push({ name: "denoise", amount: 0.5 }, { name: "sharpen", amount: 0.4 });
    writeFileSync(project, JSON.stringify(p));
    const { text } = await colorRead({ project });
    expect(text).toContain("F1: graded crisp; ");
    expect(text).toContain("not in its still: sharpen");
  });

  test("a film whose best moment is its start isn't taken for a photo", async () => {
    // A long take is read off its keyframes, and up to its last seconds this one has its first alone.
    const few = ["-g", "9999", "-sc_threshold", "0", "-force_key_frames", "0,45"];
    const long = f.film(
      "long.mp4",
      "color=c=0x907050:s=320x180",
      "drawbox=c=0x406080:t=fill:enable='gte(t,20)'",
      50,
      [
        ...few,
        "-movflags",
        "use_metadata_tags",
        "-metadata",
        "make=Sony",
        "-metadata",
        "model=FX3",
      ],
    );
    const project = f.project("long", [{ path: long, to: 50 }]);
    const { text, shown } = await colorRead({ project });
    expect(text).toContain("F1 long.mp4: Sony FX3");
    expect(shown[1]?.label).toContain("clip c1 at 0 s of its file");
    const wall = { name: "wall", clip: "c1", x: 0.5, y: 0.5 };
    const r = await colorRead({ project, things: [wall, { ...wall, name: "later", at: 30 }] });
    const [start, later] = hexes(r.text).map(({ now }) => now[0] > now[2]);
    expect([start, later]).toEqual([true, false]);
    expect(colorRead({ project, things: [{ ...wall, at: 51 }] })).rejects.toThrow("0 to 50 s");
  });

  test("60 shots fit a reply, and asked for again decode nothing", async () => {
    // Short cuts of three files, no two of them the same stretch.
    const third = f.film("third.mp4", wall(5), `${noise},hue=h=40:s=1.4`, 12);
    const clips = Array.from({ length: 60 }, (_, i) => {
      const from = Number((Math.floor(i / 3) * 0.55).toFixed(2));
      return { path: [room, warm, third][i % 3], from, to: from + 0.5 };
    });
    const project = f.project("sixty", clips);
    const one = await colorRead({ project });
    expect(one.bytes).toBeLessThan(1 << 20);
    expect(one.shown.slice(0, 3).map((s) => s.label.match(/shots \d+ to \d+/)?.[0])).toEqual([
      "shots 1 to 20",
      "shots 21 to 40",
      "shots 41 to 60",
    ]);
    for (const { file } of one.shown.slice(0, 3)) {
      const { w, h } = f.frame(file);
      expect(Math.max(w, h)).toBeLessThanOrEqual(1568);
      expect(statSync(file).size).toBeLessThanOrEqual(250_000);
    }
    expect(said(one.text)).toBeLessThanOrEqual(most.shots(60));
    // Each says how light it came, in the stops `exposure` takes.
    expect(
      one.text.match(/, (\d\.\d stops (dark|light)er than|as light as) most; luma/g),
    ).toHaveLength(60);

    const [again, none] = await decodes(() => colorRead({ project }));
    expect(none).toBe(0);
    expect(again.shown.map((s) => s.label)).toEqual(one.shown.map((s) => s.label));

    // A grade changed since is the shot's own: it's never the kept one's.
    const p = JSON.parse(readFileSync(project, "utf8"));
    p.clips[0].effects = [{ name: "grade", exposure: 0.5 }];
    writeFileSync(project, JSON.stringify(p));
    const [changed, few] = await decodes(() => colorRead({ project }));
    expect(changed.text.split("\n")[3]).toContain("F1: not graded; exposure 0.5; light");
    // It isn't the same picture as the others of its file any more.
    expect(changed.shown.slice(3).map((s) => s.label.slice(0, 24))).toEqual([
      "Still of shot 1, clip c1",
      "Still of shot 2, clip c2",
      "Still of shot 3, clip c3",
      "Still of shot 4, clip c4",
    ]);
    // Only what has that shot in it is drawn: its sheet, and its still.
    expect(few).toBeGreaterThan(0);
    expect(few).toBeLessThan(40);

    // The most there is to say: each thing in a clip of its own, graded, and all of them compared.
    for (const c of p.clips)
      c.effects = [{ name: "grade", temperature: 18, tint: 9, exposure: -0.3 }];
    writeFileSync(project, JSON.stringify(p));
    const things = clips.slice(0, 16).map((_, i) => ({
      ...{
        name: "a wall in the evening",
        clip: `c${i + 1}`,
        x: 0.5,
        y: 0.5,
        is: "#f0e6d2",
        at: 0.3,
      },
      ...(i > 2 ? { at: undefined } : {}),
    }));
    const m = await colorRead({ project, things });
    expect(m.shown).toHaveLength(1);
    expect(said(m.text)).toBeLessThanOrEqual(most.things(16));
    // Facts, side by side: no verdict and no order of work.
    expect(one.text + m.text).not.toMatch(/should|wrong|problem|fix |first,|bad|good/i);
  });

  test("one shot, and one thing or two, are said as briefly, with how to read them", async () => {
    const effects = [{ name: "grade", temperature: 18, tint: 9, exposure: -0.3 }];
    const clips = [warm, room].map((path) => ({ path, effects }));
    const project = f.project("few", clips);
    const alone = await colorRead({ project: f.project("alone", clips.slice(0, 1)) });
    expect(said(alone.text)).toBeLessThanOrEqual(most.shots(1));
    // The most there is to say of one: its own colour, another moment, a doubt, and what a grade did.
    const wall = { name: "cream wall", clip: "c1", x: 0.95, y: 0.95, is: "#f0e6d2", at: 0.3 };
    for (const thing of [wall, { ...wall, is: "white" }, { ...wall, is: undefined }]) {
      const { text } = await colorRead({ project, things: [thing] });
      expect(text).toMatch(/^1 cream wall.*0\.3 s\): camera .*; now .*doubt: /);
      expect(said(text)).toBeLessThanOrEqual(most.things(1));
    }
    const both = [wall, { ...wall, clip: "c2" }];
    const { text } = await colorRead({ project, things: both });
    expect(text).toContain("cream wall, against c1");
    expect(said(text)).toBeLessThanOrEqual(most.things(2));
  });

  test("two calls at once for one shot read it once", async () => {
    const clips = [0, 1, 2, 3].map((i) => ({ path: room, from: 3 * i, to: 3 * i + 0.7 }));
    const shots = clips.map((c, i) => ({
      ...{ id: `c${i}`, base: GRADE_DEFAULTS, crop: { filter: "scale=320:180", size: "320x180" } },
      ...c,
    }));
    const lost = (id: string, why: string) => {
      throw new Error(`${id}: ${why}`);
    };
    const [, alone] = await decodes(() => seeAll(shots, lost));
    const [[a, b], both] = await decodes(() =>
      Promise.all([seeOnce(shots, lost), seeOnce(shots, lost)]),
    );
    expect(both).toBe(alone);
    expect(b.map((s) => s.read)).toEqual(a.map((s) => s.read));
    // Again, with a grade put on it since: nothing is read, and the grade is the one given.
    const graded = shots.map((s) => ({ ...s, base: { ...s.base, exposure: 0.4 } }));
    const [again, none] = await decodes(() => seeOnce(graded, lost));
    expect(none).toBe(0);
    expect(again.map((s) => s.base.exposure)).toEqual([0.4, 0.4, 0.4, 0.4]);
  });

  test("things in one clip say what they say together, and in two lights that they don't agree", async () => {
    const two = f.film(
      "two.mp4",
      "color=c=0xA0A0A0:s=640x360",
      "drawbox=x=320:w=320:h=360:c=0xC0A080:t=fill",
    );
    const project = f.project("together", [{ path: two }]);
    const at = (name: string, x: number) => ({ name, clip: "c1", x, y: 0.5, is: "grey" });
    const same = await colorRead({ project, things: [at("wall", 0.2), at("floor", 0.4)] });
    // ffmpeg writes this grey a level off neutral.
    expect(same.text).toMatch(/c1: camera: wall, floor together \{("blue":0\.0\d)?\}/);
    const apart = await colorRead({ project, things: [at("wall", 0.2), at("lamp side", 0.8)] });
    expect(apart.text).toContain("c1: camera: wall, lamp side: no two read alike");
    const three = [at("wall", 0.2), at("lamp side", 0.8), at("floor", 0.4)];
    expect((await colorRead({ project, things: three })).text).toMatch(
      /c1: camera: wall, floor together \{.*\}; lamp side apart/,
    );
    // The wall's own shadow across the square says its luma is rough, and takes nothing from its cast.
    const shade = f.film(
      "shade.mp4",
      "color=c=0xC8C8C8:s=640x360",
      "drawbox=x=320:w=320:h=360:c=0x6E6E6E:t=fill",
    );
    const folded = f.project("shade", [{ path: shade }]);
    const halves = await colorRead({ project: folded, things: [at("wall", 0.2), at("fold", 0.5)] });
    expect(halves.text).toMatch(/^2 fold, grey .* luma 0\.\d\d, uneven$/m);
    expect(halves.text).toMatch(/c1: camera: wall, fold together \{/);
    // A grade that burnt them out since takes nothing from what the camera's picture says.
    const lit = [{ name: "grade", exposure: 2.5 }];
    const over = f.project("over", [{ path: two, effects: lit }]);
    const burnt = await colorRead({ project: over, things: [at("wall", 0.2), at("floor", 0.4)] });
    expect(burnt.text.match(/doubt: burnt out now/g)).toHaveLength(2);
    expect(burnt.text).toContain("c1: camera: wall, floor together {");
  });

  test("a white thing near white says how far its reading can be trusted, and speaks for nothing else", async () => {
    const boxes = [
      "drawbox=x=0:w=320:h=360:c=0xB4AFA8:t=fill",
      "drawbox=x=320:w=160:h=360:c=0xF0EDE8:t=fill",
      "drawbox=x=480:w=160:h=360:c=0xF8F6F2:t=fill",
    ];
    const desk = f.film("desk.mp4", "color=c=black:s=640x360", boxes.join());
    const project = f.project("desk", [{ path: desk }]);
    const at = (name: string, x: number, is?: string) => ({ name, clip: "c1", x, y: 0.5, is });
    const things = [
      ...[at("wall", 0.2, "white"), at("floor", 0.3, "grey")],
      ...[at("paper", 0.6, "white"), at("snow", 0.9, "white"), at("blank", 0.9)],
    ];
    const { text } = await colorRead({ project, things });
    const doubts = text.split("\n").map((l) => l.split(". doubt: ")[1]);
    expect(doubts.slice(0, 5)).toEqual([
      ...[undefined, undefined],
      "near white: worked back, and can be a third off",
      "too near white to say how big a cast is, or that there's none",
      undefined,
    ]);
    expect(text).toContain("c1: camera: wall, floor together {");
  });

  test("a log clip with only its `input` set reads the same in both, and is said once", async () => {
    const effects = [{ name: "grade", input: "slog3" }];
    const project = f.project("log", [{ path: room, effects }]);
    const things = [{ name: "wall", clip: "c1", x: 0.6, y: 0.6, is: "grey" }];
    expect((await colorRead({ project, things })).text).toMatch(/^1 wall.*: camera \{[^;]*$/m);
  });
});
