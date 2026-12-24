import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle, toSrt } from "@mockingbird/captions";
import { findChrome } from "../src/install/chrome.ts";
import { render } from "../src/render/cut.ts";

/**
 * More captions than ffmpeg can open as inputs of their own (#864). Each spells
 * its number in ten Ms, white for 1 and black on the black picture for 0, between two white
 * ones that show where it starts and ends, read back from every frame.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || !findChrome())(
  "hundreds of captions (integration)",
  () => {
    const FPS = 30;
    const [W, H] = [240, 426];
    const [BITS, LINES] = [10, 3];
    const ffmpeg = (...args: string[]) => {
      const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
      if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      return made.stdout;
    };
    const style = captionStyle({ outline: 0, active: "#000000" });
    const word = (n: number) =>
      `M${n
        .toString(2)
        .padStart(BITS, "0")
        .replace(/0+/g, (z) => `*${"M".repeat(z.length)}*`)
        .replaceAll("1", "M")}M`;

    /** The number each frame's caption spells; 0 for none. */
    const read = (file: string) => {
      const [bw, bh] = [W, 100];
      const crop = `crop=${bw}:${bh}:0:${Math.round((H * 0.7 - bh / 2) / 2) * 2}`;
      const raw = ffmpeg(
        ...["-i", file, "-vf", `${crop},format=gray`, "-fps_mode", "passthrough"],
        ...["-f", "rawvideo", "-"],
      );
      return Array.from({ length: raw.length / (bw * bh) }, (_, f) => {
        // How many bright pixels each column has, then each letter.
        const columns = Array<number>(bw).fill(0);
        for (let i = 0; i < bw * bh; i++)
          if ((raw[f * bw * bh + i] ?? 0) > 128) columns[i % bw] = (columns[i % bw] ?? 0) + 1;
        const [first, last] = [columns.findIndex((n) => n), columns.findLastIndex((n) => n)];
        if (first < 0) return 0;
        const cell = (last + 1 - first) / (BITS + 2);
        const ink = Array<number>(BITS + 2).fill(0);
        for (let x = first; x <= last; x++) {
          const letter = Math.floor((x - first) / cell);
          ink[letter] = (ink[letter] ?? 0) + (columns[x] ?? 0);
        }
        const bits = ink.slice(1, -1).map((n) => +(n > (ink[0] ?? 0) / 2));
        return Number.parseInt(bits.join(""), 2);
      });
    };

    test("each shows on its own frames, in one pass and under an adjustment layer", async () => {
      const dir = mkdtempSync(join(tmpdir(), "mb-many-"));
      try {
        // Two or three frames each, on one to three lines, back to back but for a gap after every fifth.
        const want: number[] = [];
        const cues = Array.from({ length: 620 }, (_, i) => {
          const n = i + 1;
          const start = want.length / FPS;
          for (let f = 0; f < 2 + (i % 2); f++) want.push(n);
          const end = want.length / FPS;
          if (n % 5 === 0) want.push(0, 0);
          return {
            start,
            end,
            text: Array(1 + (i % LINES))
              .fill(word(n))
              .join("\n"),
          };
        });
        const seconds = want.length / FPS;
        const source = join(dir, "s.mp4");
        ffmpeg(
          ...["-f", "lavfi", "-i", `color=black:s=${W}x${H}:r=${FPS}:d=${seconds + 1}`],
          ...["-pix_fmt", "yuv420p", "-preset", "ultrafast", source],
        );
        const clips = [{ from: 0, to: seconds }];
        const look = { captions: toSrt(cues), captionStyle: style, fps: FPS };
        const adjust = [{ from: 0, to: seconds, effects: [{ name: "color", contrast: 1.01 }] }];
        for (const [name, way] of [
          ["pass", {}],
          ["layer", { adjust, cache: true }],
        ] as const) {
          const out = join(dir, `${name}.mp4`);
          const said = await render(source, structuredClone(clips), {
            ...{ ...look, ...way, out },
          } as Parameters<typeof render>[2]);
          expect(said).toContain("captions drawn on the picture");
          if (name === "layer") expect(said).toContain("0 of 1 segments reused");
          expect(read(out)).toEqual(want);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 300_000);
  },
);
