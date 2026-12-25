import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { removeFile } from "@mockingbird/motion/children";
import { RGB } from "../effects/clear.ts";
import { heldAt } from "../inspect/held.ts";
import { RGB_709 } from "../inspect/matrix.ts";
import { probe } from "../inspect/probe.ts";
import { seekable } from "../inspect/stream.ts";
import { hit } from "../install/cache.ts";
import { mockingbirdHome } from "../runtime.ts";
import { inBatches } from "./batch.ts";
import { num, opened } from "./camera.ts";
import { pastEnd, tooFar } from "./past-end.ts";
import { ffmpeg } from "./run.ts";
import type { Clip } from "./types.ts";

/** A source bigger than this on its short side is drafted from a proxy. */
const PROXY_OVER = 1080;

/**
 * `clips` with any from a source bigger than PROXY_OVER read from a proxy of
 * just the stretch it opens: 720 lines of H.264, made once and kept in
 * ~/.mockingbird/cache/proxies/. 4K HEVC decodes so slowly that a half-size
 * draft of a minute of it took 20.7 s from the source and 2.1 s from a proxy,
 * which took 22.2 s to make. Only the stretches used are proxied, so an
 * hour-long source isn't converted for a two-minute edit (#167).
 */
export async function proxied(clips: Clip[]): Promise<Clip[]> {
  // Each source probed once and each proxy made once, two clips at a time (#330).
  const probes = new Map<string, ReturnType<typeof probe>>();
  const made = new Map<string, Promise<void>>();
  const out: Clip[] = [];
  await inBatches(clips, 2, async (c, i) => {
    const own = c.path as string;
    const path = await seekable(own);
    if (!probes.has(path)) probes.set(path, probe(path));
    const p = await (probes.get(path) as ReturnType<typeof probe>);
    if (p.side <= PROXY_OVER) {
      out[i] = c;
      return;
    }
    // Render can't tell from the proxy.
    if (tooFar(c, p.seconds)) throw pastEnd(c, own, p.seconds);
    // From the frame on screen at its start, off a grid (#846, #851), or from 0, before the picture (#879).
    const held = await heldAt(path, c.from, p);
    const { from, to } = opened({ ...c, held });
    const { size, mtimeMs } = statSync(own);
    // 3 and 4 have the sound from before the picture too: what 1 and 2 were made without.
    // 5 to 8 are from an MPEG-TS's copy: 1 to 4 of one opened on the wrong frame (#900).
    // 9 to 16 are RGB made BT.709: 1 to 8 of one had the wrong colours (#1248).
    const rgb = RGB.test(p.pix) && !p.transfer;
    const kind =
      (p.grid ? 1 : 2) + ((held ?? 0) > c.from ? 2 : 0) + (path === own ? 0 : 4) + (rgb ? 8 : 0);
    const key = createHash("sha256")
      .update(JSON.stringify([kind, own, size, mtimeMs, from, to]))
      .digest("hex")
      .slice(0, 32);
    const file = join(mockingbirdHome(), "cache", "proxies", `${key}.mp4`);
    if (!made.has(file)) made.set(file, makeProxy(path, from, to, file, !p.grid, rgb));
    await made.get(file);
    // The proxy starts where the clip's input opened, and can end a frame short of it. Off a grid
    // it ends with its last frame, seconds short on a still screen: render holds that one (#899).
    const length = p.grid ? (await probe(file)).seconds : Number.POSITIVE_INFINITY;
    const moved = (r: { from: number; to: number }) => ({
      from: r.from - from,
      to: Math.min(r.to - from, length),
    });
    out[i] = {
      ...{ ...c, path: file, ...moved(c), ...(c.sound && { sound: moved(c.sound) }) },
      // Checked here, so render doesn't read the proxy's frames again.
      ...(!p.grid && { held: held === undefined ? undefined : held - from }),
    };
  });
  return out;
}

/**
 * A 720-line H.264 proxy of `path` from `from` to `to` seconds at `file`, unless one is there.
 * Off a grid, each frame keeps its time to the source's tick: on the output rate's, a frame a
 * few milliseconds after its place would move to it (#851). An `rgb` one is made BT.709.
 */
async function makeProxy(
  path: string,
  from: number,
  to: number,
  file: string,
  off: boolean,
  rgb: boolean,
) {
  if (hit(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  // One per attempt: another call may be making the same proxy, and cancelling this one removes it.
  const temp = `${file}.${process.pid}-${randomUUID()}.tmp.mp4`;
  try {
    await ffmpeg(
      [
        // No seek at 0, as in seekClips.
        ...["-hwaccel", "auto", ...(num(from) === "0" ? [] : ["-ss", num(from)])],
        ...["-t", num(to - from), "-i", path],
        ...[
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-vf",
          `${rgb ? `${RGB_709},` : ""}scale='if(lt(iw,ih),720,-2)':'if(lt(iw,ih),-2,720)'`,
        ],
        ...(off ? ["-fps_mode", "passthrough", "-enc_time_base", "demux"] : []),
        ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "15"],
        ...["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", temp],
      ],
      `make a draft proxy of ${path}`,
    );
    renameSync(temp, file);
  } finally {
    // Still there if ffmpeg failed or the draft was cancelled (#803).
    await removeFile(temp);
  }
}
