import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { loadAudio } from "@mockingbird/audio";
import { edit } from "@mockingbird/timeline";
import { measureAudio } from "../src/inspect/measure-audio.ts";
import { findPauses, measure } from "../src/inspect/pauses.ts";
import { inspectTools } from "../src/inspect/tools.ts";
import { trackNote } from "../src/inspect/tracks.ts";
import { render } from "../src/render/cut.ts";
import { loudness } from "../src/render/loudness.ts";
import { renderTools } from "../src/render/tools.ts";
import { transcriptTools } from "../src/transcript/tools.ts";
import { BEEPS, beeps, FLASHES, ffmpeg, LENGTH, near, onsets, seconds, X264 } from "./beeps.ts";

/** Files with several sound tracks (#880): every tool hears the one the render plays, the first. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "files with several sound tracks (integration)",
  () => {
    let dir = "";
    const saved = process.env.MOCKINGBIRD_HOME;
    const savedModel = process.env.MOCKINGBIRD_ASR_MODEL;
    const at = (name: string) => join(dir, name);
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "mb-tracks-"));
      // The real models in a home of its own, for `transcribe`.
      const real = saved ?? join(homedir(), ".mockingbird");
      mkdirSync(at("home"));
      for (const d of ["models", "bin"]) symlinkSync(join(real, d), join(at("home"), d));
      process.env.MOCKINGBIRD_HOME = at("home");
      process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
      else process.env.MOCKINGBIRD_HOME = saved;
      if (savedModel === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
      else process.env.MOCKINGBIRD_ASR_MODEL = savedModel;
      rmSync(dir, { recursive: true, force: true });
    });

    /** A first track that beeps on the second and a louder one, of more channels, on the half. */
    const twoTracks = (name: string, first = BEEPS) => {
      const loud = "0.8*sin(2*PI*700*t)*lt(mod(t+0.5,1),0.06)";
      const other = `aevalsrc='${loud}|${loud}|0|0':s=48000:c=quad:d=${LENGTH}`;
      ffmpeg(
        ...["-f", "lavfi", "-i", first, "-f", "lavfi", "-i", other, "-f", "lavfi", "-i", FLASHES],
        ...["-map", "2:v", "-map", "0:a", "-map", "1:a", ...X264, "-c:a", "aac"],
        ...["-disposition:a:0", "default", "-disposition:a:1", "default", at(name)],
      );
      return at(name);
    };
    /** Every reader hears `want`, the first track's beeps, and so does the render. */
    const hearsFirst = async (file: string, want: number[]) => {
      near("transcribe", onsets((await loadAudio(file, { to: 6 })).samples, 16000), want, 0.02);
      near(
        "audio_stats",
        onsets((await measureAudio(file, 0, 6)).audio.samples, 16000),
        want,
        0.02,
      );
      const pauses = (await findPauses(file, { to: 6 })).map((p) => p.end).filter((t) => t < 5.9);
      near("pauses", pauses, want.slice(1), 0.02);
      const out = at("tracks.mp4");
      rmSync(out, { force: true });
      await render(file, [{ from: 0, to: 6 }], { draft: true, out });
      near("render", beeps(out), want, 0.02);
      const { levels } = await measureAudio(file);
      const said = await loudness(file);
      if (Number.isFinite(said) && said > -70) expect(said).toBeCloseTo(levels.integrated, 1);
      expect(await measure(file)).toContain(`loudness ${levels.integrated.toFixed(1)} LUFS`);
    };

    test("two tracks both flagged default: the first is read and played", async () => {
      await hearsFirst(twoTracks("two.mov"), seconds(0, 6));
    }, 30_000);

    test("a second track ffmpeg can't decode, as in iPhone spatial audio", async () => {
      const bytes = readFileSync(twoTracks("spatial.mov"));
      // The last track's sample entry, retagged as Apple's, without the box that says it's AAC.
      const tag = bytes.lastIndexOf("stsd");
      const audio = bytes.indexOf("mp4a", tag);
      expect(audio).toBeGreaterThan(tag);
      bytes.write("apac", audio, "latin1");
      bytes.write("free", bytes.indexOf("esds", audio), "latin1");
      writeFileSync(at("spatial.mov"), bytes);
      await hearsFirst(at("spatial.mov"), seconds(0, 6));
    }, 30_000);

    test("a silent first track is the one heard, by the tools as by the render", async () => {
      await hearsFirst(twoTracks("silent.mov", `anullsrc=r=48000:cl=stereo:d=${LENGTH}`), []);
    }, 30_000);

    test("the tools say there are two, and that the one used is silent (#1100)", async () => {
      const file = twoTracks("said.mov", `anullsrc=r=48000:cl=stereo:d=${LENGTH}`);
      const note = "has 2 sound tracks. Only the first is used, and it's silent.";
      const said = (answer: string) => expect(answer.split(note).length).toBe(2); // exactly once
      for (const tool of inspectTools) {
        if (["measure", "audio_stats", "pauses"].includes(tool.name)) {
          said(await tool.run({ path: file }));
        }
        if (tool.name === "sync") said(await tool.run({ paths: [file, file], window: 10 }));
      }
      const [transcribe] = transcriptTools(
        () => {},
        () => Promise.reject(new Error("no project here")),
      );
      said(await transcribe.run({ path: file }));
      const [rendering] = renderTools(() => {});
      said(await rendering.run({ path: file, clips: [{ from: 0, to: 3 }], draft: true }));
      const project = at("project.json");
      edit(project, [{ op: "add", type: "clip", path: "said.mov", from: 0, to: 3 }]);
      said(await rendering.run({ project, draft: true }));
      expect(await trackNote(twoTracks("heard.mov"))).toContain("Only the first is used. To");
      ffmpeg("-i", file, "-map", "0:v", "-map", "0:a:1", "-c", "copy", at("one.mov"));
      expect(await trackNote(at("one.mov"))).toBe("");
    }, 30_000);
  },
);
