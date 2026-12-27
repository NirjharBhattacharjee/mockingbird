import { afterEach, expect, spyOn, test } from "bun:test";
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { load } from "@mockingbird/timeline";
import type { State } from "@mockingbird/wire";
import type { Probe } from "../src/workspace/hand.ts";
import { restarted } from "./ts-packets.ts";
import { CLIP, cleanup, setup, until } from "./workspace-setup.ts";

/** Footage added to the timeline by hand from the project's library (#407). */

afterEach(cleanup);

/** Footage six seconds long, whatever the file holds. */
const six: Probe = async () => ({ formatTiming: { duration: "6" } }) as Awaited<ReturnType<Probe>>;

test("footage is added from the project's library, whole, at the end (#407)", async () => {
  const { hand, file, video } = await setup({ probe: six });
  const res = await hand([{ op: "add", name: "a.mp4" }]);
  expect([res.status, res.json]).toEqual([200, {}]);
  expect(load(file).project.clips.at(-1)).toMatchObject({ path: CLIP, from: 0, to: 6 });
  expect(load(file).project.clips).toHaveLength(3);
  expect((await video()).versions[0]?.changes.map((c) => c.text).join("\n")).toMatch(/a\.mp4/);
});

test("only footage the library lists can be added: no path, nothing outside it (#407)", async () => {
  const { hand, file } = await setup({ probe: six });
  const before = readFileSync(file, "utf8");
  const gone = "That footage isn't in the project's library any more. Reload the page.";
  for (const name of ["../a.mp4", "/etc/hosts", "footage/a.mp4", "b.mp4", "pic.png"]) {
    const res = await hand([{ op: "add", name }]);
    expect([name, res.status, res.json.error]).toEqual([name, 400, gone]);
  }
  // Fields of the edit tool's own add are refused, not passed on.
  const path = await hand([{ op: "add", name: "a.mp4", path: "/etc/hosts" }]);
  expect(path.status).toBe(400);
  expect(readFileSync(file, "utf8")).toBe(before);
});

test("footage renamed while it's being measured isn't added under its old name (#407)", async () => {
  let started = false;
  let measured = () => {};
  const probe = (() => {
    started = true;
    return new Promise((ok) => {
      measured = () => ok({ formatTiming: { duration: "6" } });
    });
  }) as unknown as Probe;
  const { hand, file, call, base, r } = await setup({ probe, first: [] });
  const state = (await (
    await fetch(`${base}/api/state`, { headers: { authorization: `Bearer ${r.token}` } })
  ).json()) as State;
  const project = state.projects[0]?.id;
  const before = readFileSync(file, "utf8");
  const adding = hand([{ op: "add", name: "a.mp4" }]);
  await until(() => started);
  const renamed = await call(`/api/projects/${project}/library/rename`, {
    kind: "footage",
    name: "a.mp4",
    to: "b.mp4",
  });
  expect(renamed.status).toBe(200);
  measured();
  const res = await adding;
  expect([res.status, res.json.error]).toEqual([
    400,
    "That footage isn't in the project's library any more. Reload the page.",
  ]);
  expect(readFileSync(file, "utf8")).toBe(before);
});

test("in one change adding two pieces of footage, the first renamed while the second is measured isn't added (#407)", async () => {
  let held = false;
  let measured = () => {};
  const probe = ((path: string) => {
    if (!path.endsWith("b.mp4")) return six(path, 0);
    held = true;
    return new Promise((ok) => {
      measured = () => ok({ formatTiming: { duration: "6" } });
    });
  }) as unknown as Probe;
  const footage = (f: string) => {
    writeFileSync(f, "not really a video");
    writeFileSync(join(dirname(f), "b.mp4"), "not really a video");
  };
  const { hand, file, call, base, r } = await setup({ probe, footage, first: [] });
  const state = (await (
    await fetch(`${base}/api/state`, { headers: { authorization: `Bearer ${r.token}` } })
  ).json()) as State;
  const project = state.projects[0]?.id;
  const before = readFileSync(file, "utf8");
  const adding = hand([
    { op: "add", name: "a.mp4" },
    { op: "add", name: "b.mp4" },
  ]);
  await until(() => held);
  const renamed = await call(`/api/projects/${project}/library/rename`, {
    kind: "footage",
    name: "a.mp4",
    to: "c.mp4",
  });
  expect(renamed.status).toBe(200);
  measured();
  const res = await adding;
  expect([res.status, res.json.error]).toEqual([
    400,
    "That footage isn't in the project's library any more. Reload the page.",
  ]);
  expect(readFileSync(file, "utf8")).toBe(before);
});

