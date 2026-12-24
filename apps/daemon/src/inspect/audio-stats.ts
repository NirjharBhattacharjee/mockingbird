import { existsSync } from "node:fs";
import { join } from "node:path";
import { bandShare, beat, levelOf, noiseFloor, sections } from "@mockingbird/audio";
import { callSignal } from "@mockingbird/motion/children";
import { detectSpeech, SileroVad } from "@mockingbird/vad";
import { mockingbirdHome, requireFile } from "../runtime.ts";
import { measureAudio } from "./measure-audio.ts";
import { sounded } from "./probe.ts";

/** Seconds as m:ss.s, or with `places` decimals, for times an agent cuts on. */
const time = (s: number, places = 1) =>
  `${Math.floor(s / 60)}:${(s % 60).toFixed(places).padStart(3 + places, "0")}`;

/** The stretch the tempo is read from: `beat` holds the engine a second or two for five minutes (#938). */
const BEAT = 300;

/**
 * Where, of `length` seconds, to read the tempo: the BEAT seconds with the
 * least speech, a minute apart, since a recording's first ten minutes can be
 * all talk. The first of those that tie.
 */
export function beatStart(length: number, speech: [number, number][]): number {
  const last = Math.max(0, length - BEAT);
  const spoken = (at: number) =>
    speech.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, at + BEAT) - Math.max(a, at)), 0);
  let best = 0;
  for (let at = 60; at - 60 < last; at += 60) {
    if (spoken(Math.min(at, last)) < spoken(best)) best = Math.min(at, last);
  }
  return best;
}

const db = (v: number, unit = "dBFS") =>
  Number.isFinite(v) ? `${v.toFixed(1)} ${unit}` : "silent";

/**
 * What a file's sound measures, for an agent that can't listen: loudness,
 * peaks, noise floor; with speech, how far under the voice the rest sits
 * and how much of the speech band it fills; and the beat and the sections,
 * to cut on. From `from` to `to` seconds, or all of it.
 */
export async function audioStats(
  path: string,
  { from, to }: { from?: number; to?: number } = {},
  home = mockingbirdHome(),
): Promise<string> {
  requireFile(path, "File");
  const start = from ?? 0;
  const { levels, audio } = await sounded(path, () => measureAudio(path, from, to));
  if (!audio.samples.length) throw new Error(`${path} has no sound there.`);
  const seconds = audio.samples.length / audio.sampleRate;
  const lines = [
    `${path}, ${time(start)} to ${time(start + seconds)}`,
    `loudness: ${db(levels.integrated, "LUFS")} integrated, range ${db(levels.range, "LU")}, true peak ${db(levels.truePeak, "dBTP")}${levels.truePeak > -1 ? " (over -1: a platform's encoder may clip it)" : ""}`,
    `sample peak: ${db(levels.samplePeak)}${levels.samplePeak >= -0.01 ? ", at full scale: probably clipped" : ""}`,
    `noise floor: ${Number.isFinite(noiseFloor(audio)) ? `${db(noiseFloor(audio))} (the quietest tenth; under -60 is clean)` : "digital silence in the quietest tenth"}`,
  ];

  // Speech and the gaps between it, if the VAD model is there.
  let spoken = 0;
  let speech: [number, number][] = [];
  const model = join(home, "models", "silero_vad.onnx");
  if (existsSync(model)) {
    const vad = await SileroVad.load(model);
    try {
      // Padded segments can overlap; merged, no sample counts twice.
      speech = [];
      for (const { startSample: a, endSample: b } of await detectSpeech(vad, audio, {
        signal: callSignal(),
      })) {
        const last = speech.at(-1);
        if (last && a <= last[1]) last[1] = Math.max(last[1], b);
        else speech.push([a, Math.min(b, audio.samples.length)]);
      }
    } finally {
      await vad.close();
    }
    const gap = Math.round(0.4 * audio.sampleRate);
    const gaps: [number, number][] = [];
    let after = 0;
    const end: [number, number] = [audio.samples.length, audio.samples.length];
    for (const [a, b] of [...speech, end]) {
      if (a - after >= gap) gaps.push([after, a]);
      after = Math.max(after, b);
    }
    spoken = speech.reduce((n, [a, b]) => n + b - a, 0) / audio.samples.length;
    if (!speech.length) {
      lines.push("speech: none");
    } else {
      const voice = levelOf(audio, speech);
      const between = levelOf(audio, gaps);
      lines.push(`speech: ${Math.round(spoken * 100)}% of it, at ${db(voice)}`);
      if (gaps.length) {
        const under = voice - between;
        lines.push(
          `between phrases: ${db(between)}, ${Number.isFinite(under) ? `${under.toFixed(1)} dB` : "far"} under the voice (music under speech: aim for 18 to 24; ducking lowers it further under words)`,
        );
        lines.push(
          `1 to 4 kHz between phrases: ${Math.round(bandShare(audio, { spans: gaps }) * 100)}% of the energy (the band speech needs; music that fills it covers words)`,
        );
      }
    }
  } else {
    lines.push("speech: not measured, the VAD model is missing (`mockingbird models pull`)");
  }

  const rate = audio.sampleRate;
  const at = beatStart(
    seconds,
    speech.map(([a, b]) => [a / rate, b / rate]),
  );
  const found = beat({
    sampleRate: rate,
    samples: audio.samples.subarray(at * rate, (at + BEAT) * rate),
  });
  const read =
    seconds > BEAT ? `; read from ${time(start + at)} to ${time(start + at + BEAT)} only` : "";
  lines.push(
    found.strength >= 0.3
      ? `beat: ${found.bpm.toFixed(1)} BPM, one every ${(60 / found.bpm).toFixed(3)} s from ${time(start + at + found.first, 2)} (steadiness ${found.strength.toFixed(2)}${read})`
      : `beat: no steady beat (steadiness ${found.strength.toFixed(2)}${read})`,
  );
  // Mostly speech, the level moves with the speaker, not with any music under it.
  const changes = spoken < 0.5 ? sections(audio) : undefined;
  lines.push(
    `sections: ${!changes ? "not measured, it's mostly speech (measure the music file itself)" : changes.length ? changes.map((t) => time(start + t)).join(", ") : "none, the energy doesn't change for long"}`,
  );
  return lines.join("\n");
}
