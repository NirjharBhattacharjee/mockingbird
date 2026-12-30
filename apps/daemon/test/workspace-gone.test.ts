import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { load } from "@mockingbird/timeline";
import {
  goneSaid,
  lutsGoneSaid,
  type State,
  type ThreadVideo,
  unmadeSaid,
} from "@mockingbird/wire";
import { lutPath, saveLut } from "../src/colour/library.ts";
import { LOOKS } from "../src/guide.ts";
import { NOT_THAT_PROJECT } from "../src/workspace/adopt.ts";
import { FOLDER_GONE } from "../src/workspace/projects.ts";
import { NO_FFMPEG } from "../src/workspace/refuse.ts";
import { cleanup, FIRST, ownHome, setup, until } from "./workspace-setup.ts";

/** A file a video uses, its project's folder or ffmpeg, gone: each is named (#909, #950). */

setDefaultTimeout(20_000);
afterEach(cleanup);
ownHome(); // the LUT library is in it

/** The project's folder, with the picture and the sound `FIRST` uses in it. */
async function start(first?: unknown[]) {
  const s = await setup({ first });
  const footage = realpathSync.native(join(s.dir, "footage"));
  const project = dirname(footage);
  mkdirSync(join(project, "assets"), { recursive: true });
  const get = (path: string) =>
    fetch(s.base + path, { headers: { authorization: `Bearer ${s.r.token}` } });
  /** Asks for a preview and lets it fail with `error`: the last message about it. */
  const fails = async (error: string) => {
    const n = s.engine.asked.length;
    const said = s.renders().length;
    expect((await s.draft()).json).toEqual({});
    await until(() => s.engine.asked.length > n);
    s.engine.asked.at(-1)?.fail(new Error(error));
    await until(() =>
      s
        .renders()
        .slice(said)
        .some((m) => m.done),
    );
    const { error: words, gone } = s.renders().at(-1) ?? {};
    return { words, gone };
  };
  return { ...s, footage, project, get, fails };
}

const bars = (v: ThreadVideo) =>
  v.timelines.flatMap((t) => [...t.clips, ...t.inserts, ...t.sound].map((b) => b.missing));

const CLIP = { op: "add", type: "clip", path: "../../footage/a.mp4", from: 0, to: 4 };

test("a clip's file that's gone is named on the timeline, in Render and by its still, until it's back", async () => {
  const s = await start([CLIP, { ...CLIP, from: 5, to: 8 }]);
  expect(bars(await s.video())).toEqual([undefined, undefined]);
  const still = (await s.video()).timelines[0]?.clips[0]?.still ?? "";
  expect(still).not.toBe("");

  const file = join(s.footage, "a.mp4");
  renameSync(file, `${file}.away`);
  const [clip] = (await s.video()).timelines[0]?.clips ?? [];
  expect([clip?.missing, clip?.still]).toEqual(["a.mp4", undefined]);
  // Two clips of one file: it's named once, never by its path.
  const said = "ffprobe couldn't read /x/a.mp4: No such file or directory";
  expect(await s.fails(said)).toEqual({
    words:
      "The preview couldn't be made. a.mp4 can't be found. Put it back where it was, then try again.",
    gone: true,
  });
  const res = await s.get(still);
  expect([res.status, await res.json()]).toEqual([410, { error: "a.mp4 can't be found." }]);

  renameSync(`${file}.away`, file);
  expect(bars(await s.video())).toEqual([undefined, undefined]);
  // A folder in its place isn't it.
  renameSync(file, `${file}.away`);
  mkdirSync(file);
  expect(bars(await s.video())).toEqual(["a.mp4", "a.mp4"]);
  rmSync(file, { recursive: true });
  renameSync(`${file}.away`, file);
  // There but damaged: not said to be gone.
  const damaged = await s.fails("ffprobe couldn't read /x/a.mp4: moov atom not found");
  expect(damaged.words).toStartWith("The preview couldn't be made. Ask the agent");
  expect(damaged.gone).toBeUndefined();
});

