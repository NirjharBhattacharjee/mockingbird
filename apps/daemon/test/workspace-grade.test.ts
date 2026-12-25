import { afterEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type Script, scripted } from "@mockingbird/agents";
import { GRADE_DEFAULTS, GRADE_LOOKS } from "@mockingbird/grade";
import { bakeInto } from "@mockingbird/grade/bake";
import { load } from "@mockingbird/timeline";
import {
  lutPath,
  lutsWith,
  PENDING_MAX,
  PENDING_MS,
  pendingLuts,
  prunePending,
  saveLut,
} from "../src/colour/library.ts";
import { LOOKS, userLuts } from "../src/guide.ts";
import { lutOf, withGrade } from "../src/workspace/grade.ts";
import { CLIP, cleanup, NO_PICTURE, ownHome, setup } from "./workspace-setup.ts";

ownHome();

afterEach(cleanup);

const FIRST = [
  { op: "add", type: "clip", path: CLIP, from: 0, to: 4 },
  { op: "set", id: "c1", effects: [{ name: "color", saturation: 0.5 }] },
];

test("a grade by hand is one version, keeps the clip's other effects, and null clears it", async () => {
  const { hand, file, video } = await setup({ first: FIRST });
  const versions = (await video()).versions.length;
  const res = await hand([{ op: "grade", id: "c1", grade: { input: "slog3", gainR: 1.1 } }]);
  expect([res.status, res.json]).toEqual([200, {}]);
  expect(load(file).project.clips[0]?.effects).toEqual([
    { name: "color", saturation: 0.5 },
    { name: "grade", input: "slog3", gainR: 1.1 },
  ]);
  const v = await video();
  expect(v.versions.length).toBe(versions + 1);
  expect(v.looks).toEqual([...GRADE_LOOKS]);
  expect(v.timelines[0]?.clips[0]?.grade).toEqual({
    ...GRADE_DEFAULTS,
    input: "slog3",
    gainR: 1.1,
  });

  expect((await hand([{ op: "grade", id: "c1", grade: null }])).status).toBe(200);
  expect(load(file).project.clips[0]?.effects).toEqual([{ name: "color", saturation: 0.5 }]);
  expect((await video()).timelines[0]?.clips[0]?.grade).toBeUndefined();
});

