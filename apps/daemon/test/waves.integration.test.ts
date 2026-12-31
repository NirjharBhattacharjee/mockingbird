import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startsOf, tracksOf } from "../../../packages/audio/src/track.ts";
import { waveFile } from "../src/workspace/waves.ts";
import { BEEPS, FLASHES, ffmpeg, near, onsets, without, X264 } from "./beeps.ts";
import { cleanup, setup } from "./workspace-setup.ts";

/** Sound waves of real files, on the clock the render cuts them by. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("sound waves (integration)", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const kept = () => readdirSync(at("home/cache/waves"));
  const wave = async (name: string) => {
    const file = await waveFile(at("home"), at(name));
    return file ? readFileSync(file) : undefined;
  };
  /** The seconds a beep starts at, to the nearest tenth. */
  const beeps = (w?: Uint8Array) => onsets(w ?? [], 100).map((t) => Math.round(t * 10) / 10);
  const most = (w?: Uint8Array) => Math.max(...(w ?? new Uint8Array()));
  const tone = (loud: number, from: number, seconds: number) => [
    ...["-f", "lavfi", "-i"],
    `aevalsrc='${loud}*sin(2*PI*440*t)*gte(t,${from})':s=48000:d=${seconds}`,
  ];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-wave-"));
    ffmpeg(...tone(0.5, 1, 2), at("tone.wav"));
    ffmpeg(...tone(0, 0, 1), at("silent.wav"));
    const signal = ["-t", "8", "-f", "lavfi", "-i", BEEPS, "-t", "8", "-f", "lavfi", "-i", FLASHES];
    const make = (filter: string, name: string, ...codec: string[]) =>
      ffmpeg(
        ...[...signal, "-af", filter, "-map", "1:v", "-map", "0:a", ...X264, ...codec, at(name)],
      );
    for (const type of ["ts", "mkv", "mp4"]) {
      make("atrim=start=1.9:end=7", `late.${type}`);
      make(without("between(T,3.3,5.7)"), `gap.${type}`);
    }
    ffmpeg("-i", at("late.mkv"), "-an", "-c", "copy", at("mute.mp4"));
    // A recording that stopped and went on in the same file, its clock begun again.
    make("anull", "whole.ts");
    ffmpeg("-i", at("whole.ts"), "-t", "4", "-c", "copy", at("one.ts"));
    writeFileSync(at("twice.ts"), Buffer.concat([1, 2].map(() => readFileSync(at("one.ts")))));
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  afterEach(cleanup);

  test("a tone after silence is in the right hundredths, as loud as it is", async () => {
    const w = (await wave("tone.wav")) as Buffer;
    expect(w.length).toBe(200);
    expect(most(w.subarray(0, 98))).toBe(0);
    for (const v of w.subarray(102, 198)) expect(Math.abs(v - 180)).toBeLessThanOrEqual(3); // 255 * √0.5
  });

  test.each(["ts", "mkv", "mp4"])(
    "late sound and a gap are at their own times: .%s",
    async (type) => {
      expect(beeps(await wave(`late.${type}`))).toEqual([2, 3, 4, 5, 6]);
      expect(beeps(await wave(`gap.${type}`))).toEqual([0, 1, 2, 3, 6, 7]);
    },
  );

  test("a recording whose clock starts again is on its copy's, as its cuts are", async () => {
    // Two of 4 s and a bit: the second's beeps go on from the first's end, where its own clock says 0.
    const got = onsets((await wave("twice.ts")) ?? [], 100);
    const second = got[4] ?? 0; // how long the first is depends on where ffmpeg could cut it
    expect(Math.abs(second - 4)).toBeLessThan(0.2);
    near("beeps", got, [0, 1, 2, 3, second, second + 1, second + 2, second + 3], 0.03);
  }, 20_000);

  test.each(["wav", "mp3", "m4a", "flac", "ogg", "mka", "ts"])("a .%s is heard", async (type) => {
    const codec = type === "ogg" ? ["-c:a", "flac"] : [];
    ffmpeg("-t", "3", "-f", "lavfi", "-i", BEEPS, ...codec, at(`three.${type}`));
    const w = await wave(`three.${type}`);
    near(type, onsets(w ?? [], 100), [0, 1, 2], 0.06);
    // An encoder's padding is a few hundredths at most.
    expect(Math.abs((w?.length ?? 0) - 300)).toBeLessThanOrEqual(10);
  });

  test("the first track is heard, whichever one the file prefers", async () => {
    ffmpeg(
      ...[...tone(0.25, 0, 1), ...tone(0.9, 0, 1), "-map", "0", "-map", "1", "-c:a", "flac"],
      ...["-disposition:0", "0", "-disposition:1", "default", at("two.mkv")],
    );
    expect(most(await wave("two.mkv"))).toBeCloseTo(127, -1); // √0.25
  });

  test("a voice on one side, or on two that would cancel out, is as loud as it's heard", async () => {
    const sine = "0.5*sin(2*PI*440*t)";
    for (const [name, right] of [
      ["same", sine],
      ["one", "0"],
      ["against", `-${sine}`],
    ]) {
      ffmpeg("-f", "lavfi", "-i", `aevalsrc='${sine}|${right}':s=48000:d=1`, at(`${name}.wav`));
      const w = (await wave(`${name}.wav`)) ?? [];
      expect([name, w.length]).toEqual([name, 100]);
      for (const v of w.slice(2, 98)) expect(Math.abs(v - 180)).toBeLessThanOrEqual(3);
    }
  });

  test("a sound in a back or a side corner is as loud as it is, alone or against the other", async () => {
    const sine = "0.5*sin(2*PI*440*t)";
    for (const [name, right, layout] of [
      ["corner.wav", "0", "quad"],
      ["corners.wav", `-${sine}`, "quad"],
      ["corners.ts", `-${sine}`, "quad"],
      ["wide.wav", `-${sine}`, "7.1(wide-side)"],
    ] as const) {
      const [before, after] = layout === "quad" ? ["0|0|", ""] : ["0|0|0|0|", "|0|0"];
      const sound = `aevalsrc='${before}${sine}|${right}${after}':s=48000:d=1:c=${layout}`;
      ffmpeg("-f", "lavfi", "-i", sound, ...(name.endsWith("ts") ? ["-c:a", "ac3"] : []), at(name));
      const w = (await wave(name)) ?? [];
      expect([name, Math.abs(w.length - 100) <= 5]).toEqual([name, true]);
      for (const v of w.slice(10, 90)) expect(Math.abs(v - 180)).toBeLessThanOrEqual(3);
    }
  });

  test("a file whose kind one reader leaves out is still read for the next", async () => {
    ffmpeg("-i", at("whole.ts"), "-c", "copy", at("kinds.mp4"));
    const wav = ["-format_whitelist", "wav"];
    expect((await startsOf(at("kinds.mp4"), wav)).tracks ?? 0).toBe(0);
    expect(await tracksOf(at("kinds.mp4"))).toBe(1);
    expect((await startsOf(at("kinds.mp4"), wav)).tracks ?? 0).toBe(0);
  });

  test("silence is a wave of nothing, and no sound is no wave", async () => {
    const silent = (await wave("silent.wav")) as Buffer;
    expect([silent.length, most(silent)]).toEqual([100, 0]);
    expect((await wave("mute.mp4"))?.length).toBe(0);
  });

  test("a damaged file, one that isn't media and one that's gone have none, and nothing is kept", async () => {
    ffmpeg(...tone(0.5, 0, 2), at("good.m4a"));
    const before = kept();
    writeFileSync(at("cut.m4a"), readFileSync(at("good.m4a")).subarray(0, 4000));
    writeFileSync(at("text.mp3"), "not a sound");
    for (const name of ["cut.m4a", "text.mp3"]) {
      expect(`${name} ${await wave(name)}`).toBe(`${name} undefined`);
    }
    expect(() => waveFile(at("home"), at("none.mp4"))).toThrow("ENOENT");
    expect(kept()).toEqual(before);
  });

  test("a playlist named as a video or a sound opens nothing it names", async () => {
    let asked = 0;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        asked++;
        return new Response(Bun.file(at("one.ts")));
      },
    });
    try {
      for (const piece of [at("one.ts"), `http://127.0.0.1:${server.port}/one.ts`]) {
        const hls = `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${piece}\n#EXT-X-ENDLIST\n`;
        const concat = `ffconcat version 1.0\nfile '${piece}'\n`;
        for (const [n, text] of [hls, concat].entries()) {
          // ffmpeg follows an .m3u8 anywhere when nothing holds it back, and refuses some of the rest by itself.
          for (const type of ["m3u8", "mp4", "wav"]) {
            writeFileSync(at(`list${n}.${type}`), text);
            expect(`${type} ${await wave(`list${n}.${type}`)}`).toBe(`${type} undefined`);
          }
        }
      }
      expect(asked).toBe(0);
    } finally {
      server.stop(true);
    }
  }, 20_000);

  test("two asks share one run, and a changed file is read again", async () => {
    ffmpeg(...tone(0.5, 0, 1), at("new.wav"));
    const asks = [0, 1].map(() => waveFile(at("home"), at("new.wav")));
    expect(asks[0]).toBe(asks[1]);
    const first = await asks[0];
    const count = kept().length;
    expect(await waveFile(at("home"), at("new.wav"))).toBe(first);
    expect(kept().length).toBe(count);

    ffmpeg(...tone(0.25, 0, 1), at("new.wav"));
    utimesSync(at("new.wav"), new Date(), new Date(Date.now() + 5000));
    expect(most(await wave("new.wav"))).toBeLessThan(135);
    expect(kept().filter((f) => f.includes(".part"))).toEqual([]);

    // Still being copied in: what was heard of it isn't kept.
    const before = kept();
    ffmpeg(...tone(0.5, 0, 1), at("coming.wav"));
    const reading = waveFile(at("home"), at("coming.wav"));
    utimesSync(at("coming.wav"), new Date(), new Date(Date.now() + 5000));
    expect(await reading).toBeUndefined();
    expect(kept()).toEqual(before);
  });

  test("the page gets it, at another address once the file is replaced", async () => {
    const {
      r,
      base,
      dir: folder,
      thread,
      video,
    } = await setup({
      footage: (f) => writeFileSync(f, readFileSync(at("late.mp4"))),
      first: [{ op: "add", type: "clip", path: "../../footage/a.mp4", from: 2, to: 4 }],
    });
    const address = async () => (await video()).timelines[0]?.clips[0]?.wave ?? "";
    const get = (url: string) =>
      fetch(base + url, { headers: { authorization: `Bearer ${r.token}` } });
    const first = await address();
    expect(await address()).toBe(first);
    const res = await get(first);
    expect([res.status, res.headers.get("content-type")]).toEqual([
      200,
      "application/octet-stream",
    ]);
    expect(beeps(new Uint8Array(await res.arrayBuffer()))).toEqual([2, 3, 4, 5, 6]);

    // A video with no sound in its place: a wave with nothing in it. What reads is the file as it
    // is, whatever the address says.
    writeFileSync(join(folder, "footage", "a.mp4"), readFileSync(at("mute.mp4")));
    const next = await address();
    expect(next).not.toBe(first);
    for (const url of [next, first]) {
      const mute = await get(url);
      expect([mute.status, (await mute.arrayBuffer()).byteLength]).toEqual([200, 0]);
    }
    writeFileSync(join(folder, "notes.txt"), "not media");
    expect((await get(`/api/threads/${thread}/wave?file=notes.txt`)).status).toBe(404);
  }, 20_000);

  test.skipIf(process.platform === "win32")(
    "its ffmpeg ends with an engine that's killed",
    async () => {
      // The engine stands still once ffmpeg has started, so that it's in the middle for sure.
      const script = `
        const { spawn } = Bun;
        Bun.spawn = (cmd, o) => {
          const p = spawn(cmd, o);
          if (cmd[0] === "ffmpeg") { console.log(p.pid); Bun.sleepSync(30_000); }
          return p;
        };
        const { waveFile } = await import(${JSON.stringify(join(import.meta.dir, "../src/workspace/waves.ts"))});
        await waveFile(${JSON.stringify(at("killed"))}, ${JSON.stringify(at("late.mp4"))});`;
      const engine = Bun.spawn([process.execPath, "-e", script], { stderr: "inherit" });
      const { value } = await engine.stdout.getReader().read();
      const pid = Number(new TextDecoder().decode(value));
      expect(pid).toBeGreaterThan(0);
      const runs = () => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      await Bun.sleep(300);
      expect(runs()).toBe(true); // waiting for someone to read it
      engine.kill("SIGKILL");
      await engine.exited;
      for (let i = 0; i < 100 && runs(); i++) await Bun.sleep(50);
      expect(runs()).toBe(false);
    },
    20_000,
  );
});
