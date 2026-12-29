import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeScreen } from "@mockingbird/video";
import { probe } from "../src/inspect/probe.ts";
import { findChrome } from "../src/install/chrome.ts";
import { motionHost } from "../src/render/motion-host.ts";
import { music } from "../src/render/music.ts";
import { publishContactSheet } from "../src/screen/inspection/sheet.ts";

/** The next job beside a file clears what stopped ones left there, and a cut-short answer is never kept (#1359). */

const run = (...args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
};

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("beside the output", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mockingbird-beside-"));
    run(
      ...["-f", "lavfi", "-i", "testsrc=s=64x64:r=10:d=1", "-f", "lavfi"],
      ...["-i", "sine=d=1", "-pix_fmt", "yuv420p", "-shortest", at("talk.mp4")],
    );
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** A folder a stopped job left, three days ago. */
  function left(kind: string) {
    const folder = at(`.mockingbird-${kind}-Abc123`);
    mkdirSync(folder);
    const old = new Date(Date.now() - 3 * 86_400_000);
    utimesSync(folder, old, old);
    return folder;
  }
  const hidden = () => readdirSync(dir).filter((n) => n.startsWith(".mockingbird-"));

  test("screen_normalize", async () => {
    left("normalize");
    await normalizeScreen(
      { path: at("talk.mp4"), duration: 1, audio: true },
      { out: at("normal.mp4") },
    );
    expect(hidden()).toEqual([]);
  });

  const sheet = (out: string) =>
    publishContactSheet(out, { width: 2, height: 2, sheet: Buffer.alloc(12) }, Date.now() + 20_000);
  test("a contact sheet", async () => {
    left("sheet");
    await sheet(at("sheet.png"));
    expect(hidden()).toEqual([]);
  });

  /** A sound mixed into a copy of the video at `drawn`. */
  async function mix(drawn: string) {
    fs.copyFileSync(at("talk.mp4"), drawn);
    run("-f", "lavfi", "-i", "sine=f=220:d=1", at("tone.wav"));
    const tone = { path: at("tone.wav"), at: 0, volume: 0.5, loop: false, duck: false };
    await motionHost.mix(drawn, { audio: true, sounds: [tone], seconds: 1 });
  }
  test("a motion draw's mix", async () => {
    left("mix");
    await mix(at("drawn.mp4"));
    expect(hidden()).toEqual([]);
  });

  // macOS keeps a file's details in a `._` file beside it there. Bun's own recursive delete stops
  // at one that went with its file, and there are no hard links.
  test.skipIf(process.platform !== "darwin")(
    "on an exFAT drive too, where a job that finishes left its folder",
    async () => {
      const [image, disk] = [at("disk.dmg"), at("disk")];
      const hdiutil = (...args: string[]) => {
        const p = Bun.spawnSync(["hdiutil", ...args, "-quiet"]);
        if (p.exitCode !== 0) throw new Error(`hdiutil ${args[0]}: ${p.stderr}`);
      };
      mkdirSync(disk);
      hdiutil("create", "-size", "10m", "-fs", "ExFAT", "-volname", "MB", image);
      hdiutil("attach", "-nobrowse", "-mountpoint", disk, image);
      try {
        await sheet(join(disk, "sheet.png"));
        await mix(join(disk, "drawn.mp4"));
        const made = readdirSync(disk).filter((n) => !n.startsWith("._"));
        expect(made.sort()).toEqual(["drawn.mp4", "sheet.png"]);
      } finally {
        hdiutil("detach", disk, "-force");
      }
    },
    60_000,
  );

  test.skipIf(!findChrome())(
    "a generated bed",
    async () => {
      left("music");
      writeFileSync(
        at("hum.js"),
        `export default (ctx) => { const o = ctx.createOscillator(); o.connect(ctx.destination); o.start(); };`,
      );
      await music(at("hum.js"), at("bed.wav"), { duration: 2, seed: 1 });
      expect(hidden()).toEqual([]);
    },
    60_000,
  );

  test("a probe stopped while writing leaves no answer to be read later", async () => {
    run("-f", "lavfi", "-i", "testsrc=s=64x64:r=10:d=1", "-pix_fmt", "yuv420p", at("half.mp4"));
    const write = fs.writeFileSync;
    const half = spyOn(fs, "writeFileSync").mockImplementation((file, data) => {
      write(file, String(data).slice(0, 2));
      throw new Error("stopped");
    });
    try {
      await probe(at("half.mp4"));
    } finally {
      half.mockRestore();
    }
    const grids = join(process.env.MOCKINGBIRD_HOME as string, "cache", "grids");
    const kept = () =>
      readdirSync(grids)
        .filter((n) => !n.includes("."))
        .map((n) => readFileSync(join(grids, n), "utf8"));
    expect(kept()).not.toContain("gr");
    expect((await probe(at("half.mp4"))).grid).toBeDefined();
    expect(kept()).toContain("grid");
    expect(existsSync(grids)).toBe(true);
  });
});
