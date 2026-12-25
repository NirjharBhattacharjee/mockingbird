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
  /** 24 clips to the millisecond, some at a speed, backwards, both, or with a J or L cut before them; or 5 longer ones, `plain`. */
  const edit = (plain: boolean): Clip[] => {
    let x = 1589;
    const next = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    const clips = Array.from({ length: plain ? 5 : 24 }, (_, i): Clip => {
      const from = ms(i * (plain ? 4.5 : 1.5) + 0.3 + next() * 0.2);
      const speed = { 1: 2, 3: 1.5, 4: 0.5, 5: 0.5 }[i % 7];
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
        // The longest there's nothing over 15 dB under the tone, in ms: what fills a gap is 9 under.
        let [quiet, longest, at] = [0, 0, 0];
        for (let t = 0.02; t < length - 0.02; t += 0.001) {
          quiet = level(t, t + 0.002) < tone - 15 ? quiet + 1 : 0;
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

  test("a click just before a cut, or just after one in a copied render, isn't as loud again", async () => {
    const filled = { end: 0, start: 0 };
    for (const fps of [25, 60]) {
      for (const plain of [false, true]) {
        const clips = Array.from({ length: plain ? 5 : 12 }, (_, i): Clip => {
          // A copied one starts nearly half a frame in, which its place has to fill.
          const from = ms(plain ? i * 7 + 0.4 + 0.45 / fps : i * 3 + 0.311 + i * 0.013);
          const to = ms(from + (plain ? 3 : 0.7) + i * 0.007);
          return { from, to, ...(!plain && { effects: [{ name: "vignette" }] }) };
        });
        // 6 ms each, from 3 to 14 ms off the cut.
        const off = (i: number) => 0.003 + (i % 12) / 1000;
        const clicks = clips.flatMap(({ from, to }, i) => [
          `between(t,${from + off(i)},${from + off(i) + 0.006})`,
          `between(t,${to - off(i) - 0.006},${to - off(i)})`,
        ]);
        const sound = `0.15*sin(2*PI*200*t)+0.15*(${clicks.join("+")})*sin(2*PI*5000*t)`;
        const file = source("click", sound, fps);
        const out = join(dir, "clicks.mp4");
        rmSync(out, { force: true });
        await render(file, structuredClone(clips), { fps, out, draft: !plain });
        const { level, length } = reader(out, "highpass=f=3000,highpass=f=3000,highpass=f=3000");
        const loudest = (from: number, to: number) => {
          let most = -150;
          for (let t = from; t + 0.002 <= to; t += 0.0005)
            most = Math.max(most, level(t, t + 0.002));
          return most;
        };
        place(structuredClone(clips) as Shaped[], fps).forEach(({ heard }, i) => {
          const { from, to } = clips[i] as Clip;
          // The limiter holds all of the sound back by 5 ms.
          const [first, last] = [heard.from / fps + 0.005, heard.to / fps + 0.005];
          const start = first + (plain ? Math.max(0, from - Math.round(from * fps) / fps) : 0);
          const end = start + to - from;
          for (const [a, b, own] of [
            [end + 0.002, Math.min(last, length - 0.005), loudest(end - 0.03, end)],
            [first, start - 0.002, loudest(start, start + 0.03)],
          ] as const) {
            if (b - a < 0.003) continue;
            filled[a === first ? "start" : "end"]++;
            const by = loudest(a, b) - own;
            expect([fps, plain, i, by, by < -6]).toEqual([fps, plain, i, by, true]);
          }
        });
      }
    }
    expect([filled.end > 5, filled.start]).toEqual([true, 10]);
  }, 120_000);

  test("a clip at a speed whose file's sound stops early is silent from there", async () => {
    for (const speed of [0.5, 0.7, 2]) {
      const file = join(dir, "early.mkv");
      ffmpeg(
        ...["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4"],
        ...["-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*300*t)':d=3.94:s=48000"],
        ...["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-c:a", "pcm_s16le", file],
      );
      const out = join(dir, "early.mp4");
      rmSync(out, { force: true });
      const clip = { from: 2.5, to: 4, speed, effects: [{ name: "vignette" }] };
      await render(file, [clip], { fps: 30, out, draft: true });
      const { level } = reader(out);
      const stops = 1.44 / speed;
      // atempo and the draft's AAC smear up to 10 ms of it.
      const [on, off] = [level(stops - 0.03, stops - 0.01), level(stops + 0.01, 1.5 / speed)];
      expect([speed, on, off, off < on - 25]).toEqual([speed, on, off, true]);
    }
  }, 60_000);
});
