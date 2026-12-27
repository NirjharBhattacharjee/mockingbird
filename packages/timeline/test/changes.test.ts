import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, read, titleOf } from "../src/changes.ts";
import { edit, load } from "../src/index.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const base = () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-changes-"));
  dirs.push(dir);
  const file = join(dir, "project.json");
  edit(file, [
    { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 },
    { op: "add", type: "clip", path: "b.mp4", from: 2, to: 5 },
  ]);
  return file;
};

test("says each change in words, with the frames before and after", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [
    { op: "trim", id: "c1", from: 1.2 },
    { op: "add", type: "text", text: "Hello", clip: "c2", from: 1, to: 2 },
    { op: "set", captions: {} },
    { op: "move", id: "c2", index: 0 },
  ]);
  const changes = describe(a, load(file).project);
  expect(changes.map((c) => c.text)).toEqual([
    "Clip 2 (a.mp4) trimmed 1.2s shorter: starts 1.2s later",
    "Clip 1 (b.mp4) moved earlier (was clip 2)",
    'Text "Hello" added at 0:01.0',
    "Captions turned on",
  ]);
  expect(changes[0]?.before).toEqual({ path: "a.mp4", t: 0, at: 0 });
  expect(changes[0]?.after).toEqual({ path: "a.mp4", t: 1.2, at: 3 });
  // The text is 1 s into c2, which now opens the video: 3 s into b.mp4.
  expect(changes[2]?.after).toEqual({ path: "b.mp4", t: 3, at: 1 });
  expect(titleOf(changes)).toBe("Clip trimmed, clip moved, text added, captions turned on");
});

test("a removed clip and a first version", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [{ op: "remove", id: "c2" }]);
  expect(describe(a, load(file).project).map((c) => c.text)).toEqual([
    "Clip removed (was clip 2 at 0:04.0, b.mp4)",
  ]);
  expect(describe(undefined, a)[0]?.text).toBe("Clip 1 added at 0:00.0 (a.mp4, 0s to 4s)");
});

test("clips counted in one cut, a reorder that says what moved, and no ids", () => {
  const file = base();
  edit(file, [
    { op: "add", type: "clip", path: "c.mp4", from: 0, to: 2 },
    { op: "add", type: "text", text: "Hi", clip: "c1", from: 0, to: 1 },
    { op: "add", type: "audio", generator: { generator: "bed.js" }, at: 0 },
  ]);
  const a = load(file).project;
  const said = (ops: unknown[]) => {
    edit(file, ops);
    const out = describe(a, load(file).project).map((c) => c.text);
    writeFileSync(file, JSON.stringify(a));
    return out;
  };
  // The first clip goes and the second is trimmed: one is "Clip 1" now, the other says what it was.
  expect(
    said([
      { op: "remove", id: "c1" },
      { op: "trim", id: "c2", to: 4 },
    ]),
  ).toEqual([
    "Clip 1 (b.mp4) trimmed 1s shorter: ends 1s earlier",
    "Clip removed (was clip 1 at 0:00.0, a.mp4)",
    'Text "Hi" removed (was at 0:00.0)',
  ]);
  // Every clip in a new place isn't one move.
  const [, , third] = a.clips;
  expect(
    said([
      { op: "move", id: third?.id, index: 0 },
      { op: "move", id: "c2", index: 1 },
    ]),
  ).toEqual(["Clips put in a new order (they were clips 3, 2, 1)"]);
  // A text tied to another clip says so by place, and a sound with no file has a name.
  expect(said([{ op: "set", id: a.texts[0]?.id, clip: "c2" }])).toEqual([
    'Text "Hi" at 0:04.0 now goes with clip 2 (was clip 1)',
  ]);
  expect(said([{ op: "remove", id: a.audio[0]?.id }])).toEqual([
    "Sound music removed (was at 0:00.0)",
  ]);
});

