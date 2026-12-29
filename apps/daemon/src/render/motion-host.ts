import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { renameOver } from "@mockingbird/timeline";
import { clearBeside } from "@mockingbird/video";
import { type Host, makeMotion } from "../motion/run.ts";
import { level, speechGain } from "./loudness.ts";
import { mixGraph, onTime, soundFiles } from "./mix.ts";
import { claim, outputFor } from "./output.ts";
import { ffmpeg, spawn } from "./run.ts";

/** Render's side of a motion draw, which motion/ can't import (render comes after motion). */
export const motionHost: Host = {
  outputFor,
  claim,
  ffmpeg,
  async mix(target, { audio, sounds: given, seconds }) {
    const sounds = await onTime(given);
    // A folder of its own beside the target: the same disk, so the move is a rename,
    // and a name no one else's file can have.
    await clearBeside(dirname(target));
    const work = mkdtempSync(join(dirname(target), ".mockingbird-mix-"));
    try {
      const mixing = join(work, "mix.mkv");
      const levelled = join(work, "levelled.mp4");
      const gain = audio ? await speechGain(["-i", target], ["[0:a]"]) : 0;
      const graph = [
        // Silence to the end: a ducked sound stops where the speech it's keyed to does (#886).
        ...(audio ? [`[0:a]apad=whole_dur=${seconds}[speech]`] : []),
        ...mixGraph(sounds, { speech: audio, length: seconds, first: 1, gain }),
      ].join(";");
      const mix = spawn(
        [
          ...["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-i", target],
          ...soundFiles(sounds),
          ...["-filter_complex", graph, "-map", "0:v", "-map", "[a]", "-c:v", "copy"],
          // Floating point, as in render: the mix can go past full scale.
          ...["-c:a", "pcm_f32le", mixing],
        ],
        { stderr: "pipe" },
      );
      if ((await mix.exited) !== 0) {
        throw new Error(
          `ffmpeg couldn't mix the sound into ${target}: ${(await new Response(mix.stderr).text()).trim()}`,
        );
      }
      await level(mixing, levelled);
      renameOver(levelled, target);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
};
/** Draws an HTML page in Chrome (motion/), with render's output naming and mixing. */
export const motion = makeMotion(motionHost);
