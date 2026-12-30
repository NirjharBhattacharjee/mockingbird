import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Script, scripted } from "@mockingbird/agents";
import { GRADE_DEFAULTS, type MatchResult } from "@mockingbird/grade";
import type { ColourInfo } from "@mockingbird/wire";
import { pendingLuts } from "../src/colour/library.ts";
import { Unreadable } from "../src/colour/match.ts";
import { colourEngine } from "../src/workspace/colour.ts";
import { Refuse } from "../src/workspace/runs.ts";
import { cleanup, ownHome, setup } from "./workspace-setup.ts";

ownHome();

/**
 * The colour tab's routes (#566): the reference it's dropped, what a match
 * can be made against, and the match, with the engine's `matchFiles`
 * replaced by one that says what it was asked. Always a temp
 * MOCKINGBIRD_HOME, so the library of LUTs is never the user's.
 */

const real = colourEngine.match;
const home = process.env.MOCKINGBIRD_HOME;
let luts: string;
beforeEach(() => {
  luts = mkdtempSync(join(tmpdir(), "mb-colour-"));
  process.env.MOCKINGBIRD_HOME = luts;
});
afterEach(async () => {
  colourEngine.match = real;
  if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
  else process.env.MOCKINGBIRD_HOME = home;
  rmSync(luts, { recursive: true, force: true });
  await cleanup();
});

const FIRST = [
  { op: "add", type: "clip", path: "../../footage/a.mp4", from: 1, to: 4 },
  { op: "set", id: "c1", effects: [{ name: "grade", exposure: 0.5 }] },
];
const RESULT = {
  grade: { exposure: 0.5, contrast: 1.2, lut: "match-0123456789ab", lutMix: 0.8 },
  cube: "TITLE x",
  residual: { mean: 1, p95: 2, max: 3 },
  confidence: { skin: 0.9 },
  checks: { monotone: true, folds: 0, maxSlope: 3, maxShift: 0.1 },
  before: { sw: 12 },
  after: { sw: 3 },
} as unknown as MatchResult;

/** A match that records what it was asked and answers `RESULT`. */
const asked: Parameters<typeof colourEngine.match>[0][] = [];
const stand = (answer: () => Promise<MatchResult> = async () => RESULT) => {
  asked.length = 0;
  colourEngine.match = async (r) => {
    asked.push(r);
    return { ...(await answer()), lutPath: "/somewhere/else.cube" };
  };
};