test("a move in the picture is said in words, never in the file's numbers", () => {
  const file = base();
  const box = { x: 0.1, y: 0.1, w: 0.3, h: 0.3 };
  edit(file, [
    { op: "add", type: "text", text: "Hello", from: 1, to: 2 },
    { op: "add", type: "text", text: "Low", from: 1, to: 2, y: 0.9 },
    { op: "add", type: "insert", path: "pic.png", from: 0, to: 2 },
    { op: "add", type: "insert", path: "logo.png", from: 0, to: 2, box },
    { op: "set", captions: { perCue: 2 } },
  ]);
  /** What the project's changes read as after `ops`. */
  const said = (ops: object[]) => {
    const a = load(file).project;
    edit(file, ops);
    return describe(a, load(file).project).map((c) => c.text);
  };
  const all = said([
    { op: "set", id: "t1", y: 0.2 },
    { op: "set", id: "t2", y: 0.95, text: "Lower" },
    { op: "set", id: "b1", box: { x: 0.5, y: 0.5, w: 0.4, h: 0.4 } },
    { op: "set", id: "b2", box: { ...box, x: 0.4 } },
    { op: "set", captions: { perCue: 3, y: 0.5 } },
  ]);
  expect(all).toEqual([
    'Text "Hello" at 0:01.0 moved up 50% of the picture',
    'Text "Lower" at 0:01.0 moved down 5% of the picture',
    'Text "Low" at 0:01.0 now reads "Lower"',
    "Picture pic.png at 0:00.0 made smaller and moved down and right",
    "Picture logo.png at 0:00.0 moved right",
    "Captions moved up 20% of the picture",
    "Captions now show 3 words at a time",
  ]);
  expect(all.join()).not.toMatch(/\by\b|box/);

  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } }])).toEqual([
    "Picture logo.png at 0:00.0 made bigger and moved down and left",
  ]);
  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.9, h: 0.4 } }])).toEqual([
    "Picture logo.png at 0:00.0 given a new shape and moved up and right",
  ]);
  const path = [{ at: 0, x: 0.1, y: 0.1 }];
  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.9, h: 0.4, path } }])).toEqual([
    "Picture logo.png at 0:00.0 now follows something in the picture",
  ]);
  expect(said([{ op: "set", id: "b2", box: { x: 0.1, y: 0.1, w: 0.9, h: 0.4 } }])).toEqual([
    "Picture logo.png at 0:00.0 no longer follows anything",
  ]);
  expect(said([{ op: "set", id: "b1", box: null }])).toEqual([
    "Picture pic.png at 0:00.0 made bigger and moved up and left",
  ]);
  expect(said([{ op: "set", captions: { perCue: 3, y: 0.8 } }])).toEqual([
    "Captions moved down 30% of the picture",
  ]);
  expect(
    said([{ op: "set", captions: { perCue: 3, y: 0.8, pauseSeconds: 0.2, maxSeconds: 2 } }]),
  ).toEqual([
    "Captions now start a new cue after at most 2s",
    "Captions now start a new cue after a pause of 0.2s",
  ]);
  // The place it already had, written out, is no change to say.
  expect(said([{ op: "set", id: "t1", y: 0.2 }])).toEqual([]);
  expect(said([{ op: "set", captions: null }])).toEqual(["Captions turned off"]);
});

test("read takes a project and nothing else", () => {
  expect(read('{"version":1,"clips":[],"texts":[],"inserts":[],"audio":[]}')?.clips).toEqual([]);
  expect(read('{"name":"a look"}')).toBeUndefined();
  expect(read("<p>a page</p>")).toBeUndefined();
  expect(read(undefined)).toBeUndefined();
});

/** What `ops` read as, made on a copy of `file`'s project. */
const after = (file: string, ops: object[]) => {
  const a = load(file).project;
  edit(file, ops);
  const said = describe(a, load(file).project);
  writeFileSync(file, JSON.stringify(a));
  return said;
};

