/** Made-up footage and a client for the tests of `color_read`: what a reply shows, and what a picture has at a place. */
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { colourReadTools } from "../src/colour/read/tools.ts";
import { PICTURES } from "../src/mcp/call.ts";

export type Rgb = [number, number, number];
export type Reply = { text: string; shown: { file: string; label: string }[]; bytes: number };

export function footageIn(name: string) {
  const dir = mkdtempSync(join(tmpdir(), name));
  const ffmpeg = (...args: string[]) => {
    const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
    return new Uint8Array(made.stdout);
  };
  /** One picture, decoded by ffmpeg alone: nothing of the engine's is in it. */
  const frame = (file: string, at?: number) => {
    const ppm = ffmpeg(
      ...[...(at === undefined ? [] : ["-ss", String(at)]), "-i", file, "-frames:v", "1"],
      ...["-vf", "format=rgb24", "-c:v", "ppm", "-f", "image2pipe", "-"],
    );
    const head = new TextDecoder().decode(ppm.subarray(0, 40)).match(/^P6\s(\d+) (\d+)\s255\s/);
    if (!head) throw new Error(`No picture in ${file}`);
    return { rgb: ppm.subarray(head[0].length), w: Number(head[1]), h: Number(head[2]) };
  };
  const frames = new Map<string, { rgb: Uint8Array; w: number }>();
  return {
    dir,
    ffmpeg,
    done: () => rmSync(dir, { recursive: true, force: true }),
    /** `seconds` of a source of lavfi's, through `vf`, as BT.709. */
    film(name: string, source: string, vf = "null", seconds = 2, more: string[] = []) {
      const file = join(dir, name);
      const to709 = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p";
      const tags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
      ffmpeg(
        ...["-f", "lavfi", "-i", `${source}:r=25:d=${seconds}`, "-vf", `${vf},${to709}`],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-crf", "6", ...tags, ...more, file],
      );
      return file;
    },
    /** A project of `clips`, two seconds each, and whatever else, written as it is. */
    project(name: string, clips: object[], more: object = {}) {
      const file = join(dir, name, "project.json");
      mkdirSync(join(dir, name), { recursive: true });
      const known = clips.map((c, i) => ({ id: `c${i + 1}`, from: 0, to: 2, ...c }));
      const p = { version: 1, clips: known, texts: [], inserts: [], audio: [], ...more };
      writeFileSync(file, JSON.stringify(p));
      return file;
    },
    /** The colour of `side` pixels round a pixel of a picture, or of a video at `at` seconds, each channel's median. */
    colourAt(file: string, x: number, y: number, side: number, at?: number): Rgb {
      const key = `${file} ${at}`;
      const { rgb, w } = frames.get(key) ?? frame(file, at);
      frames.set(key, { rgb, w });
      const [X, Y] = [Math.round(x - side / 2), Math.round(y - side / 2)];
      return [0, 1, 2].map((k) => {
        const v = Array.from(
          { length: side * side },
          (_, i) => rgb[((Y + Math.floor(i / side)) * w + X + (i % side)) * 3 + k] as number,
        );
        return v.sort((a, b) => a - b)[v.length >> 1] as number;
      }) as Rgb;
    },
    frame,
  };
}

/** `color_read` as a client gets it: pictures go in while they fit, as `callFor` puts them. */
export async function colorRead(args: object): Promise<Reply> {
  const shown: Reply["shown"] = [];
  let left = PICTURES;
  const show = (file: string, label = "") => {
    const { size } = statSync(file);
    if (shown.length && size > left) return false;
    left -= size;
    shown.push({ file, label });
    return true;
  };
  const text = String(
    await colourReadTools[0]?.run(args as never, { show, progress: () => {} } as never),
  );
  const pictures = shown.reduce((n, s) => n + Math.ceil(statSync(s.file).size / 3) * 4, 0);
  const words = JSON.stringify([text, ...shown.map((s) => s.label)]);
  return { text, shown, bytes: pictures + Buffer.byteLength(words) + 100 * shown.length };
}

/** The lines of a reply with a colour for each thing: in the camera's picture, and now. */
export function hexes(text: string): { camera: Rgb; now: Rgb; doubt: string }[] {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
  return text.split("\n").flatMap((line) => {
    const m = line.match(/^\d+ .*?: camera( and now)? (#\w{6})(?:; now (#\w{6}))?/);
    if (!m) return [];
    const doubt = line.split("doubt: ")[1] ?? "";
    return [{ camera: rgb(m[2] as string), now: rgb((m[3] ?? m[2]) as string), doubt }];
  });
}
