import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPauses } from "../apps/daemon/src/inspect/pauses.ts";
import { probe } from "../apps/daemon/src/inspect/probe.ts";
import { type Check, offPause } from "./checks.ts";
import { evaluate, report } from "./output.ts";

/**
 * Faults planted with ffmpeg in a clean synthetic short: each must fail its
 * own check and nothing else. The clean short must pass everything.
 */
const fixtures = join(import.meta.dir, "../bench/fixtures");
const dir = mkdtempSync(join(tmpdir(), "eval-output-"));
const at = (f: string) => join(dir, f);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function ffmpeg(...args: string[]): string {
  const r = Bun.spawnSync(["ffmpeg", "-hide_banner", "-nostdin", "-y", ...args], {
    stderr: "pipe",
  });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString().split("\n").slice(-4).join("\n"));
  return r.stderr.toString();
}

const ENCODE = [
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  "-b:a",
  "192k",
];

/** `clips` of source.mp4 joined, the sound brought to -14 LUFS in two loudnorm passes. */
function render(clips: { from: number; to: number }[], out: string) {
  const parts = clips
    .map(
      (c, i) =>
        `[0:v]trim=${c.from}:${c.to},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=${c.from}:${c.to},asetpts=PTS-STARTPTS[a${i}]`,
    )
    .join(";");
  const joined = `${clips.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${clips.length}:v=1:a=1[v][a]`;
  ffmpeg(
    "-i",
    at("source.mp4"),
    "-filter_complex",
    `${parts};${joined}`,
    "-map",
    "[v]",
    "-map",
    "[a]",
    ...ENCODE,
    at("raw.mp4"),
  );
  const log = ffmpeg(
    "-i",
    at("raw.mp4"),
    "-af",
    "loudnorm=I=-14:TP=-1.2:print_format=json",
    "-f",
    "null",
    "-",
  );
  const m = JSON.parse(log.slice(log.lastIndexOf("{"), log.lastIndexOf("}") + 1));
  const second = `loudnorm=I=-14:TP=-1.2:linear=true:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`;
  ffmpeg(
    "-i",
    at("raw.mp4"),
    "-c:v",
    "copy",
    "-af",
    `${second},aresample=48000`,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    out,
  );
}

const project = (file: string, clips: { from: number; to: number }[]) =>
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      clips: clips.map((c, i) => ({ id: `c${i + 1}`, path: "source.mp4", ...c })),
      texts: [],
      inserts: [],
      audio: [],
    }),
  );

const failing = (checks: Check[]) => checks.filter((c) => c.verdict === "fail").map((c) => c.name);
const said = at("said.txt");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "eval:output on planted faults (integration)",
  () => {
    const cases: { name: string; video: string; project?: string; own?: string }[] = [];

    beforeAll(async () => {
      // Five readings of hello.wav, 1.5 s apart, over a moving test picture: a ~30 s short.
      const hello = join(fixtures, "hello.wav");
      ffmpeg(
        ...[
          "-i",
          hello,
          "-filter_complex",
          "[0]apad=pad_dur=1.5,asplit=5[a][b][c][d][e];[a][b][c][d][e]concat=n=5:v=0:a=1",
        ],
        at("voice.wav"),
      );
      const { seconds } = await probe(at("voice.wav"));
      ffmpeg(
        ...["-f", "lavfi", "-i", `testsrc2=s=1080x1920:r=30:d=${seconds}`, "-i", at("voice.wav")],
        ...["-shortest", ...ENCODE, at("source.mp4")],
      );
      writeFileSync(
        said,
        Array(5)
          .fill(readFileSync(join(fixtures, "hello.txt"), "utf8").trim())
          .join(" "),
      );

      // Clean: cut in the middle of the second long pause. Mid-word: the second clip starts 0.3 s or more from any pause.
      const pauses = await findPauses(at("source.mp4"), { shortest: 0.1 });
      const gap = pauses.filter((p) => p.length >= 1)[1];
      if (!gap) throw new Error(`no long pause in the source: ${JSON.stringify(pauses)}`);
      const cut = (gap.start + gap.end) / 2;
      let inWord = gap.end + 0.3;
      while (offPause(inWord, pauses) < 0.3) inWord += 0.05;
      const good = [
        { from: 0, to: cut },
        { from: cut, to: seconds },
      ];
      const bad = [
        { from: 0, to: cut },
        { from: Math.round(inWord * 100) / 100, to: seconds },
      ];
      project(at("good.json"), good);
      project(at("bad.json"), bad);
      render(good, at("clean.mp4"));
      render(bad, at("midword.mp4"));
      // One second drawn black, with noise under the black threshold so it doesn't also freeze.
      ffmpeg(
        ...[
          "-i",
          at("clean.mp4"),
          "-vf",
          "drawbox=t=fill:c=black:enable='between(t,5,6)',noise=alls=8:allf=t:enable='between(t,5,6)'",
        ],
        ...[
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "copy",
          at("black.mp4"),
        ],
      );
      // Five seconds of the sound 6 dB too loud.
      ffmpeg(
        ...["-i", at("clean.mp4"), "-af", "volume=6dB:enable='between(t,5,10)'"],
        ...["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", at("loud.mp4")],
      );
      cases.push(
        { name: "clean", video: at("clean.mp4"), project: at("good.json") },
        { name: "black second", video: at("black.mp4"), own: "black frames" },
        { name: "+6 dB clip", video: at("loud.mp4"), own: "loudness" },
        {
          name: "cut mid-word",
          video: at("midword.mp4"),
          project: at("bad.json"),
          own: "cuts in pauses",
        },
      );
    }, 120_000);

    test("each fault fails its own check and nothing else", async () => {
      const model = process.env.MOCKINGBIRD_ASR_MODEL;
      process.env.MOCKINGBIRD_ASR_MODEL ??= "ggml-base.en.bin";
      let found = 0;
      let missed = 0;
      let falseAlarms = 0;
      const results: Check[][] = [];
      try {
        for (const c of cases) {
          results.push(
            await evaluate(c.video, {
              project: c.project,
              kind: "short",
              said: c.name === "clean" ? said : undefined,
            }),
          );
        }
      } finally {
        if (model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
        else process.env.MOCKINGBIRD_ASR_MODEL = model;
      }
      for (const [i, c] of cases.entries()) {
        const checks = results[i] as Check[];
        const failed = failing(checks);
        console.log(`\n${c.name}\n${report(checks)}`);
        if (c.own) {
          if (failed.includes(c.own)) found++;
          else missed++;
        }
        falseAlarms += failed.filter((f) => f !== c.own).length;
        if (c.name === "clean") {
          const wer = Number(
            checks.find((k) => k.name === "words")?.measured.match(/WER ([\d.]+)%/)?.[1],
          );
          expect(wer).toBeLessThan(30);
        }
      }
      console.log(
        `\nplanted ${found + missed}: found ${found}, missed ${missed}, false alarms ${falseAlarms}`,
      );
      expect({ found, missed, falseAlarms }).toEqual({ found: 3, missed: 0, falseAlarms: 0 });
    }, 300_000);
  },
);
