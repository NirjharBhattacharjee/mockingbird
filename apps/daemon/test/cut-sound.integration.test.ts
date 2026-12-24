import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "../src/render/cut.ts";
import { place } from "../src/render/place.ts";
import { proxied } from "../src/render/proxy.ts";
import type { Clip, Shaped } from "../src/render/types.ts";

/**
 * The sound just before a cut, whose place can be up to a frame longer than the clip's own sound
 * (#1154), or a frame and a half at a J or L cut (#1089): room tone goes on over it, and a word
 * that was cut out right there isn't heard.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("sound at cuts (integration)", () => {
  let dir = "";
  const home = process.env.MOCKINGBIRD_HOME;
  const ffmpeg = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-cuts-"));
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
  });
  afterAll(() => {
    if (home === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });

  const ms = (t: number) => Math.round(t * 1000) / 1000;
  /** 24 clips to the millisecond, some at a speed, backwards, or with a J or L cut before them; or 5 longer ones, `plain`. */
  const edit = (plain: boolean): Clip[] => {
    let x = 1589;
    const next = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    const clips = Array.from({ length: plain ? 5 : 24 }, (_, i): Clip => {
      const from = ms(i * (plain ? 4.5 : 1.5) + 0.3 + next() * 0.2);
      const speed = { 3: 1.5, 5: 0.5 }[i % 7];
      const effects = [{ name: "vignette" }, ...(i % 5 === 1 ? [{ name: "reverse" }] : [])];
      const own = { from, to: ms(from + (plain ? 2 : 0.5) + next() * 0.3) };
      return plain ? own : { ...own, effects, ...(speed && { speed }) };
    });
    for (let i = 2; !plain && i < clips.length; i += 4) {
      const [a, b] = [clips[i - 1] as Clip, clips[i] as Clip];
      const by = (next() < 0.5 ? 1 : -1) * (0.05 + next() * 0.1);
      a.sound = { from: a.sound?.from ?? a.from, to: ms(a.to + by * (a.speed ?? 1)) };
      b.sound = { from: ms(b.from + by * (b.speed ?? 1)), to: b.to };
    }
    return clips;
  };
  const source = (name: string, sound: string, fps: number, size = "320x180") => {
    const file = join(dir, `${name}.mp4`);
    ffmpeg(
      ...["-f", "lavfi", "-i", `testsrc2=s=${size}:r=${fps === 29.97 ? "30000/1001" : fps}:d=37`],
      ...["-f", "lavfi", "-i", `aevalsrc='${sound}':d=37:s=48000`],
      ...[
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "ultrafast",
        "-g",
        "6",
        "-bf",
        "2",
        "-b:a",
        "256k",
        file,
      ],
    );
    return file;
  };
  /** How loud `file` is from `from` to `to`, in dB, through `filter`, and its length. */
  const reader = (file: string, filter = "anull") => {
    const args = ["-i", file, "-af", filter, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"];
    const pcm = new Float32Array(new Uint8Array(ffmpeg(...args)).buffer);
    const level = (from: number, to: number) => {
      const part = pcm.subarray(Math.round(from * 48_000), Math.round(to * 48_000));
      return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length + 1e-15);
    };
    return { level, length: pcm.length / 48_000 };
  };
  /** `file` cut in each kind of render, `small` from a draft's proxies too. */
  const ways = async (file: string, fps: number, small = false) => {
    const go = async (way: string, clips: Clip[], more: object) => {
      const out = join(dir, `${way}.mp4`);
      rmSync(out, { force: true });
      await render(file, clips, { fps, out, ...more });
      return { way: `${way} at ${fps.toFixed(2)}`, out, clips };
    };
    const own = (plain = false) => edit(plain).map((c) => ({ ...c, path: file }));
    const drafts = small ? await proxied(own()) : [];
    if (small) expect(drafts[1]?.path).not.toBe(file);
    const spawned = spyOn(Bun, "spawn");
    const made = await Promise.all([
      go("draft", own(), { draft: true }),
      go("final", own(), {}),
      go("copied", own(true), {}),
      go("cached", own(), { draft: true, cache: true }),
      ...(small ? [go("proxy", drafts, { draft: true })] : []),
    ]);
    // Only a copied picture is joined from pieces, last of all.
    const joined = spawned.mock.calls.filter(([cmd]) => String(cmd).includes("pieces.txt"));
    spawned.mockRestore();
    expect([fps, joined.length]).toEqual([fps, 1]);
    return made;
  };

  test("room tone has no hole at any cut", async () => {
    for (const fps of [24, 25, 29.97, 30, 60]) {
      const small = fps === 25;
      const room = source("room", "0.0137*(random(0)*2-1)", fps, small ? "1100x1100" : "320x180");
      for (const { way, out } of await ways(room, fps, small)) {
        const { level, length } = reader(out);
        const tone = level(0.1, 0.4);
        // The longest there's nothing over 12 dB under the tone, in ms.
        let [quiet, longest, at] = [0, 0, 0];
        for (let t = 0.02; t < length - 0.02; t += 0.001) {
          quiet = level(t, t + 0.002) < tone - 12 ? quiet + 1 : 0;
          if (quiet > longest) [longest, at] = [quiet, t];
        }
        expect([way, at, longest < 5]).toEqual([way, at, true]);
      }
    }
  }, 300_000);

  test("a word cut out right after the clip isn't heard", async () => {
    const fps = 25;
    // Low where the edit hears it, and as loud but high everywhere else.
    for (const plain of [false, true]) {
      const kept = edit(plain).map(({ sound, from, to }) => sound ?? { from, to });
      const of = kept.map((c) => `between(t,${c.from},${c.to})`).join("+");
      const word = `0.4*if(${of},sin(2*PI*300*t),sin(2*PI*4000*t))`;
      const file = source("word", word, fps, plain ? "320x180" : "1100x1100");
      for (const { way, out, clips } of await ways(file, fps, !plain)) {
        if (way.startsWith("copied") !== plain) continue;
        const speech = reader(out).level(0.1, 0.4);
        const { level } = reader(out, "highpass=f=2500,highpass=f=2500");
        const heard = place(structuredClone(clips) as Shaped[], fps)
          .slice(0, -1)
          .map((c) => {
            const to = c.heard.to / fps;
            const own = c.sound ?? c;
            const from = c.heard.from / fps + (own.to - own.from) / (c.speed ?? 1);
            return from < to - 0.01 ? speech - level(from, to) : 99;
          });
        // AAC smears a little of the word into the clip's own end, in the source.
        expect([way, Math.min(...heard) > 28]).toEqual([way, true]);
      }
    }
  }, 120_000);
});