test("captions are said in words, never as the project file's fields (#406)", () => {
  const file = base();
  edit(file, [{ op: "set", captions: { upper: false } }]);
  // upper false → none, style changed: the style has no capitals either, so only the style is news.
  expect(after(file, [{ op: "set", captions: { style: "subtitle" } }]).map((c) => c.text)).toEqual([
    "Captions now in the subtitle style",
  ]);
  edit(file, [{ op: "set", captions: { perCue: 4 } }]);
  // perCue 4 → 2, upper none → false.
  expect(
    after(file, [{ op: "set", captions: { perCue: 2, upper: false } }]).map((c) => c.text),
  ).toEqual(["Captions now show 2 words at a time"]);
  expect(
    after(file, [{ op: "set", captions: { perCue: 1, upper: true } }]).map((c) => c.text),
  ).toEqual(["Captions now show 1 word at a time", "Captions now in capitals"]);
  edit(file, [{ op: "set", captions: { upper: true } }]);
  expect(after(file, [{ op: "set", captions: { lit: false } }]).map((c) => c.text)).toEqual([
    "Captions no longer in capitals",
    "Captions no longer light up each word",
  ]);
});

test("captions moved say how far, so one move reads apart from another (#406)", () => {
  const file = base();
  edit(file, [{ op: "set", captions: {} }]);
  expect(after(file, [{ op: "set", captions: { y: 0.6 } }])[0]?.text).toBe(
    "Captions moved up 10% of the picture",
  );
  expect(after(file, [{ op: "set", captions: { y: 0.95 } }])[0]?.text).toBe(
    "Captions moved down 25% of the picture",
  );
});

test("a split reads as a split, not a trim and a new clip (#406)", () => {
  const file = base();
  const said = after(file, [{ op: "split", id: "c2", at: 4 }]);
  expect(said.map((c) => c.text)).toEqual(["Clip 2 (b.mp4) split in two at 0:06.0"]);
  expect(said[0]?.after).toEqual({ path: "b.mp4", t: 4 });
});

test("a picture moved and made bigger says both, and its end in words (#406)", () => {
  const file = base();
  const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  edit(file, [{ op: "add", type: "insert", path: "picture.png", from: 2, to: 5, box }]);
  const id = load(file).project.inserts[0]?.id;
  expect(
    after(file, [{ op: "set", id, box: { x: 0.5, y: 0.1, w: 0.4, h: 0.4 } }]).map((c) => c.text),
  ).toEqual(["Picture picture.png at 0:02.0 made bigger and moved down and right"]);
  // Grown around its middle, it hasn't moved.
  expect(
    after(file, [{ op: "set", id, box: { x: 0, y: 0, w: 0.4, h: 0.4 } }]).map((c) => c.text),
  ).toEqual(["Picture picture.png at 0:02.0 made bigger"]);
  // changed: to 5 → 6.
  expect(after(file, [{ op: "set", id, to: 6 }]).map((c) => c.text)).toEqual([
    "Picture picture.png at 0:02.0 now ends 1s later",
  ]);
});

test("a video laid over the edit is an overlay, and nothing is called B-roll (#406)", () => {
  const file = base();
  const said = after(file, [
    { op: "add", type: "insert", path: "picture.png", from: 0, to: 1 },
    { op: "add", type: "insert", path: "title-motion-1.mp4", from: 1, to: 2 },
  ]).map((c) => c.text);
  expect(said).toEqual([
    "Picture picture.png added at 0:00.0",
    "Overlay title-motion-1.mp4 added at 0:01.0",
  ]);
});

test("a version's heading sums its changes up, never a copy of the first (#406)", () => {
  const first = describe(undefined, {
    ...load(base()).project,
    captions: {},
  });
  // Was "Clip 1 added at 0:00.0 (a.mp4, 0s to 4s) (+2 more)".
  expect(titleOf(first)).toBe("2 clips added, captions turned on");
  const file = base();
  edit(file, [{ op: "add", type: "text", text: "Hi", from: 0, to: 1 }]);
  // One text moved and retimed is one text changed, with the clip trimmed beside it.
  const two = after(file, [
    { op: "set", id: "t1", y: 0.2, to: 2 },
    { op: "trim", id: "c1", to: 3 },
  ]);
  expect(titleOf(two)).toBe("Clip trimmed, text changed");
  // One change is its own heading.
  expect(titleOf(after(file, [{ op: "trim", id: "c1", to: 3 }]))).toBe(
    "Clip 1 (a.mp4) trimmed 1s shorter: ends 1s earlier",
  );
});