test("a grade by hand keeps the mask the agent put on it (#558)", async () => {
  const mask = { shape: "rect", x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const { hand, file } = await setup({
    first: [FIRST[0], { op: "set", id: "c1", effects: [{ name: "grade", exposure: 0.2, mask }] }],
  });
  expect((await hand([{ op: "grade", id: "c1", grade: { exposure: 0.5 } }])).status).toBe(200);
  expect(load(file).project.clips[0]?.effects).toEqual([{ name: "grade", exposure: 0.5, mask }]);
});

test("a masked grade is flagged, so the tab can say the preview shows it everywhere (#917)", async () => {
  const mask = { shape: "rect", x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const { video, hand } = await setup({
    first: [FIRST[0], { op: "set", id: "c1", effects: [{ name: "grade", exposure: 2, mask }] }],
  });
  expect((await video()).timelines[0]?.clips[0]?.masked).toBe(true);
  expect((await hand([{ op: "grade", id: "c1", grade: null }])).status).toBe(200);
  expect((await video()).timelines[0]?.clips[0]?.masked).toBeUndefined();
});

test("a grade by hand leaves a window over it as it is, and in its place (#__WINDOW__)", async () => {
  const mask = { shape: "ellipse", x: -0.1, y: 0.1, w: 0.5, h: 1.2, feather: 0.1 };
  const window = { name: "grade", gammaM: 1.3, saturation: 1.1, mask };
  const effects = [{ name: "grade", exposure: 0.2 }, window, { name: "blur" }];
  const { hand, file, video } = await setup({
    first: [FIRST[0], { op: "set", id: "c1", effects }],
  });
  expect((await video()).timelines[0]?.clips[0]?.grade).toMatchObject({ exposure: 0.2, gammaM: 1 });
  expect((await hand([{ op: "grade", id: "c1", grade: { exposure: 0.5 } }])).status).toBe(200);
  expect(load(file).project.clips[0]?.effects).toEqual([
    { name: "grade", exposure: 0.5 },
    window,
    { name: "blur" },
  ]);
  expect((await hand([{ op: "grade", id: "c1", grade: null }])).status).toBe(200);
  expect(load(file).project.clips[0]?.effects).toEqual([{ name: "blur" }]);
});

test("a grade that isn't one, or on no clip, changes nothing", async () => {
  const { hand, file } = await setup({ first: FIRST });
  const before = readFileSync(file, "utf8");
  const bad = await hand([{ op: "grade", id: "c1", grade: { input: "dlog" } }]);
  expect(bad.status).toBe(400);
  expect(String(bad.json.error)).toMatch(/^That grade can't be used: input must be one of/);
  expect((await hand([{ op: "grade", id: "c9", grade: {} }])).status).toBe(400);
  expect((await hand([{ op: "grade", id: "c1", grade: {}, x: 1 }])).status).toBe(400);
  expect((await hand([{ op: "grade", id: "c1" }])).status).toBe(400);
  expect(readFileSync(file, "utf8")).toBe(before);
});

test("a grade by hand is refused while the agent works", async () => {
  const long: Script = () =>
    Array.from({ length: 50 }, (_, i) => ({ type: "text" as const, id: "t", delta: `${i} ` }));
  const { call, thread, hand, file } = await setup({
    first: FIRST,
    agents: [scripted(long, { delay: 10 })],
  });
  const before = readFileSync(file, "utf8");
  await call(`/api/threads/${thread}/send`, { text: "go" });
  const res = await hand([{ op: "grade", id: "c1", grade: { exposure: 1 } }]);
  expect([res.status, res.json.error]).toEqual([
    409,
    "Wait for the agent to finish before changing the video by hand.",
  ]);
  expect(readFileSync(file, "utf8")).toBe(before);
  await call(`/api/threads/${thread}/stop`, {});
});

test("the still route refuses a grade that isn't one", async () => {
  const { base, thread, r } = await setup({ first: FIRST });
  const get = (q: string) =>
    fetch(`${base}/api/threads/${thread}/still?file=footage%2Fa.mp4&t=0&${q}`, {
      headers: { authorization: `Bearer ${r.token}` },
    });
  expect((await get("grade=nope")).status).toBe(400);
  expect((await get(`grade=${encodeURIComponent('{"input":"dlog"}')}`)).status).toBe(400);
  // Footage ffmpeg can't read is no picture, graded or not.
  expect((await get(`grade=${encodeURIComponent('{"input":"slog3"}')}`)).status).toBe(NO_PICTURE);
});

test("the source route serves a clip's video whole, and no other kind of file", async () => {
  const { base, thread, dir, r } = await setup({ first: FIRST });
  const get = (file: string) =>
    fetch(`${base}/api/threads/${thread}/source?file=${encodeURIComponent(file)}`, {
      headers: { authorization: `Bearer ${r.token}` },
    });
  const video = await get("footage/a.mp4");
  expect([video.status, await video.text()]).toEqual([200, "not really a video"]);
  writeFileSync(join(dir, "notes.txt"), "private");
  const other = await get("notes.txt");
  expect([other.status, await other.json()]).toEqual([400, { error: "That file isn't a video." }]);
});

test("the LUT route answers a grade's .cube, a 304 for the one the page has, and refuses no grade", async () => {
  const at = (g?: object) =>
    new URL(
      `http://127.0.0.1/api/lut${g ? `?grade=${encodeURIComponent(JSON.stringify(g))}` : ""}`,
    );
  const get = (u: URL, etag?: string) =>
    lutOf(new Request(u.href, { headers: etag ? { "if-none-match": etag } : {} }), u);
  const g = { input: "slog3", look: "teal-orange" };
  const res = await get(at(g));
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("LUT_3D_SIZE 33");
  const etag = res.headers.get("etag") ?? "";
  expect(etag).toMatch(/^"mockingbird-grade-[0-9a-f]{12}"$/);
  expect((await get(at(g), etag)).status).toBe(304);
  expect((await get(at({ ...g, saturation: 1.2 }), etag)).status).toBe(200);
  // While a control moves, a grade with a hue curve answers the small LUT, under its own ETag (#894).
  const hue = at({ hueSat: "0/0.5 0.4/0.9" });
  const full = await get(hue);
  hue.searchParams.set("moving", "1");
  const small = await get(hue, full.headers.get("etag") ?? "");
  expect([small.status, await small.text()]).toEqual([200, expect.stringContaining("SIZE 33")]);
  expect(await full.text()).toContain("LUT_3D_SIZE 65");
  await expect(get(at())).rejects.toThrow("A LUT needs a grade.");
  await expect(get(at({ saturation: "lots" }))).rejects.toThrow("That grade can't be used");
});

test("a drag writes no LUT, and a settled still keeps the one the live view showed (#891)", async () => {
  const dir = join(process.env.MOCKINGBIRD_HOME as string, "cache", "grades");
  bakeInto(dir);
  const kept = () => (existsSync(dir) ? readdirSync(dir) : []);
  const at = (g: object, more = "") =>
    new URL(`http://127.0.0.1/api/lut?grade=${JSON.stringify(g)}${more}`);
  try {
    for (let i = 0; i < 12; i++) {
      const u = at({ exposure: i / 100 }, "&moving=1");
      expect((await lutOf(new Request(u.href), at({ exposure: i / 100 }))).status).toBe(200);
      const during = await withGrade(u, async (f) => [f?.includes("mockingbird-moving"), kept()]);
      expect(during).toEqual([
        true,
        [expect.stringMatching(/^mockingbird-moving\..*\.part\.cube$/)],
      ]);
      expect(kept()).toEqual([]);
    }
    // A still that fails leaves nothing either.
    const u = at({ exposure: 0.5 }, "&moving=1");
    await expect(withGrade(u, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(kept()).toEqual([]);
    // Settled, the still's LUT is the live view's, to the hash.
    const settled = at({ exposure: 0.2 });
    const etag = (await lutOf(new Request(settled.href), settled)).headers.get("etag");
    expect(await withGrade(settled, async (f) => f?.includes("mockingbird-grade"))).toBe(true);
    expect(kept().map((f) => `"${f.replace(".cube", "")}"`)).toEqual([etag as string]);
  } finally {
    bakeInto(tmpdir());
  }
});

test("settled stills hold the kept LUTs to their cap, but never one used within the hour (#891)", async () => {
  const was = process.env.MOCKINGBIRD_HOME;
  const home = mkdtempSync(join(tmpdir(), "mb-grades-"));
  const dir = join(home, "cache", "grades");
  try {
    process.env.MOCKINGBIRD_HOME = home;
    bakeInto(dir);
    mkdirSync(dir, { recursive: true });
    const put = (name: string, hoursAgo: number) => {
      writeFileSync(join(dir, name), "");
      truncateSync(join(dir, name), 100 << 20);
      const at = new Date(Date.now() - hoursAgo * 3600_000);
      utimesSync(join(dir, name), at, at);
    };
    // 400 MB, against a cap of 256.
    for (const [name, hours] of [
      ["older.cube", 4],
      ["old.cube", 3],
      ["b.cube", 0.5],
      ["c.cube", 0.2],
    ] as const)
      put(name, hours);
    const url = new URL('http://127.0.0.1/still?grade={"exposure":0.31}');
    const filter = await withGrade(url, async (f) => f);
    const kept = readdirSync(dir).sort();
    expect(kept).toEqual(["b.cube", "c.cube", expect.stringMatching(/^mockingbird-grade-/)]);
    expect(filter).toContain(kept[2] as string);
  } finally {
    process.env.MOCKINGBIRD_HOME = was;
    bakeInto(tmpdir());
    rmSync(home, { recursive: true, force: true });
  }
});

test("a moving still is kept by its grade, and stands though its LUT won't go (#891)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-moving-"));
  bakeInto(dir);
  try {
    const ask = (exposure: number) =>
      withGrade(
        new URL(`http://127.0.0.1/still?moving=1&grade={"exposure":${exposure}}`),
        async (filter, key) => [filter, key],
      );
    const [a, b, other] = [await ask(0.1), await ask(0.1), await ask(0.2)];
    // Its own file each time, so two at once don't take away each other's.
    expect(a[0]).not.toBe(b[0] as string);
    expect(a[1]).toBe(b[1] as string);
    expect(a[1]).not.toBe(other[1] as string);
    // A file that can't be removed, as one open on Windows: a folder in its place.
    const url = new URL('http://127.0.0.1/still?moving=1&grade={"exposure":0.1}');
    const made = await withGrade(url, async () => {
      const lut = join(dir, readdirSync(dir)[0] as string);
      rmSync(lut);
      mkdirSync(lut);
      return "the still";
    });
    expect(made).toBe("the still");
  } finally {
    bakeInto(tmpdir());
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a match's LUT waits with the pending ones and reaches the library only when its grade is kept (#574)", async () => {
  const { hand, file } = await setup({ first: FIRST });
  const name = `match-${randomBytes(6).toString("hex")}`;
  const cube = readFileSync(join(LOOKS, "teal-orange.cube"), "utf8");
  saveLut(name, cube, pendingLuts());
  try {
    // Matched and shown, not kept: the still reads it from the pending ones.
    expect(lutsWith(name)).toBe(pendingLuts());
    expect(existsSync(lutPath(name))).toBe(false);
    // The live view's LUT route reads it from there too.
    const url = new URL(`http://127.0.0.1/api/lut?grade=${JSON.stringify({ lut: name })}`);
    const live = await lutOf(new Request(url.href), url);
    expect(live.status).toBe(200);
    expect(await live.text()).toContain("LUT_3D_SIZE 33");
    const res = await hand([{ op: "grade", id: "c1", grade: { lut: name, lutMix: 0.8 } }]);
    expect(res.status).toBe(200);
    expect(load(file).project.clips[0]?.effects?.at(-1)).toEqual({
      name: "grade",
      lut: name,
      lutMix: 0.8,
    });
    expect(readFileSync(lutPath(name), "utf8")).toBe(cube);
    expect(lutsWith(name)).toBe(userLuts());
  } finally {
    rmSync(lutPath(name, pendingLuts()), { force: true });
  }
});

test("a kept grade whose pending LUT is gone is refused, and a refused change keeps no LUT (#574)", async () => {
  const { hand, file } = await setup({ first: FIRST });
  const before = readFileSync(file, "utf8");
  // The OS cleared the temp folder between the match and the keep.
  const gone = `match-${randomBytes(6).toString("hex")}`;
  const res = await hand([{ op: "grade", id: "c1", grade: { lut: gone } }]);
  expect([res.status, res.json.error]).toEqual([
    400,
    "That match's LUT is gone, so nothing was changed. Match again.",
  ]);
  // A change refused after the grade was read leaves its LUT pending.
  const name = `match-${randomBytes(6).toString("hex")}`;
  saveLut(name, readFileSync(join(LOOKS, "teal-orange.cube"), "utf8"), pendingLuts());
  try {
    const both = [
      { op: "grade", id: "c1", grade: { lut: name } },
      { op: "trim", id: "c9", from: 1 },
    ];
    expect((await hand(both)).status).toBe(400);
    expect(existsSync(lutPath(name))).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally {
    rmSync(lutPath(name, pendingLuts()), { force: true });
  }
});

test("pending match LUTs are pruned: past a day, and past the newest few (#574)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-pending-"));
  try {
    const now = Date.now();
    const put = (name: string, ago: number) => {
      saveLut(name, "LUT_3D_SIZE 2\n", dir);
      const t = (now - ago) / 1000;
      utimesSync(lutPath(name, dir), t, t);
    };
    put("old", PENDING_MS + 60_000);
    for (let i = 0; i < PENDING_MAX + 2; i++) put(`m-${i}`, i * 1000);
    prunePending(dir, now);
    const left = readdirSync(dir).sort();
    expect(left).toHaveLength(PENDING_MAX);
    expect(left).not.toContain("old.cube");
    // The newest are kept: m-0 is the newest, m-21 the oldest.
    expect(left).toContain("m-0.cube");
    expect(left).not.toContain(`m-${PENDING_MAX + 1}.cube`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // In the home, beside the library: never a shared temp folder, and in a
  // test a throwaway home, integration runs too, so a test never prunes the
  // user's own matches.
  expect(pendingLuts()).toBe(join(process.env.MOCKINGBIRD_HOME ?? "", "luts-pending"));
  expect(pendingLuts()).not.toBe(join(homedir(), ".mockingbird", "luts-pending"));
});

test("Keep is whole or nothing: a LUT that can't be copied leaves the project, a refused save the library (#574)", async () => {
  const { hand, file } = await setup({ first: FIRST });
  const before = readFileSync(file, "utf8");
  const name = `match-${randomBytes(6).toString("hex")}`;
  saveLut(name, readFileSync(join(LOOKS, "teal-orange.cube"), "utf8"), pendingLuts());
  const keep = () => hand([{ op: "grade", id: "c1", grade: { lut: name } }]);
  // The library can't be written: a file where its folder goes, in a home of its own.
  const home = process.env.MOCKINGBIRD_HOME;
  const other = mkdtempSync(join(tmpdir(), "mb-home-"));
  try {
    process.env.MOCKINGBIRD_HOME = other;
    saveLut(name, readFileSync(join(LOOKS, "teal-orange.cube"), "utf8"), pendingLuts());
    writeFileSync(userLuts(), "not a folder");
    // Before, the grade was saved and then the copy failed: a 400 with the project changed.
    expect((await keep()).status).toBe(400);
    expect(readFileSync(file, "utf8")).toBe(before);
  } finally {
    process.env.MOCKINGBIRD_HOME = home;
    rmSync(other, { recursive: true, force: true });
  }
  // The project can't be saved: a folder where its temp file goes.
  const temp = `${file}.${process.pid}.tmp`;
  mkdirSync(temp);
  try {
    expect((await keep()).status).toBe(400);
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(existsSync(lutPath(name))).toBe(false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  // A grade set and cleared in one change keeps nothing either.
  const cleared = await hand([
    { op: "grade", id: "c1", grade: { lut: name } },
    { op: "grade", id: "c1", grade: null },
  ]);
  expect(cleared.status).toBe(200);
  expect(existsSync(lutPath(name))).toBe(false);
  expect((await keep()).status).toBe(200);
  expect(existsSync(lutPath(name))).toBe(true);
});
