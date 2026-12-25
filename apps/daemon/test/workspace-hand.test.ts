import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Script, scripted } from "@mockingbird/agents";
import { load } from "@mockingbird/timeline";
import type { State } from "@mockingbird/wire";
import { MAX_OPS } from "../src/workspace/hand.ts";
import { CLIP, cleanup, FIRST, NOT_PLAIN, setup, until } from "./workspace-setup.ts";

// Each test starts a workspace, its server and git, which on a busy Mac can take over Bun's 5 s (#1119).
setDefaultTimeout(30_000);

afterEach(cleanup);

test("a timeline's bars carry what a change by hand is counted in", async () => {
  const { video } = await setup();
  const [t] = (await video()).timelines;
  expect(t?.clips.map((c) => [c.id, c.start, c.from, c.to, c.speed])).toEqual([
    ["c1", 0, 0, 4, undefined],
    ["c2", 4, 5, 8, 2],
  ]);
  expect(t?.texts[0]).toMatchObject({ start: 0.5, from: 0.5, to: 1.5, origin: 0, text: "A title" });
  expect(t?.inserts[0]).toMatchObject({ start: 4.25, from: 0.25, to: 1, origin: 4 });
  expect(t?.sound[0]).toMatchObject({ start: 0.5, from: 0.5, origin: 0 });
  expect(t?.sound[0]?.to).toBeUndefined();
});

type Step = [op: object, said: RegExp, check: (file: string) => void];

/**
 * Makes each change by hand in turn: each is one version and starts a draft. Each version costs
 * a few runs of git, so the changes are in two tests that each run well inside the timeout (#599).
 */
async function byHand(steps: Step[]) {
  const s = await setup();
  const { hand, file, video, engine, renders } = s;
  let versions = (await video()).versions.length;
  for (const [n, [op, said, check]] of steps.entries()) {
    const res = await hand([op]);
    expect([op, res.status, res.json]).toEqual([op, 200, {}]);
    check(file);
    const v = await video();
    expect(v.versions.length).toBe(++versions);
    expect(v.versions[0]?.changes.map((c) => c.text).join("\n")).toMatch(said);
    // Each one starts a draft of that video, in place of the one before.
    expect(engine.asked.length).toBe(n + 1);
    expect(engine.asked[n]?.file).toBe(file);
    expect(v.rendering).toEqual({ video: "Film" });
  }
  expect(renders().every((m) => m.video === "Film" && m.fraction === undefined && !m.done)).toBe(
    true,
  );
  expect(engine.asked.slice(0, -1).every((a) => a.stopped)).toBe(true);
  return { ...s, versions };
}

