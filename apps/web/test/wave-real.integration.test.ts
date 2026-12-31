import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { edit } from "../../../packages/timeline/src/index.ts";
import { workspace } from "./real.ts";

/** Four quiet seconds, then four of a loud tone, under a plain picture. */
const footage = (file: string) => {
  const made = Bun.spawnSync(
    [
      ...["ffmpeg", "-v", "error", "-y"],
      ...["-f", "lavfi", "-i", "color=gray:s=320x180:r=30:d=8"],
      ...["-f", "lavfi", "-i", "aevalsrc='0.6*sin(2*PI*300*t)*gte(t,4)':s=48000:d=8"],
      ...["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", file],
    ],
    { stdin: "ignore" },
  );
  if (!made.success) throw new Error(made.stderr.toString());
};

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the timeline draws the voice the real server heard in the footage, where the clip says it",
  async () => {
    const ws = await workspace({ prefix: "web-wave-" });
    try {
      const folder = join(ws.root, "Beach");
      mkdirSync(join(folder, "footage"), { recursive: true });
      footage(join(folder, "footage", "a.mp4"));
      const path = "../../footage/a.mp4";
      edit(join(folder, "videos", "Beach", "project.json"), [
        { op: "add", type: "clip", path, from: 2, to: 6 },
      ]);
      await ws.page.eval(`(async () => {
        const post = async (path, body) => {
          const headers = { "content-type": "application/json" };
          const res = await fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
          if (!res.ok) throw new Error(path + " answered " + res.status + ": " + (await res.text()));
          return res.json();
        };
        const { project } = await post("/api/projects", { folder: ${JSON.stringify(folder)} });
        await post("/api/projects/" + project + "/threads", {});
      })()`);
      await ws.page.eval("window.old = true; location.reload()");
      await ws.page.until(
        `!window.old && document.querySelector('[data-row="Voice"] [data-wave][data-state="drawn"]')`,
      );
      /** How tall the wave is at a second of the finished video, as a share of its track. */
      const tallAt = (second: number) =>
        ws.page.eval<number>(`(async () => {
          for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
          const el = document.querySelector('[data-row="Voice"] [data-wave]');
          const line = el.querySelector("path");
          const at = el.createSVGPoint();
          at.x = (${second} / 4) * el.clientWidth;
          let tall = 0;
          for (at.y = 0.25; at.y < el.clientHeight; at.y += 0.5) tall += line.isPointInFill(at) / 2;
          return tall / el.clientHeight;
        })()`);
      // The clip starts two seconds in, so the tone comes two seconds after its start.
      expect(await tallAt(1)).toBeLessThan(0.1);
      expect(await tallAt(1.8)).toBeLessThan(0.1);
      expect(await tallAt(2.2)).toBeGreaterThan(0.5);
      expect(await tallAt(3)).toBeGreaterThan(0.5);
    } finally {
      await ws.close();
    }
  },
  60_000,
);