/** What the page does: sends the file to `/api/uploads`, then names the path it got. */
const put = async (s: Awaited<ReturnType<typeof setup>>, name: string, body: string) => {
  const up = await fetch(`${s.base}/api/uploads?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.r.token}`, "content-type": "application/octet-stream" },
    body,
  });
  const { path } = (await up.json()) as { path: string };
  return fetch(`${s.base}/api/threads/${s.thread}/colour/reference`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.r.token}`, "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
};
const info = async (s: Awaited<ReturnType<typeof setup>>) =>
  (await (
    await fetch(`${s.base}/api/threads/${s.thread}/colour`, {
      headers: { authorization: `Bearer ${s.r.token}` },
    })
  ).json()) as ColourInfo;

test("a dropped picture or video lands in the project's references and is listed with the library", async () => {
  const s = await setup({ first: FIRST });
  mkdirSync(join(luts, "luts"));
  writeFileSync(join(luts, "luts", "moody.cube"), "x");
  writeFileSync(join(luts, "luts", "not a name.cube"), "x");

  const res = await put(s, "Sunset.JPG", "pixels");
  expect(res.status).toBe(200);
  const first = (await res.json()) as { name: string; path: string; dropped: true };
  expect([first.name, first.path, first.dropped]).toEqual([
    "Sunset.JPG",
    "references/Sunset.JPG",
    true,
  ]);
  // Another of the same name sits beside it.
  const second = (await (await put(s, "Sunset.JPG", "more pixels")).json()) as { path: string };
  expect(second.path).toBe("references/Sunset-2.JPG");

  const state = (await (
    await fetch(`${s.base}/api/state`, { headers: { authorization: `Bearer ${s.r.token}` } })
  ).json()) as { projects: { dir: string }[] };
  const kept = join(state.projects[0]?.dir ?? "", "references", "Sunset.JPG");
  expect(readFileSync(kept, "utf8")).toBe("pixels");

  const listed = await info(s);
  expect(listed.luts).toEqual(["moody"]);
  expect(listed.references.map((r) => [r.path, r.dropped ?? false])).toEqual([
    ["references/Sunset-2.JPG", true],
    ["references/Sunset.JPG", true],
    ["footage/a.mp4", false],
  ]);
  expect(listed.references[0]?.still).toContain(`/api/threads/${s.thread}/colour?file=`);
});

test("a link whose file is gone or can't be read is left out, and the rest is listed (#1375)", async () => {
  const s = await setup({ first: FIRST });
  expect((await put(s, "mood.jpg", "pixels")).status).toBe(200);
  const footage = realpathSync.native(join(s.dir, "footage"));
  for (const folder of [footage, join(dirname(footage), "references")]) {
    symlinkSync(join(luts, "moved away.mp4"), join(folder, "gone.mp4"));
    // To itself: there, and no program can read it.
    symlinkSync(join(folder, "round.mp4"), join(folder, "round.mp4"));
  }
  const listed = (await info(s)).references.map((r) => r.path);
  expect(listed).toEqual(["references/mood.jpg", "footage/a.mp4"]);
});

test("a file that isn't a picture or a video, or is empty, is refused and nothing is kept", async () => {
  const s = await setup({ first: FIRST });
  const text = await put(s, "notes.txt", "hello");
  expect([text.status, ((await text.json()) as { error: string }).error]).toEqual([
    400,
    "Drop a picture or a video.",
  ]);
  expect((await put(s, "song.wav", "hello")).status).toBe(400);
  expect((await put(s, "logo.svg", "<svg/>")).status).toBe(400);
  expect((await put(s, "empty.png", "")).status).toBe(400);
  // Only what the uploads folder holds can be named.
  const other = await s.call(`/api/threads/${s.thread}/colour/reference`, {
    path: join(s.dir, "videos", "Film", "project.json"),
  });
  expect(other.status).toBe(400);
  expect((await s.call(`/api/threads/${s.thread}/colour/reference`, {})).status).toBe(400);
  expect((await info(s)).references.map((r) => r.path)).toEqual(["footage/a.mp4"]);
});

test("a match reads the clip's footage and saved grade against the reference, and answers without the LUT's text", async () => {
  stand();
  const s = await setup({ first: FIRST });
  const ref = (await (await put(s, "Look.png", "pixels")).json()) as { path: string };
  const res = await s.call(`/api/threads/${s.thread}/colour/match`, {
    video: "Film",
    clip: "c1",
    reference: ref.path,
    strength: 0.6,
  });
  expect(res.status).toBe(200);
  expect(res.json).toEqual({
    grade: RESULT.grade,
    residual: RESULT.residual,
    confidence: RESULT.confidence,
    checks: RESULT.checks,
    before: RESULT.before,
    after: RESULT.after,
  });
  expect(asked.length).toBe(1);
  const [ask] = asked;
  const slashed = (p?: string) => p?.replaceAll("\\", "/") ?? "";
  expect(slashed(ask?.reference.path).endsWith("/Film/references/Look.png")).toBe(true);
  expect(slashed(ask?.clip.path).endsWith("/footage/a.mp4")).toBe(true);
  expect([ask?.clip.from, ask?.clip.to]).toEqual([1, 4]);
  expect(ask?.base).toEqual({ ...GRADE_DEFAULTS, exposure: 0.5 });
  expect(ask?.options).toEqual({ strength: 0.6 });
  // Its LUT waits outside the library until the grade is kept (#574).
  expect(ask?.luts).toBe(pendingLuts());

  // A reference out of the library is read as it's listed.
  const lib = await s.call(`/api/threads/${s.thread}/colour/match`, {
    video: "Film",
    clip: "c1",
    reference: "footage/a.mp4",
  });
  expect(lib.status).toBe(200);
  expect(asked[1]?.options).toBeUndefined();
});

test("a match that fails says so in the answer, and a request that isn't one is refused", async () => {
  const s = await setup({ first: FIRST });
  const ask = (b: unknown) => s.call(`/api/threads/${s.thread}/colour/match`, b);
  stand(async () => {
    throw new Refuse(400, "That reference has no picture in it.");
  });
  expect((await ask({ video: "Film", clip: "c1", reference: "footage/a.mp4" })).json).toEqual({
    error: "That reference has no picture in it.",
  });

  const ok = { video: "Film", clip: "c1", reference: "footage/a.mp4" };
  asked.length = 0;
  for (const bad of [
    {},
    { ...ok, reference: "../../etc/passwd" },
    { ...ok, reference: "references/never-dropped.png" },
    { ...ok, clip: "c9" },
    { ...ok, video: "Nope" },
    { ...ok, strength: 2 },
    { ...ok, strength: "1" },
    "not json",
  ]) {
    expect([(await ask(bad)).status, JSON.stringify(bad)]).toEqual([400, JSON.stringify(bad)]);
  }
  expect(asked).toEqual([]);
});

test("nothing here answers without the token, and a match is refused while the agent works", async () => {
  const long: Script = () =>
    Array.from({ length: 50 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const s = await setup({ first: FIRST, agents: [scripted(long, { delay: 10 })] });
  stand();
  const url = `${s.base}/api/threads/${s.thread}/colour`;
  expect((await fetch(url)).status).toBe(403);
  expect((await fetch(`${url}/match`, { method: "POST", body: "{}" })).status).toBe(403);
  expect((await fetch(`${url}/reference?name=a.png`, { method: "POST", body: "x" })).status).toBe(
    403,
  );

  await s.call(`/api/threads/${s.thread}/send`, { text: "go" });
  const res = await s.call(`/api/threads/${s.thread}/colour/match`, {
    video: "Film",
    clip: "c1",
    reference: "footage/a.mp4",
  });
  expect([res.status, res.json.error]).toEqual([
    409,
    "Wait for the agent to finish before matching colour.",
  ]);
  expect(asked).toEqual([]);
  await s.call(`/api/threads/${s.thread}/stop`, {});
});

test("a match that fails names the file that couldn't be read, and never its path or the program's words (#958)", async () => {
  const s = await setup({ first: FIRST });
  await put(s, "Sunset.jpg", "pixels");
  const ask = { video: "Film", clip: "c1", reference: "references/Sunset.jpg" };
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    const failing = async (error: (r: (typeof asked)[0]) => Error) => {
      logged.mockClear();
      stand(async () => {
        throw error(asked[0] as (typeof asked)[0]);
      });
      return (await s.call(`/api/threads/${s.thread}/colour/match`, ask)).json.error;
    };
    const why = (path: string) => new Error(`ffprobe couldn't read ${path}: moov atom not found`);
    for (const [side, name] of [
      ["clip", "a.mp4"],
      ["reference", "Sunset.jpg"],
    ] as const) {
      expect(await failing((r) => new Unreadable(r[side].path, why(r[side].path)))).toBe(
        `${name} couldn't be read. Check that it plays, then try again.`,
      );
      expect(String(logged.mock.calls[0]?.[0])).toContain("moov atom not found");
    }
    for (const [kind, said] of [
      ["sound", "a.mp4 is only sound, so there's no colour in it to match."],
      ["past", "This part of the timeline starts after a.mp4 ends."],
    ] as const) {
      expect(await failing((r) => new Unreadable(r.clip.path, why(r.clip.path), kind))).toStartWith(
        said,
      );
    }
    expect(await failing((r) => why(r.clip.path))).toStartWith("Something went wrong on this");
    expect(String(logged.mock.calls[0]?.[0])).toContain("moov atom not found");
  } finally {
    logged.mockRestore();
  }
});