test("each change by hand to the clips changes the project file, as one version, and starts a draft", async () => {
  await byHand([
    [
      { op: "trim", id: "c1", to: 3 },
      /^Clip 1 \(a\.mp4\) trimmed 1s shorter/,
      (file) => expect(load(file).project.clips[0]).toMatchObject({ from: 0, to: 3 }),
    ],
    [
      { op: "split", id: "c1", at: 2 },
      /^Clip 1 \(a\.mp4\) split in two at 0:02\.0$/,
      (file) => expect(load(file).project.clips.map((c) => c.id)).toEqual(["c1", "c3", "c2"]),
    ],
    [
      { op: "move", id: "c2", index: 0 },
      /^Clip 1 \(a\.mp4\) moved earlier \(was clip 3\)$/,
      (file) => expect(load(file).project.clips.map((c) => c.id)).toEqual(["c2", "c1", "c3"]),
    ],
    [
      { op: "remove", id: "c3" },
      /^Clip removed \(was clip 3 at /,
      (file) => expect(load(file).project.clips.map((c) => c.id)).toEqual(["c2", "c1"]),
    ],
  ]);
});

test("each change by hand to a text, an overlay or a sound is one version, and several at once are one", async () => {
  const { hand, video, versions } = await byHand([
    [
      { op: "set", id: "t1", text: "A new title", from: 0, to: 0.75 },
      /A new title/,
      (file) =>
        expect(load(file).project.texts[0]).toMatchObject({
          text: "A new title",
          clip: "c1",
          from: 0,
          to: 0.75,
        }),
    ],
    [
      { op: "set", id: "b1", from: 0.5, to: 1.25 },
      /pic\.png/,
      (file) => expect(load(file).project.inserts[0]).toMatchObject({ from: 0.5, to: 1.25 }),
    ],
    [
      { op: "set", id: "a1", at: 0.25 },
      /pop\.wav/,
      (file) => expect(load(file).project.audio[0]).toMatchObject({ at: 0.25, clip: "c1" }),
    ],
  ]);
  // Several at once are one version.
  const both = await hand([
    { op: "trim", id: "c1", from: 0.25 },
    { op: "set", id: "t1", text: "Both" },
  ]);
  expect(both.status).toBe(200);
  expect((await video()).versions.length).toBe(versions + 1);
});

test("a change by hand is made whole or not at all", async () => {
  const { hand, file, video, engine } = await setup();
  const before = readFileSync(file, "utf8");
  const versions = (await video()).versions.length;
  const cases: [ops: object[], error: string][] = [
    [
      [
        { op: "trim", id: "c1", from: 1 },
        { op: "split", id: "c1", at: 9 },
      ],
      "A clip can only be split somewhere inside it.",
    ],
    [
      [
        { op: "remove", id: "t1" },
        { op: "trim", id: "c1", from: 3, to: 2 },
      ],
      "That would leave it with no length. Its start has to come before its end.",
    ],
    [[{ op: "move", id: "c1", index: 7 }], "A clip can't be moved past the ends of the timeline."],
    // The video is 5.5 s long: a title can't run to 99 s, nor an overlay on the second clip to 6 s (#423).
    [
      [{ op: "set", id: "t1", to: 99 }],
      "That's past the end of the video, which is 5.5 seconds long.",
    ],
    [
      [{ op: "set", id: "b1", from: 0, to: 2 }],
      "That's past the end of the video, which is 5.5 seconds long.",
    ],
    // Measured against the video the change leaves: shortening the second clip to 0.5 s makes it 4.5 s.
    [
      [
        { op: "trim", id: "c2", to: 6 },
        { op: "set", id: "b1", to: 0.75 },
      ],
      "That's past the end of the video, which is 4.5 seconds long.",
    ],
    [
      [{ op: "set", id: "t1", to: 0.25 }],
      "That would leave it with no length. Its start has to come before its end.",
    ],
    [
      [{ op: "trim", id: "c9", to: 3 }],
      "That part of the timeline isn't there any more. Reload the page.",
    ],
    [
      [{ op: "split", id: "t1", at: 1 }],
      "That part of the timeline isn't there any more. Reload the page.",
    ],
    [
      [{ op: "set", id: "t9", text: "x" }],
      "That part of the timeline isn't there any more. Reload the page.",
    ],
    [
      [
        { op: "remove", id: "c1" },
        { op: "remove", id: "c2" },
        { op: "remove", id: "c2" },
      ],
      "That part of the timeline isn't there any more. Reload the page.",
    ],
  ];
  for (const [ops, error] of cases) {
    const res = await hand(ops);
    expect([ops, res.status, res.json.error]).toEqual([ops, 400, error]);
    expect(res.json.error).not.toMatch(NOT_PLAIN);
  }
  expect(readFileSync(file, "utf8")).toBe(before);
  expect((await video()).versions.length).toBe(versions);
  expect(engine.asked.length).toBe(0);
});

test("a text or an overlay's end is measured against the video the change leaves", async () => {
  const { hand, file } = await setup();
  // Alone it would end at 4 + 2 = 6, past 5.5. With its clip moved first, it ends at 2.
  const res = await hand([
    { op: "move", id: "c2", index: 0 },
    { op: "set", id: "b1", to: 2 },
  ]);
  expect(res.status).toBe(200);
  expect(load(file).project.inserts[0]).toMatchObject({ clip: "c2", to: 2 });
});

test("only a change by hand's own shapes are let through", async () => {
  const { hand, call, thread, file, video, engine } = await setup();
  const before = readFileSync(file, "utf8");
  const versions = (await video()).versions.length;
  const unread =
    "That change couldn't be read, so nothing was changed. Reload the page and try again.";
  const look = { skipped: true };
  const refused: unknown[] = [
    // Nothing else of `set`, and never the look's approval.
    { op: "set", look },
    { op: "set", look: { file: "look.ts", approved: true, by: "user" } },
    { op: "set", id: "t1", look },
    { op: "set", captions: { perCue: 3 } },
    { op: "set", id: "c1", effects: [{ name: "gain", db: 30 }] },
    { op: "set", size: "1080x1920" },
    { op: "set", id: "t1", clip: null },
    { op: "set", id: "b1", path: "/etc/passwd" },
    { op: "set", id: "a1", path: "/etc/passwd" },
    { op: "set", id: "a1", volume: 4 },
    { op: "set", id: "t1" },
    { op: "set", text: "no id" },
    // A field that belongs to another kind of thing, and a clip's times, which are trim's.
    { op: "set", id: "t1", at: 1 },
    { op: "set", id: "b1", text: "x" },
    { op: "set", id: "a1", from: 1 },
    { op: "set", id: "c1", from: 1, to: 2 },
    // The edit tool's other operations.
    { op: "add", type: "clip", path: "/etc/passwd", from: 0, to: 1 },
    { op: "add", type: "overlay", page: "x.html", from: 0, to: 1 },
    { op: "cut_words", text: "hello" },
    { op: "nothing", id: "c1" },
    { op: "constructor", id: "c1" },
    { id: "c1" },
    // Fields a shape doesn't have, or has wrong.
    { op: "trim", id: "c1", from: 1, speed: 2 },
    { op: "trim", id: "c1" },
    { op: "trim", id: "c1", from: "1" },
    { op: "trim", id: "c1", from: -1 },
    { op: "trim", id: 1, from: 1 },
    { op: "trim", id: "", from: 1 },
    { op: "trim", id: "c".repeat(101), from: 1 },
    { op: "trim", from: 1 },
    { op: "split", id: "c1" },
    { op: "split", id: "c1", at: 2, newId: "mine" },
    { op: "move", id: "c1", index: 0.5 },
    { op: "move", id: "c1" },
    { op: "remove", id: "c1", all: true },
    { op: "remove" },
    { op: "set", id: "t1", text: "" },
    { op: "set", id: "t1", text: "   " },
    { op: "set", id: "t1", text: "x".repeat(2001) },
    { op: "set", id: "t1", text: ["x"] },
    "trim",
    null,
    [],
    ["trim", "c1"],
  ];
  for (const op of refused) {
    const res = await hand([op]);
    expect([op, res.status, res.json.error]).toEqual([op, 400, unread]);
    // A good one beside it changes nothing either.
    expect((await hand([{ op: "trim", id: "c1", from: 1 }, op])).status).toBe(400);
  }
  // Numbers JSON can carry that aren't finite, and a field named to reach an object's own.
  const path = `/api/threads/${thread}/edit`;
  for (const op of [
    '{"op":"split","id":"c1","at":1e999}',
    '{"op":"trim","id":"c1","to":-1e999}',
    '{"op":"trim","id":"c1","from":1,"__proto__":{"look":1}}',
  ]) {
    const res = await call(path, `{"video":"Film","ops":[${op}]}`);
    expect([op, res.status, res.json.error]).toEqual([op, 400, unread]);
  }
  for (const ops of [[], undefined, null, "trim", { op: "remove", id: "c1" }, 3]) {
    expect([ops, (await hand(ops)).json.error]).toEqual([ops, unread]);
  }
  const many = Array.from({ length: MAX_OPS + 1 }, () => ({ op: "trim", id: "c1", to: 3 }));
  expect((await hand(many)).json).toEqual({
    error: "That's too many changes at once. Make a few at a time.",
  });
  for (const name of ["Other", "", undefined, null, 3, ["Film"], "../Film"]) {
    const res = await call(path, { video: name, ops: [{ op: "trim", id: "c1", from: 1 }] });
    expect([name, res.status, res.json.error]).toEqual([
      name,
      400,
      "That video isn't in this thread. Reload the page.",
    ]);
  }
  expect((await call(path, null)).status).toBe(400);
  expect((await call(path, [])).status).toBe(400);

  expect(readFileSync(file, "utf8")).toBe(before);
  expect((await video()).versions.length).toBe(versions);
  expect(engine.asked.length).toBe(0);
  // As many as the limit, each a good one, is let through.
  expect((await hand(many.slice(1))).status).toBe(200);
});

test("a change by hand and a draft wait for the agent, and need the token", async () => {
  const long: Script = () =>
    Array.from({ length: 50 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const { base, call, thread, hand, draft, file, engine, got } = await setup({
    agents: [scripted(long, { delay: 10 })],
  });
  const before = readFileSync(file, "utf8");
  for (const path of ["edit", "render"]) {
    const res = await fetch(`${base}/api/threads/${thread}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ video: "Film", ops: [{ op: "remove", id: "c1" }] }),
    });
    expect(res.status).toBe(403);
  }
  await call(`/api/threads/${thread}/send`, { text: "go" });
  const edited = await hand([{ op: "remove", id: "c1" }]);
  expect([edited.status, edited.json.error]).toEqual([
    409,
    "Wait for the agent to finish before changing the video by hand.",
  ]);
  const drafted = await draft();
  expect([drafted.status, drafted.json.error]).toEqual([
    409,
    "Wait for the agent to finish before making a preview.",
  ]);
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(engine.asked.length).toBe(0);
  await call(`/api/threads/${thread}/stop`, {});
  const state = () => (got.findLast((m) => m.type === "state") as { state: State }).state;
  await until(() => state().projects[0]?.threads[0]?.running === false);
  expect((await hand([{ op: "remove", id: "c1" }])).status).toBe(200);
  expect((await call("/api/threads/none/edit", { video: "Film", ops: [] })).status).toBe(404);
  expect((await call("/api/threads/none/render", { video: "Film" })).status).toBe(404);
});

test("a draft says it started, how far along it is, and that it's done", async () => {
  const { thread, dir, file, draft, video, renders, engine } = await setup({
    first: FIRST.slice(0, 2),
  });
  expect((await draft("Other")).json).toEqual({
    error: "That video isn't in this thread. Reload the page.",
  });
  expect((await draft()).json).toEqual({});
  await until(() => engine.asked.length === 1);
  expect([engine.asked[0]?.file, engine.asked[0]?.dir]).toEqual([file, dir]);
  expect((await video()).rendering).toEqual({ video: "Film" });
  const again = await draft();
  expect([again.status, again.json.error]).toEqual([
    409,
    "A video is already being made. It'll show here when it's done.",
  ]);

  // Two at once are one message, and never one that goes back.
  engine.asked[0]?.progress(0.1);
  engine.asked[0]?.progress(0.2);
  engine.asked[0]?.progress(0.15);
  expect((await video()).rendering).toEqual({ video: "Film", fraction: 0.2 });
  await Bun.sleep(260);
  engine.asked[0]?.progress(7);
  engine.asked[0]?.finish();
  await until(() => renders().some((m) => m.done));
  const about = { type: "render", thread, video: "Film" } as const;
  expect(renders()).toEqual([
    about,
    { ...about, fraction: 0.1 },
    { ...about, fraction: 1 },
    { ...about, done: true },
  ]);
  expect((await video()).rendering).toBeUndefined();

  // One that fails ends with why, in words for the user.
  for (const [message, error] of [
    [
      "ffmpeg couldn't render /Users/x/project-draft-1.mp4: Invalid data",
      /^The preview couldn't be/,
    ],
    ["/a/project.json has no clips yet; add some with `edit`.", /has no clips yet/],
  ] as const) {
    const n = engine.asked.length;
    const sent = renders().length;
    expect((await draft()).status).toBe(200);
    await until(() => engine.asked.length === n + 1);
    engine.asked[n]?.fail(new Error(message));
    // Messages come over the socket a moment later: wait for this draft's own end, not the last one's.
    await until(() =>
      renders()
        .slice(sent)
        .some((m) => m.done),
    );
    expect(renders().slice(sent)).toEqual([
      about,
      { ...about, done: true, error: expect.stringMatching(error) },
    ]);
    expect(renders().at(-1)?.error).not.toMatch(NOT_PLAIN);
    expect((await video()).rendering).toBeUndefined();
  }
});

test("a message to the agent ends the thread's draft first", async () => {
  const { thread, call, draft, video, renders, engine } = await setup();
  await draft();
  await until(() => engine.asked.length === 1);
  // The agent renders in the same folder: the draft is gone, and said so, before its turn starts.
  expect((await call(`/api/threads/${thread}/send`, { text: "go" })).status).toBe(200);
  expect(engine.asked[0]?.stopped).toBe(true);
  await until(() => renders().some((m) => m.done));
  expect((await video()).rendering).toBeUndefined();
});

test("a change by hand starts a running draft again, and closing ends it", async () => {
  const { r, thread, draft, hand, video, renders, engine } = await setup();
  await draft();
  await until(() => engine.asked.length === 1);
  engine.asked[0]?.progress(0.5);
  expect((await hand([{ op: "trim", id: "c1", from: 1 }])).status).toBe(200);
  await until(() => engine.asked.length === 2);
  expect(engine.asked.map((a) => a.stopped)).toEqual([true, false]);
  expect((await video()).rendering).toEqual({ video: "Film" });
  // The one that was stopped says nothing more, however it ends.
  engine.asked[0]?.progress(0.9);
  engine.asked[0]?.finish();
  await Bun.sleep(20);
  const about = { type: "render", thread, video: "Film" } as const;
  expect(renders()).toEqual([about, { ...about, fraction: 0.5 }, about]);
  await r.stop();
  expect(engine.asked.map((a) => a.stopped)).toEqual([true, true]);
  engine.asked[1]?.fail(new Error("killed"));
  await Bun.sleep(20);
  expect(renders().length).toBe(3);
});

/** A clip of ffmpeg's test picture with a tone under it. */
const testClip = (seconds: number, size: string) => (file: string) => {
  const made = Bun.spawnSync(
    [
      ...["ffmpeg", "-nostdin", "-loglevel", "error"],
      ...["-f", "lavfi", "-i", `testsrc=duration=${seconds}:size=${size}:rate=25`],
      ...["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`],
      ...["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file],
    ],
    { stdin: "ignore" },
  );
  expect(made.exitCode).toBe(0);
};

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a change by hand gets a real draft from the real engine, and closing kills one",
  async () => {
    const { r, thread, dir, hand, video, renders } = await setup({
      real: true,
      footage: testClip(120, "1280x720"),
      first: [{ op: "add", type: "clip", path: CLIP, from: 0, to: 6 }],
    });
    const started = Date.now();
    expect((await hand([{ op: "trim", id: "c1", from: 1, to: 5 }])).status).toBe(200);
    expect((await video()).rendering).toEqual({ video: "Film" });
    await until(() => renders().some((m) => m.done), 60_000);
    const took = Date.now() - started;
    const fractions = renders().filter((m) => m.fraction !== undefined).length;
    console.log(`a real draft of 4 s took ${took} ms, with ${fractions} messages on the way`);
    expect(renders()[0]?.fraction).toBeUndefined();
    expect(renders().at(-1)).toEqual({
      type: "render",
      thread,
      video: "Film",
      done: true,
    });
    const v = await video();
    expect(v.rendering).toBeUndefined();
    expect(v.outputs.map((o) => [o.name, o.draft])).toEqual([
      ["videos/Film/project-draft-1.mp4", true],
    ]);
    expect(v.outputs[0]?.bytes).toBeGreaterThan(1000);
    expect(v.versions[0]?.changes[0]?.text).toMatch(/^Clip 1 \(a\.mp4\) trimmed/);

    // Past the end of the two minutes of footage: refused, with nothing changed.
    const past = await hand([{ op: "trim", id: "c1", from: 0, to: 5000 }]);
    expect([past.status, past.json.error]).toEqual([
      400,
      "That's past the end of the footage, which is 120 seconds long.",
    ]);
    expect((await hand([{ op: "split", id: "c1", at: 130 }])).status).toBe(400);
    expect((await video()).versions.length).toBe(2);

    // A long one, closed while its ffmpeg runs: no process of it is left, and no file.
    // ponytail: pgrep is POSIX's, so Windows stops here. List processes with wmic if the kill is ever in doubt there.
    if (process.platform === "win32") return;
    expect((await hand([{ op: "trim", id: "c1", from: 0, to: 120 }])).status).toBe(200);
    const mine = () => Bun.spawnSync(["pgrep", "-f", dir]).stdout.toString().trim();
    await until(() => mine() !== "", 30_000);
    await r.stop();
    await until(() => mine() === "", 5000);
    expect(readdirSync(join(dir, "videos", "Film")).sort()).toEqual([
      "project-draft-1.mp4",
      "project.json",
    ]);
  },
  120_000,
);

test("an end at the video's end is kept, and one just past it is refused, as on the page", async () => {
  const { hand, file } = await setup();
  // The video is 5.5 s long.
  const past = await hand([{ op: "set", id: "t1", to: 5.502 }]);
  expect([past.status, past.json.error]).toEqual([
    400,
    "That's past the end of the video, which is 5.5 seconds long.",
  ]);
  const end = await hand([{ op: "set", id: "t1", to: 5.5 }]);
  expect([end.status, end.json]).toEqual([200, {}]);
  expect(load(file).project.texts[0]?.to).toBe(5.5);
});

test("taking out the last clip makes no draft, which could only fail (#569)", async () => {
  const { thread, draft, hand, video, renders, engine } = await setup();
  await draft();
  await until(() => engine.asked.length === 1);
  const gone = await hand([
    { op: "remove", id: "c1" },
    { op: "remove", id: "c2" },
  ]);
  expect(gone.status).toBe(200);
  await Bun.sleep(20);
  // The draft of the clips there were is stopped, and none takes its place.
  expect(engine.asked.map((a) => a.stopped)).toEqual([true]);
  expect((await video()).rendering).toBeUndefined();
  const about = { type: "render", thread, video: "Film" } as const;
  expect(renders()).toEqual([about, { ...about, done: true }]);
});

test("one change can grade every clip of a video with more clips than the limit (#861)", async () => {
  const n = MAX_OPS + 10;
  const { hand, file, video } = await setup({
    first: Array.from({ length: n }, () => ({
      op: "add",
      type: "clip",
      path: CLIP,
      from: 0,
      to: 1,
    })),
  });
  const versions = (await video()).versions.length;
  const grades = load(file).project.clips.map((c) => ({
    op: "grade",
    id: c.id,
    grade: { exposure: 0.5 },
  }));
  expect((await hand([...grades, grades[0]])).status).toBe(400);
  expect(await hand(grades)).toEqual({ status: 200, json: {} });
  const saved = load(file).project.clips.filter((c) =>
    c.effects?.some((e) => e.name === "grade" && e.exposure === 0.5),
  );
  expect(saved.length).toBe(n);
  expect((await video()).versions.length).toBe(versions + 1);
});

test("asking for the full video is the user's yes to its graphics, saved once (#964)", async () => {
  const { call, thread, file, video, engine } = await setup();
  const render = async (full: boolean) => {
    const n = engine.asked.length;
    const body = { video: "Film", ...(full && { full }) };
    expect((await call(`/api/threads/${thread}/render`, body)).status).toBe(200);
    await until(() => engine.asked.length === n + 1);
    // The yes is in the file before the engine starts.
    const { look } = load(file).project;
    engine.asked[n]?.finish();
    await until(async () => (await video()).rendering === undefined);
    return look;
  };
  expect(await render(false)).toBeUndefined();
  const before = (await video()).versions.length;
  // Their preview is still of the video as it is: a yes changes nothing in the picture.
  const preview = join(dirname(file), "project-draft-1.webm");
  writeFileSync(preview, "x");
  const stale = async () => (await video()).outputs.map((o) => o.stale ?? false);
  for (const f of [file, join(dirname(file), CLIP)]) utimesSync(f, 1_700_000_000, 1_700_000_000);
  utimesSync(preview, 1_700_000_001, 1_700_000_001);
  expect(await stale()).toEqual([false]);
  expect(await render(true)).toEqual({ approved: true, by: "user" });
  expect(await stale()).toEqual([false]);
  expect(await render(true)).toEqual({ approved: true, by: "user" });
  expect((await video()).versions.length).toBe(before + 1);
});