test("a split keeps a moved start, and says the clip is shorter by that alone (#406)", () => {
  const file = base();
  edit(file, [{ op: "add", type: "clip", path: "c.mp4", from: 0, to: 10 }]);
  const a = load(file).project;
  const [c1, c2, c3] = a.clips;
  if (!c1 || !c2 || !c3) throw new Error("setup");
  const b = {
    ...a,
    clips: [c1, c2, { ...c3, from: 2, to: 5 }, { ...c3, id: "c9", from: 5, to: 10 }],
  };
  expect(describe(a, b).map((c) => c.text)).toEqual([
    "Clip 3 (c.mp4) split in two at 0:10.0",
    "Clip 3 (c.mp4) trimmed 2s shorter: starts 2s later",
  ]);
});

test("a motion graphic (.html) is a graphic, not an overlay (#406)", () => {
  const file = base();
  expect(
    after(file, [{ op: "add", type: "insert", path: "title.html", from: 0, to: 1 }]).map(
      (c) => c.text,
    ),
  ).toEqual(["Graphic title.html added at 0:00.0"]);
});

test("a nested path shows only its file name (#405)", () => {
  const file = base();
  const said = after(file, [
    { op: "add", type: "clip", path: "footage/day 1/take.mp4", from: 0, to: 2 },
    { op: "add", type: "insert", path: "assets/pics/logo.png", from: 0, to: 1 },
    { op: "add", type: "insert", path: "assets/gfx/title.html", from: 0, to: 1 },
    { op: "add", type: "audio", path: "assets/sfx/pop.wav", at: 0 },
  ]).map((c) => c.text);
  expect(said.length).toBe(4);
  for (const text of said) expect(text).not.toContain("/");
  expect(said.join("\n")).toContain("take.mp4");
});

test("a source is said by its file's name, never its folders (#559)", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [
    { op: "set", id: "c1", path: "/Users/me/.mockingbird/threads/show/one/footage/talk.mp4" },
  ]);
  const b = load(file).project;
  expect(describe(a, b).map((c) => c.text)).toEqual([
    "Clip 1 (talk.mp4) at 0:00.0 changed: file a.mp4 → talk.mp4",
  ]);
  // The same file named another way is no news of its own.
  edit(file, [{ op: "set", id: "c1", path: "../../footage/talk.mp4" }]);
  const c = load(file).project;
  expect(describe(b, c)).toEqual([]);
  // So is a file beside the project file, named whole and then by its name alone.
  edit(file, [{ op: "set", id: "c1", path: "/Users/me/.mockingbird/threads/show/one/title.mp4" }]);
  const whole = load(file).project;
  edit(file, [{ op: "set", id: "c1", path: "title.mp4" }]);
  expect(describe(whole, load(file).project)).toEqual([]);
  edit(file, [{ op: "set", id: "c1", path: "../../footage/talk.mp4" }]);
  // Two paths from the project file's folder that end alike are still two files.
  const near = load(file).project;
  edit(file, [{ op: "set", id: "c1", path: "../../backup/footage/talk.mp4" }]);
  expect(describe(near, load(file).project).map((x) => x.text)).toEqual([
    "Clip 1 (talk.mp4) at 0:00.0 changed: file changed (talk.mp4)",
  ]);
  edit(file, [{ op: "set", id: "c1", path: "../../footage/talk.mp4" }]);
  // One folder up is another place too, and the change keeps both its pictures.
  const far = load(file).project;
  edit(file, [{ op: "set", id: "c1", path: "../footage/talk.mp4" }]);
  const [up] = describe(far, load(file).project);
  expect(up?.text).toBe("Clip 1 (talk.mp4) at 0:00.0 changed: file changed (talk.mp4)");
  expect(up?.before).toEqual({ path: "../../footage/talk.mp4", t: 0, at: 0 });
  expect(up?.after).toEqual({ path: "../footage/talk.mp4", t: 0, at: 0 });
  edit(file, [{ op: "set", id: "c1", path: "../../footage/talk.mp4" }]);
  // Another file of the same name is a change, said without its folders.
  edit(file, [{ op: "set", id: "c1", path: "../../takes/talk.mp4" }]);
  expect(describe(c, load(file).project).map((x) => x.text)).toEqual([
    "Clip 1 (talk.mp4) at 0:00.0 changed: file changed (talk.mp4)",
  ]);
});