test("a still whose file goes while it's made is refused as one gone from the start (#1375)", async () => {
  const s = await start([CLIP]);
  const clip = join(s.footage, "a.mp4");
  const mood = join(s.project, "references", "mood.jpg");
  mkdirSync(dirname(mood));
  writeFileSync(mood, "a picture");
  const [project] = ((await (await s.get("/api/state")).json()) as State).projects;
  const answer = async (path: string) => {
    const res = await s.get(path);
    return [res.status, await res.json()];
  };
  const { statSync } = fs;
  const { which } = Bun;
  const colour = `/api/threads/${s.thread}/colour?file=`;
  // Where the engine is when it goes: the still's own look at it, or about to read it.
  const still = ["place", "known"];
  for (const [path, file, status, moments] of [
    [(await s.video()).timelines[0]?.clips[0]?.still ?? "", clip, 410, still],
    [`/api/projects/${project?.id}/library/thumb?path=footage%2Fa.mp4`, clip, 404, still],
    [`${colour}references%2Fmood.jpg`, mood, 400, ["references", ...still]],
    [`${colour}footage%2Fa.mp4`, clip, 400, ["library", ...still]],
  ] as const) {
    const away = `${file}.away`;
    renameSync(file, away);
    const gone = await answer(path);
    expect(gone[0]).toBe(status);
    for (const moment of moments) {
      renameSync(away, file);
      const go = () => {
        const here = new Error().stack?.includes(`at ${moment} (`);
        if (here && fs.existsSync(file)) renameSync(file, away);
      };
      const spies = [
        spyOn(fs, "statSync").mockImplementation(((...given: [string]) => {
          go();
          return statSync(...given);
        }) as never),
        spyOn(Bun, "which").mockImplementation((...given) => {
          go();
          return which(...given);
        }),
      ];
      try {
        expect([path, moment, await answer(path)]).toEqual([path, moment, gone]);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(fs.existsSync(away)).toBe(true);
    }
    renameSync(away, file);
  }
});

test("a picture and a sound that are gone are named too, and several files stay one short line", async () => {
  const s = await start(FIRST);
  expect(bars(await s.video())).toEqual([undefined, undefined, "pic.png", "pop.wav"]);
  rmSync(join(s.footage, "a.mp4"));
  expect((await s.fails("anything")).words).toBe(
    "The preview couldn't be made. a.mp4, pic.png and 1 more file can't be found. Put them back where they were, then try again.",
  );
  // The full video's words change around a file's name, never in it.
  expect(unmadeSaid(["the preview.mp4"], true)).toBe(
    "The full video couldn't be made. the preview.mp4 can't be found. Put it back where it was, then try again.",
  );
  expect(goneSaid(["a", "b", "a"])).toBe("a and b can't be found.");
  expect(goneSaid(["a", "b", "c", "d"])).toBe("a, b and 2 more files can't be found.");
});

test("a moved project folder is said as that: no empty history, and no render that fails", async () => {
  const s = await start([CLIP]);
  const still = (await s.video()).timelines[0]?.clips[0]?.still ?? "";
  expect((await s.video()).away).toBeUndefined();
  renameSync(s.project, `${s.project} moved`);
  expect((await s.video()).away).toBe(true);
  const render = await s.draft();
  expect([render.status, render.json.error]).toEqual([409, FOLDER_GONE]);
  expect(s.engine.asked).toHaveLength(0);
  const res = await s.get(still);
  expect([res.status, await res.json()]).toEqual([410, { error: FOLDER_GONE }]);

  // A change by hand is in the thread's own folder, so it's made. Its preview says why there's none.
  const n = s.engine.asked.length;
  expect((await s.hand([{ op: "trim", id: "c1", to: 3 }])).status).toBe(200);
  await until(() => s.engine.asked.length > n);
  s.engine.asked.at(-1)?.fail(new Error("ffprobe couldn't read /x/a.mp4"));
  await until(() => s.renders().some((m) => m.done));
  expect(s.renders().at(-1)).toMatchObject({ error: FOLDER_GONE, gone: true });
  renameSync(`${s.project} moved`, s.project);
  expect((await s.video()).away).toBeUndefined();
});

test("Find its folder takes the project's own folder and no other, writing nothing in one it refuses (#950)", async () => {
  const s = await start([CLIP]);
  const listed = async () => ((await (await s.get("/api/state")).json()) as State).projects;
  const [lost] = await listed();
  const moved = `${s.project} moved`;
  renameSync(s.project, moved);
  const find = (folder: string) => s.call("/api/projects", { folder, project: lost?.id });

  const plain = join(dirname(s.project), "clips");
  mkdirSync(plain);
  writeFileSync(join(plain, "a.mp4"), "a clip");
  const other = await s.call("/api/projects", { name: "Other" });
  for (const folder of [plain, (await listed()).find((p) => p.id === other.json.project)?.dir]) {
    const said = await find(folder ?? "");
    expect([said.status, said.json.error]).toEqual([400, NOT_THAT_PROJECT]);
  }
  expect(readdirSync(plain)).toEqual(["a.mp4"]);
  expect((await listed()).map((p) => p.missing)).toEqual([undefined, true]);

  expect((await find(moved)).json).toEqual({ project: lost?.id });
  expect((await listed()).map((p) => p.missing)).toEqual([undefined, undefined]);
});

test("a full video refused for a moved folder doesn't keep the user's yes to its graphics (#964)", async () => {
  const s = await start(FIRST);
  const full = () => s.call(`/api/threads/${s.thread}/render`, { video: "Film", full: true });
  const before = readFileSync(s.file, "utf8");
  renameSync(s.project, `${s.project} moved`);
  const refused = await full();
  expect([refused.status, refused.json.error]).toEqual([409, FOLDER_GONE]);
  expect(readFileSync(s.file, "utf8")).toBe(before);
  renameSync(`${s.project} moved`, s.project);
  expect((await full()).status).toBe(200);
  expect(load(s.file).project.look).toEqual({ approved: true, by: "user" });
});

test("a grade's LUT that's gone from the library is named, until it's back or the grade is changed (#1191)", async () => {
  const cube = readFileSync(join(LOOKS, "punchy.cube"), "utf8");
  for (const lut of ["my-look", "night"]) saveLut(lut, cube);
  const s = await start([CLIP, { ...CLIP, from: 5, to: 8 }]);
  const grade = (id: string, lut: string) => ({ op: "grade", id, grade: { lut } });
  expect((await s.hand([grade("c1", "my-look"), grade("c2", "night")])).status).toBe(200);
  await until(() => s.engine.asked.length > 0);
  s.engine.asked.at(-1)?.finish();
  await until(async () => !(await s.video()).rendering);
  const gone = async () => (await s.video()).timelines[0]?.lutsGone;
  expect(await gone()).toBeUndefined();
  // Each has a mark, another one once it's replaced (#1224).
  const marks = async () => (await s.video()).timelines[0]?.luts;
  const first = await marks();
  expect(Object.keys(first ?? {})).toEqual(["my-look", "night"]);
  expect(await marks()).toEqual(first);
  saveLut("night", `${cube}\n`);
  const next = await marks();
  expect(next?.["my-look"]).toBe(first?.["my-look"] ?? "");
  expect(next?.night).not.toBe(first?.night);

  rmSync(lutPath("my-look"));
  expect(Object.keys((await marks()) ?? {})).toEqual(["night"]);
  expect(await gone()).toEqual(["my-look"]);
  const engine = `the grade's LUT "my-look" isn't in the library: ${lutPath("my-look")}`;
  expect(await s.fails(engine)).toEqual({
    words:
      'The preview couldn\'t be made. The LUT "my-look" is missing. Ask the agent to import it again, or change the grade, then try again.',
    gone: true,
  });
  // A clip that's gone as well is said first.
  const file = join(s.footage, "a.mp4");
  renameSync(file, `${file}.away`);
  expect((await s.fails(engine)).words).toStartWith("The preview couldn't be made. a.mp4 can't");
  renameSync(`${file}.away`, file);
  // A change to that grade with the LUT still in it is refused, and says which.
  const kept = await s.hand([{ op: "grade", id: "c1", grade: { lut: "my-look", exposure: 1 } }]);
  expect([kept.status, kept.json.error]).toEqual([
    400,
    'The LUT "my-look" is missing. Nothing was changed. Ask the agent to import it again, or choose another.',
  ]);

  // A folder in its place isn't it, to Save grade either.
  mkdirSync(lutPath("my-look"));
  expect(await gone()).toEqual(["my-look"]);
  expect((await s.hand([grade("c1", "my-look")])).json.error).toBe(kept.json.error);
  rmSync(lutPath("my-look"), { recursive: true });
  // One the user named like a match's isn't told to match again.
  const cut = (await s.hand([grade("c1", "match-cut")])).json.error;
  expect(cut).toStartWith('The LUT "match-cut" is missing.');

  saveLut("my-look", cube);
  expect(await gone()).toBeUndefined();
  rmSync(lutPath("night"));
  expect(await gone()).toEqual(["night"]);
  expect((await s.hand([grade("c2", "my-look")])).status).toBe(200);
  expect(await gone()).toBeUndefined();
  expect(lutsGoneSaid(["a", "b", "a"])).toBe('The LUTs "a" and "b" are missing.');
  expect(lutsGoneSaid(["a", "b", "c"])).toBe('The LUTs "a", "b" and 1 more LUT are missing.');
});

test("a missing ffmpeg or ffprobe is named by Render and by a still, with how to get it (#950)", async () => {
  const s = await start([CLIP]);
  for (const program of ["ffmpeg", "ffprobe"]) {
    const said = await s.fails(`Executable not found in $PATH: "${program}"`);
    expect(said).toEqual({ words: NO_FFMPEG, gone: undefined });
  }
  expect(NO_FFMPEG).toContain("`mockingbird setup`");
  writeFileSync(join(s.footage, "a.mp4"), "another take");
  const still = (await s.video()).timelines[0]?.clips[0]?.still ?? "";
  const path = process.env.PATH;
  process.env.PATH = "";
  try {
    const res = await s.get(still);
    expect([res.status, await res.json()]).toEqual([501, { error: NO_FFMPEG }]);
  } finally {
    process.env.PATH = path;
  }
});