test("footage that can't be read isn't added (#407)", async () => {
  const { hand, file } = await setup();
  // An ffprobe of our own that fails on the file: CI's Mac has none installed.
  const bin = mkdtempSync(join(tmpdir(), "mb-ffprobe-"));
  if (process.platform === "win32") writeFileSync(join(bin, "ffprobe.cmd"), "@exit /b 1\r\n");
  else writeFileSync(join(bin, "ffprobe"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = bin;
  try {
    const res = await hand([{ op: "add", name: "a.mp4" }]);
    expect([res.status, res.json.error]).toEqual([
      400,
      "That footage couldn't be read, so it wasn't added. Check it plays.",
    ]);
  } finally {
    process.env.PATH = path;
    rmSync(bin, { recursive: true });
  }
  expect(load(file).project.clips).toHaveLength(2);
});

test("a recording there's no room to copy isn't added, and the reason is the disk (#1233)", async () => {
  const footage = (f: string) => {
    writeFileSync(f, "not really a video");
    writeFileSync(join(dirname(f), "tv.ts"), restarted());
  };
  const { hand, file } = await setup({ probe: six, footage });
  const full = spyOn(fs, "statfsSync").mockReturnValue({
    bavail: 1,
    bsize: 4096,
  } as unknown as ReturnType<typeof fs.statfsSync>);
  try {
    const res = await hand([{ op: "add", name: "tv.ts" }]);
    expect(res.status).toBe(400);
    expect(res.json.error).toMatch(
      /^There isn't room on the disk to read tv\.ts: .* Free some space, or convert it to an MP4\.$/,
    );
  } finally {
    full.mockRestore();
  }
  expect(load(file).project.clips).toHaveLength(2);
});

test("a thread with no video gets one for the footage added to it, by a plain name (#407)", async () => {
  const { hand, dir, video } = await setup({ probe: six });
  rmSync(join(dir, "videos"), { recursive: true });
  expect((await video()).timelines).toEqual([]);
  for (const name of ["../Out", ".hidden", "a/b", ""]) {
    const res = await hand([{ op: "add", name: "a.mp4" }], name);
    expect([name, res.status]).toEqual([name, 400]);
  }
  // Only an add makes one.
  expect((await hand([{ op: "remove", id: "c1" }], "New")).status).toBe(400);
  expect((await hand([{ op: "add", name: "a.mp4" }], "Lisbon")).status).toBe(200);
  const [t] = (await video()).timelines;
  expect([t?.name, t?.clips.length, t?.length]).toEqual(["Lisbon", 1, 6]);
  const made = load(join(dir, "videos", "Lisbon", "project.json")).project;
  expect(made.clips[0]).toMatchObject({ path: CLIP, from: 0, to: 6 });
});

test("with ffprobe missing, adding footage says so, not that the file is bad (#1109)", async () => {
  const gone: Probe = async () => {
    throw new Error("ffprobe is unavailable. Install it locally and try again.");
  };
  const { hand } = await setup({ probe: gone });
  const path = process.env.PATH;
  // An empty PATH: ffprobe isn't found, whatever this computer has.
  process.env.PATH = "";
  try {
    const res = await hand([{ op: "add", name: "a.mp4" }]);
    expect(res.status).toBe(400);
    expect(res.json.error).toStartWith("ffmpeg is missing from this computer");
  } finally {
    process.env.PATH = path;
  }
});
