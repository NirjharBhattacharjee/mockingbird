import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GRACE, trim, trimSoon } from "../src/install/cache.ts";
import { aged, MP4 } from "./workspace-previews.test.ts";
import { cleanup, setup, until } from "./workspace-setup.ts";

/** What the workspace clears from disk, and what it never does (#426). */

afterEach(cleanup);

/** Drafts of two videos, captions beside one, and two full renders, oldest last. */
function renders(at: string) {
  const made = [
    "project-draft-1.mp4",
    "alt-draft-1.mp4",
    "project-draft-3.mp4",
    "project-draft-3.srt",
    "project-render-1.mp4",
    "final.mp4",
  ];
  made.forEach((n, i) => {
    writeFileSync(join(at, n), MP4);
    aged(join(at, n), (i + 1) * 60_000);
  });
  // A second project file beside the first is a video of its own.
  writeFileSync(join(at, "alt.json"), "{}");
}
const KEPT = ["alt-draft-1.mp4", "alt.json", "final.mp4", "project-draft-1.mp4"];

test("a finished preview clears older ones of its video, never a full render", async () => {
  const { file, engine, draft, renders: said } = await setup();
  const at = dirname(file);
  renders(at);
  expect((await draft()).status).toBe(200);
  await until(() => engine.asked.length === 1, 2000);
  // Its own file is the newest; render names it with the first number that's free.
  writeFileSync(join(at, "project-draft-2.mp4"), MP4);
  engine.asked[0]?.finish();
  await until(() => said().some((m) => m.done), 2000);
  expect(readdirSync(at).sort()).toEqual(
    [...KEPT, "project-draft-2.mp4", "project-render-1.mp4", "project.json"]
      .filter((n) => n !== "project-draft-1.mp4")
      .sort(),
  );
});

test("the list has each video's newest preview, and clears the agent's older ones once idle", async () => {
  const { file, engine, draft, video } = await setup();
  const at = dirname(file);
  renders(at);
  // While a preview is being made nothing goes, and the list already leaves older ones out.
  expect((await draft()).status).toBe(200);
  const listed = (await video()).outputs.map((o) => o.name.replace("videos/Film/", ""));
  expect(listed).toEqual([
    "project-draft-1.mp4",
    "alt-draft-1.mp4",
    "project-render-1.mp4",
    "final.mp4",
  ]);
  expect(readdirSync(at)).toContain("project-draft-3.mp4");
  engine.asked[0]?.fail(new Error("no"));
  await until(async () => (await video()).rendering === undefined, 2000);
  expect(readdirSync(at).sort()).toEqual([...KEPT, "project-render-1.mp4", "project.json"].sort());
});

test("settling a conversation clears its previews and keeps its full renders", async () => {
  const { call, thread, file } = await setup();
  const at = dirname(file);
  renders(at);
  expect((await call(`/api/threads/${thread}`, { archived: true })).status).toBe(200);
  expect(readdirSync(at).sort()).toEqual(
    ["alt.json", "final.mp4", "project-render-1.mp4", "project.json"].sort(),
  );
});

test("a file whose sending stops part way leaves nothing in uploads", async () => {
  const { r, home } = await setup();
  const uploads = join(home, "uploads");
  // A browser tab closed mid-send: the headers promise a megabyte, 64 KB arrive, the line drops.
  const socket = connect(r.port, "127.0.0.1");
  await new Promise((ok) => socket.once("connect", ok));
  socket.write(
    `POST /api/uploads?name=partial.mp4 HTTP/1.1\r\nhost: 127.0.0.1:${r.port}\r\nauthorization: Bearer ${r.token}\r\ncontent-type: application/octet-stream\r\ncontent-length: ${1024 * 1024}\r\n\r\n`,
  );
  socket.write(new Uint8Array(64 * 1024));
  await until(() => existsSync(uploads) && readdirSync(uploads).length === 1, 2000);
  socket.destroy();
  await until(() => readdirSync(uploads).length === 0, 2000);
});

test("the stills folder is held to its size, the oldest going first", () => {
  const folder = mkdtempSync(join(tmpdir(), "mb-stills-"));
  try {
    for (const [i, n] of ["new.jpg", "mid.jpg", "old.jpg"].entries()) {
      writeFileSync(join(folder, n), new Uint8Array(1000));
      aged(join(folder, n), i * 60_000);
    }
    // Another process's still on its way isn't counted, or removed.
    writeFileSync(join(folder, "x.jpg.123.part.jpg"), new Uint8Array(1000));
    trim(folder, 2500);
    expect(readdirSync(folder).sort()).toEqual(["mid.jpg", "new.jpg", "x.jpg.123.part.jpg"]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a half-written still is swept once it's an hour old, not before", () => {
  const folder = mkdtempSync(join(tmpdir(), "mb-stills-"));
  try {
    writeFileSync(join(folder, "a.jpg.1.part.jpg"), new Uint8Array(10));
    writeFileSync(join(folder, "b.mkv.2.part.mkv"), new Uint8Array(10));
    aged(join(folder, "a.jpg.1.part.jpg"), 2 * 60 * 60 * 1000);
    trim(folder, Number.POSITIVE_INFINITY);
    expect(readdirSync(folder)).toEqual(["b.mkv.2.part.mkv"]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a folder is scanned once in a window, however many stills are made (#579)", () => {
  const folder = mkdtempSync(join(tmpdir(), "mb-stills-"));
  try {
    const add = (n: string) => writeFileSync(join(folder, n), new Uint8Array(1000));
    add("a.jpg");
    trimSoon(folder, 0, 1_000_000);
    expect(readdirSync(folder)).toEqual([]);
    // A second still in the same window passes the cap until the window is over.
    add("b.jpg");
    trimSoon(folder, 0, 1_000_000 + 29_000);
    expect(readdirSync(folder)).toEqual(["b.jpg"]);
    trimSoon(folder, 0, 1_000_000 + 31_000);
    expect(readdirSync(folder)).toEqual([]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a LUT a render marked used outlives a trim over the cap; an unused one doesn't (#620)", () => {
  const folder = mkdtempSync(join(tmpdir(), "mb-grades-"));
  try {
    const now = Date.now();
    for (const n of ["used.cube", "old.cube"]) {
      writeFileSync(join(folder, n), new Uint8Array(1000));
      aged(join(folder, n), 2 * 60 * 60 * 1000);
    }
    // `graded()` marks the render's LUT used as the render starts.
    utimesSync(join(folder, "used.cube"), new Date(now), new Date(now));
    trimSoon(folder, 0, now, GRACE);
    expect(readdirSync(folder)).toEqual(["used.cube"]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// Windows refuses to remove a file that's open (EBUSY, EPERM); a folder that can't be written to refuses the same way.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a still that can't be removed is left, and trimming goes on",
  () => {
    const folder = mkdtempSync(join(tmpdir(), "mb-stills-"));
    try {
      writeFileSync(join(folder, "old.jpg"), new Uint8Array(1000));
      // A half-written still left from a crash, which the sweep can't remove either.
      writeFileSync(join(folder, "a.jpg.1.part.jpg"), new Uint8Array(10));
      aged(join(folder, "a.jpg.1.part.jpg"), 2 * 60 * 60 * 1000);
      chmodSync(folder, 0o555);
      expect(() => trim(folder, 0)).not.toThrow();
      expect(readdirSync(folder).sort()).toEqual(["a.jpg.1.part.jpg", "old.jpg"]);
    } finally {
      chmodSync(folder, 0o755);
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
