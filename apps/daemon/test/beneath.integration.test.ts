import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beneath } from "../src/render/beneath.ts";
import { place } from "../src/render/place.ts";
import type { Clip, Insert } from "../src/render/types.ts";

/** What's under a page (#978): its key changes with that and with nothing else in the edit. */
test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "the key of what's under a page is of the clips and inserts there, by their place from its start",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-beneath-"));
    try {
      const path = join(dir, "clip.mp4");
      Bun.spawnSync([
        ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=64x36:r=30:d=9"],
        ...["-pix_fmt", "yuv420p", path],
      ]);
      const look = { size: "64x36", fps: 30, draft: false };
      const page = (from: number, to: number): Insert => ({ path: "page.html", from, to });
      const key = async (clips: Clip[], on: Insert, laid: Insert[] = [], as = look) =>
        (await beneath("edit.json", place(clips, 30), as)(on, laid))?.key;
      const [a, b, c]: [Clip, Clip, Clip] = [
        { path, from: 0, to: 2 },
        { path, from: 3, to: 5 },
        { path, from: 6, to: 8 },
      ];
      const was = await key([a, b, c], page(2, 4));
      expect(was).toBeString();
      // Trimmed before it, or after it: the page moves with its clip and nothing under it changed.
      expect(await key([{ ...a, to: 1 }, b, c], page(1, 3))).toBe(was);
      expect(await key([a, b, { ...c, to: 7 }], page(2, 4))).toBe(was);
      expect(await key([a, b, c], page(2, 4), [{ path, from: 0, to: 1 }])).toBe(was);
      // Another stretch, another framing, b-roll laid under it, a draft.
      expect(await key([a, { ...b, from: 3.5 }, c], page(2, 3.5))).not.toBe(was);
      expect(await key([a, { ...b, zoom: 2 }, c], page(2, 4))).not.toBe(was);
      expect(await key([a, b, c], page(2, 4), [{ path, from: 3, to: 5 }])).not.toBe(was);
      expect(await key([a, b, c], page(2, 4), [], { ...look, draft: true })).not.toBe(was);
      // Past the end there's no picture to give it.
      expect(await key([a, b, c], page(6, 7))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
