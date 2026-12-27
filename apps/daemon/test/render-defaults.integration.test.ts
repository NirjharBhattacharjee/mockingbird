import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { findChrome } from "../src/install/chrome.ts";
import { mcpTools } from "../src/mcp/tools.ts";
import { asrChoice } from "../src/runtime.ts";
import { heardFile } from "../src/transcript/words.ts";

setDefaultTimeout(120_000);

const LOUD = "Defaults used: sound aimed at -14 LUFS (`loudness`).";

/** A render's last line names what it chose, cropped and converted (#977). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a render's defaults (#977)", () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-defaults-"));
  const at = (name: string) => join(dir, name);
  const last = async (args: Record<string, unknown>) => {
    const tool = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render");
    const said = String(await tool?.run(args));
    if (process.env.SHOW) console.log(`${said}\n`);
    return said.split("\n").at(-1) ?? "";
  };
  const make = (file: string, size: string, vf = "format=yuv420p") => {
    const { exitCode, stderr } = Bun.spawnSync([
      ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=30:d=3`],
      ...["-f", "lavfi", "-i", "sine=frequency=220:duration=3", "-vf", vf, at(file)],
    ]);
    if (exitCode !== 0) throw new Error(stderr.toString());
  };
  beforeAll(() => {
    make("wide.mp4", "640x360");
    make("tall.mp4", "360x640");
    make("hdr.mkv", "360x640", "format=yuv420p10le,setparams=color_trc=arib-std-b67");
    const { whisperModel, language } = asrChoice();
    const file = heardFile(at("wide.mp4"), whisperModel, language);
    mkdirSync(dirname(file), { recursive: true });
    const words = ["Well,", "this", "works."].map((w, i) => ({
      ...{ word: ` ${w}`, start: i * 0.5, end: i * 0.5 + 0.4 },
    }));
    writeFileSync(file, JSON.stringify({ covered: [{ from: 0, to: 100 }], words, gaps: [] }));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test.skipIf(!findChrome())("a bare vertical project", async () => {
    const project = at("bare.json");
    edit(project, [
      { op: "set", size: "360x640", captions: {} },
      { op: "add", type: "clip", path: "wide.mp4", from: 0, to: 2 },
      { op: "add", type: "text", text: "Title", from: 0, to: 1 },
      { op: "set", look: { skipped: true } },
    ]);
    const line = await last({ project });
    expect(line).toStartWith("Defaults used: captions in Inter with the spoken word yellow");
    expect(line).toContain("taken off the ends of caption words");
    expect(line).toContain("drawn over the captions, at 0.7 too");
    expect(line).toMatch(/clip \S+ cropped to the middle to fill 360x640, losing 68% of/);
    // A draft reads a proxy or the source, and says the same.
    expect(await last({ project, draft: true })).toBe(line);
    expect(line).toEndWith("; sound aimed at -14 LUFS (`loudness`).");
    expect(await last({ project, soundOnly: true })).toBe(LOUD);
  });

  test("a set focus isn't said, nor is a clip of the frame's own shape", async () => {
    const project = at("set.json");
    edit(project, [
      { op: "set", size: "360x640" },
      { op: "add", type: "clip", path: "wide.mp4", from: 0, to: 1, focus: { x: 0.3, y: 0.5 } },
      { op: "add", type: "clip", path: "tall.mp4", from: 0, to: 1 },
    ]);
    expect(await last({ project })).toBe(LOUD);
    edit(project, [{ op: "set", loudness: -23 }]);
    expect(await last({ project })).not.toContain("Defaults used");
  });

  test("HDR made SDR, in a clip and in an insert", async () => {
    const project = at("hdr.json");
    edit(project, [
      { op: "add", type: "clip", path: "tall.mp4", from: 0, to: 2 },
      { op: "add", type: "insert", path: "hdr.mkv", from: 0, to: 1 },
      { op: "set", look: { skipped: true } },
    ]);
    expect(await last({ project })).toBe(
      "Defaults used: HDR made SDR in hdr.mkv; sound aimed at -14 LUFS (`loudness`).",
    );
  });

  test("clips cut from one video", async () => {
    const clips = [
      { from: 0, to: 1 },
      { from: 1, to: 2, focus: { x: 0.2, y: 0.5 } },
    ];
    expect(await last({ path: at("wide.mp4"), clips, vertical: true })).toBe(
      "Defaults used: clips[0] cropped to the middle to fill 1080x1920, losing 68% of the picture (`focus`, or `fit`).",
    );
    expect(await last({ path: at("wide.mp4"), clips })).not.toContain("Defaults used");
  });
});