test("a grade by hand is said as one, with each side's grade, apart from other effects (#568)", () => {
  const file = base();
  const a = load(file).project;
  edit(file, [{ op: "set", id: "c1", effects: [{ name: "grade", exposure: 0.5 }] }]);
  const b = load(file).project;
  const [graded, ...rest] = describe(a, b);
  expect(rest).toEqual([]);
  expect(graded?.text).toBe("Clip 1 (a.mp4) at 0:00.0 graded");
  expect(graded?.grade).toEqual({ after: { name: "grade", exposure: 0.5 } });
  expect(graded?.before).toEqual(graded?.after);
  edit(file, [
    {
      op: "set",
      id: "c1",
      effects: [{ name: "grade", exposure: 1 }, { name: "blur" }],
    },
  ]);
  expect(describe(b, load(file).project).map((c) => c.text)).toEqual([
    "Clip 1 (a.mp4) at 0:00.0 grade changed",
    "Clip 1 (a.mp4) at 0:00.0 changed: effects changed",
  ]);
  const c = load(file).project;
  edit(file, [{ op: "set", id: "c1", effects: [{ name: "blur" }] }]);
  const [off] = describe(c, load(file).project);
  expect(off?.text).toBe("Clip 1 (a.mp4) at 0:00.0 grade taken off");
  expect(off?.grade).toEqual({ before: { name: "grade", exposure: 1 } });
});

test("an older project's path from its top folder, once mended, is no change (#568)", () => {
  const file = base();
  edit(file, [{ op: "set", id: "c1", path: "footage/talk.mp4" }]);
  const a = load(file).project;
  edit(file, [
    { op: "set", id: "c1", path: "../../footage/talk.mp4" },
    { op: "trim", id: "c1", to: 3 },
  ]);
  const b = load(file).project;
  const said = (x: typeof a, y: typeof a, folder?: string) =>
    describe(x, y, folder).map((c) => c.text);
  expect(said(a, b, "videos/Film")).toEqual([
    "Clip 1 (talk.mp4) trimmed 1s shorter: ends 1s earlier",
  ]);
  // Going back is the same file the other way.
  expect(said(b, a, "videos/Film")).toEqual(["Clip 1 (talk.mp4) trimmed 1s longer: ends 1s later"]);
  // Without the project file's folder, or from another folder, they're two files.
  expect(said(a, b)).toContain("Clip 1 (talk.mp4) at 0:00.0 changed: file changed (talk.mp4)");
  expect(said(a, b, "videos")).toContain(
    "Clip 1 (talk.mp4) at 0:00.0 changed: file changed (talk.mp4)",
  );
});

test("where the clips start is worked out once, not for each text (#943)", () => {
  // Counts how often the clips' lengths are read to describe two versions with `n` texts.
  const reads = (n: number) => {
    let count = 0;
    const version = () => ({
      version: 1 as const,
      clips: Array.from({ length: 10 }, (_, i) => ({
        ...{ id: `c${i}`, path: "a.mp4", to: 2 },
        get from() {
          count++;
          return 0;
        },
      })),
      texts: Array.from({ length: n }, (_, i) => ({
        ...{ id: `t${i}`, text: `${i}`, clip: `c${i % 10}`, from: 0, to: 1 },
      })),
      inserts: [],
      audio: [],
    });
    expect(describe(version(), version())).toEqual([]);
    return count;
  };
  expect(reads(200)).toBe(reads(1));
});

test("a project's loudness and ducking are said when they change (#977)", () => {
  const was = { version: 1, clips: [], texts: [], inserts: [], audio: [] };
  const said = (a: object, b: object) =>
    describe(read(JSON.stringify({ ...was, ...a })), read(JSON.stringify({ ...was, ...b }))).map(
      (c) => c.text,
    );
  expect(said({}, { loudness: -23 })).toEqual(["Loudness none → -23"]);
  expect(said({ loudness: -23 }, { loudness: "off" })).toEqual(["Loudness -23 → off"]);
  expect(said({}, { ducking: { ratio: 4 } })).toEqual(["Ducking: ratio none → 4"]);
});
