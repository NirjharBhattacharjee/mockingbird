import { isAbsolute, resolve } from "node:path";
import { checkGrade } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import { LOOKS, userLuts } from "../guide.ts";
import { items, seconds, within } from "../mcp/args.ts";
import type { Tool } from "../mcp/types.ts";
import { threadOf } from "../project/thread.ts";
import { matteFile } from "../render/matte-file.ts";
import { requireFile } from "../runtime.ts";
import { audioStats } from "./audio-stats.ts";
import { frames } from "./frames.ts";
import { toSdrFor } from "./hdr.ts";
import { INPUT } from "./inspect.schema.ts";
import { findPauses, measure, pauseReport } from "./pauses.ts";
import { probe, sounded } from "./probe.ts";
import { MIN_THRESHOLD, scenes } from "./scenes.ts";
import { extras, scopeFilters, scopes } from "./scopes.ts";
import { oneClock, seekable } from "./stream.ts";
import { sync } from "./sync.ts";
import { track } from "./track.ts";
import { streamNote, trackNote, trackNotes } from "./tracks.ts";

/** The tools that read a file's picture, sound or motion and change nothing. */
export const inspectTools: [
  frames: Tool,
  scenes: Tool,
  scopes: Tool,
  pauses: Tool,
  measure: Tool,
  audioStats: Tool,
  sync: Tool,
  track: Tool,
] = [
  {
    name: "frames",
    description:
      "Save stills from a video file, one every `every` seconds (default 60; down to one frame of the video; at most 200 a call), and return their paths with [mm:ss] times, finer between whole seconds, to see slides and screen shares next to the transcript, or where the speaker is before framing a clip. `sheet: true` returns one picture of them in a grid, the time under each, at most 40: motion in one look, such as a one-second transition with `every: 0.08`. In a workspace thread the stills are in its hidden `.stills` folder, where older calls' are cleared away. `from`/`to` (seconds) take stills from one stretch only.",
    inputSchema: INPUT.frames,
    run: async (a, call) => {
      const made = await frames(String(a.path), within(a.every, 0.001, 86400, "every", 60), {
        from: seconds(a.from),
        to: seconds(a.to),
        sheet: a.sheet === true,
        thread: threadOf(),
        show: call?.show,
      });
      return made + (await streamNote(String(a.path)));
    },
  },
  {
    name: "scenes",
    description:
      "The cuts in a video: each shot change's time ([mm:ss.cc]) and how big a change it is (0-100), plus cuts a minute and seconds a shot. To find the shots in b-roll, a screen recording or multi-camera footage without looking at every frame, or to measure a reference video's pace. `from`/`to` (seconds) look at one stretch. `threshold` (0.5-100, default 10) is how different two frames must be: lower also finds a cut that changes the framing within one shot, but a plain jump cut scores below ordinary movement, so count those from your own clips. Lists at most 100 cuts, the first ones, and says where to call again from for the rest.",
    inputSchema: INPUT.scenes,
    run: async (a) => {
      const cuts = await scenes(String(a.path), {
        from: seconds(a.from),
        to: seconds(a.to),
        threshold: within(a.threshold, MIN_THRESHOLD, 100, "threshold", 10),
      });
      return cuts + (await streamNote(String(a.path)));
    },
  },
  {
    name: "scopes",
    description:
      "Measure a video's picture, as a colourist reads the scopes, since you can't judge a grade from a few stills: mean and 5th to 95th percentile luma, the histogram's shadows, mids and highlights, crushed blacks and clipped whites, mean saturation, how far skin sits from the skin-tone line, each with its unit, and whether the footage looks like log, Rec.709 or can't be told apart (then ask the user; never guess). `targets: true` adds what a graded talking head usually shows beside each number. `from`/`to` (seconds) measure one stretch; it samples up to 60 frames. `grade` (the `grade` effect's settings) measures the picture as that grade leaves it, before you save it. `detail: true` adds each RGB channel's 1st and 99th percentile (where blacks and whites lean), each zone's mean in Oklab, and twelve hue sectors with their chroma. `reference` ({ path, from?, to? }, a video or still) compares the picture with it in words you can act on, such as 'shadows: hue 11° toward green, 0.012 less chroma', with distances in JNDs. `images: true` writes the waveform, RGB parade, vectorscope (with the skin-tone line) and histogram as PNGs and lists their paths.",
    inputSchema: INPUT.scopes,
    run: async (a) => {
      const file = requireFile(resolve(String(a.path)), "File");
      // An MPEG-TS's copy is what's measured, and as long as its picture (#900).
      const info = await probe(await seekable(file));
      if (!info.video) throw new Error(`${file} has no video, only audio.`);
      const from = seconds(a.from) ?? 0;
      const g = a.grade === undefined ? undefined : checkGrade(a.grade);
      if (g && !g.ok) throw new Error(`grade: ${g.error}`);
      // Finishing sizes its grain and glow by the picture's width, as render does.
      const width = Number(info.size.split("x")[0]) || undefined;
      const { grade, sdr } = scopeFilters(
        toSdrFor(info.transfer),
        g?.ok ? graded(g.grade, LOOKS, { luts: userLuts(), width }) : undefined,
      );
      const to = Math.min(seconds(a.to) ?? info.seconds, info.seconds);
      const every = within(a.every, 0.04, 600, "every", 1);
      const r = a.reference as Record<string, unknown> | undefined;
      const reference = r && {
        path: requireFile(resolve(String(r.path)), "Reference"),
        from: seconds(r.from),
        to: seconds(r.to),
      };
      const report = await scopes(file, info.size, { from, to, every, sdr, targets: !!a.targets });
      const [detail, images] = [!!a.detail, !!a.images];
      const asLog = g?.ok && g.grade.input !== "rec709";
      const more = await extras(file, {
        ...{ from, to, every, grade, asLog, sdr, reference, detail, images, thread: threadOf() },
      });
      return [report, ...more].join("\n\n");
    },
  },
  {
    name: "pauses",
    description:
      "The pauses in a file's sound (ffmpeg's silencedetect), and render's clips that keep the speech between them: each pause at least `minPause` seconds long is cut, `margin` seconds kept into it either side, and a stretch of 0.3 s or less is joined to the next so no word is lost. Returns a `start end length (s)` header and one line per pause (in seconds of the file), then the clips as JSON for render; at most 100 pauses a call, with the `from` to call again with for the rest. Short: minPause 0.3, margin 0.1. Long-form: 0.5 and 0.2. Whisper's word times smear across silences, so cut pauses with this, not with word gaps.",
    inputSchema: INPUT.pauses,
    run: async (a) => {
      const file = requireFile(String(a.path), "File");
      const from = seconds(a.from) ?? 0;
      const read = await oneClock(file);
      const length = (await probe(read)).seconds;
      const end = Math.min(seconds(a.to) ?? length, length);
      if (!(end > from))
        throw new Error(`Nothing to look at from ${from}s: ${file} is ${length}s.`);
      const shortest = within(a.shortest, 0.01, 10, "shortest", 0.25);
      const noise = within(a.noise, -90, 0, "noise", -35);
      const found = await sounded(file, () => findPauses(read, { from, to: end, noise, shortest }));
      const report = pauseReport(found, from, end, {
        shortest,
        min: within(a.minPause, 0.05, 30, "minPause", 0.4),
        margin: within(a.margin, 0, 5, "margin", 0.15),
      });
      return report + (await trackNote(file));
    },
  },
  {
    name: "measure",
    description:
      "A finished video's picture size (WxH), length and loudness (EBU R128 integrated LUFS and true peak), to match a reference's style or check a render. Its cuts come from `scenes`.",
    inputSchema: INPUT.measure,
    run: async (a) => {
      const file = requireFile(String(a.path), "File");
      return (await measure(await oneClock(file))) + (await trackNote(file));
    },
  },
  {
    name: "audio_stats",
    description:
      "Measure a file's sound, since you can't listen to it: integrated loudness (aim for -14 LUFS), loudness range, true and sample peak (clipping), and noise floor. With speech: how much of it is speech, and how far under the voice the sound between phrases sits (music under speech: 18 to 24 dB under) and how much of the 1 to 4 kHz speech band it fills. The beat (tempo and where beats fall, to cut on) when there's a steady one: measure the music file itself, since speech over it hides the beat; and the sections where the energy changes for a while. `from`/`to` (seconds) measure one stretch; times come back from the start of the file.",
    inputSchema: INPUT.audio_stats,
    run: async (a) => {
      const file = resolve(String(a.path));
      const said = await audioStats(file, { from: seconds(a.from), to: seconds(a.to) });
      return said + (await trackNote(file));
    },
  },
  {
    name: "sync",
    description:
      "Line up recordings of one take (two or more cameras, or a camera and a separate recorder) by their sound, for a multicam edit. Gives each file's offset against the first: a moment at t seconds in it is at t + offset in the first. To cut to another angle at T seconds of the first's clock, add a project clip from that file with from = T - offset. Reads the first `window` seconds of each (default 120); a score under about 0.3 means the sound didn't match and the offset is a guess. It finds offsets up to half the window: for recordings started more than a minute apart, give a window over twice the gap.",
    inputSchema: INPUT.sync,
    run: async (a) => {
      const paths = items(a.paths as unknown).map((p) => requireFile(resolve(String(p)), "File"));
      const done = await sync(paths, within(a.window, 10, 1200, "window", 120));
      return done
        .map((d, i) =>
          i === 0
            ? `${d.path}: the reference`
            : `${d.path}: offset ${d.offset >= 0 ? "+" : ""}${d.offset.toFixed(3)} s (score ${d.score.toFixed(2)}${d.score < 0.3 ? ", a guess" : ""})`,
        )
        .join("\n")
        .concat(await trackNotes(paths));
    },
  },
  {
    name: "track",
    description:
      "Follow a box through a video: give where the subject is at `from` (x, y, w, h, 0-1 of the picture) and get its top left over time, five points a second, `at` seconds from `from`. Give the points as a mask's `path` (with the box's w and h) to keep a blur or a grade on a moving face, plate or logo. They're in the source picture, so they line up with the clip when it isn't reframed. `worst` is the weakest match on the way: under about 0.5 the subject was probably lost there; track shorter stretches. Up to two minutes a call. Or give `matte`, a file to write, in place of `box`: the person in every frame from `from` to `to`, white on black, in an MP4 as big as the picture that a page can seek, to draw type behind them, light only the background or fill their silhouette. Put it beside the page, and make it from the video the page is drawn over. About 0.3 s a frame; it needs MODNet, and says how to get it.",
    inputSchema: INPUT.track,
    run: async (a, call) => {
      const path = requireFile(resolve(String(a.path)), "File");
      const source = await probe(await seekable(path));
      const from = within(a.from, 0, source.seconds, "from", 0);
      // Two minutes at most: every frame is held at 320 wide, about 330 MB for a 9:16 window.
      const end = Math.min(source.seconds, from + 120);
      const to = within(a.to, from, end, "to", end);
      if (a.matte !== undefined && a.matte !== null) {
        if (a.box) throw new Error("Give `box` or `matte`, not both.");
        if (typeof a.matte !== "string" || !isAbsolute(a.matte))
          throw new Error("`matte` must be the absolute path of the file to write");
        return matteFile(path, { from, to, out: resolve(a.matte) }, (f) => call?.progress(f, 1));
      }
      if (!a.box) throw new Error("Give `box`, where the subject is at `from`, or `matte`.");
      const b = a.box as Record<string, unknown>;
      const box = {
        x: within(b.x, 0, 1, "box.x", 0),
        y: within(b.y, 0, 1, "box.y", 0),
        w: within(b.w, 0.01, 1, "box.w", 0.2),
        h: within(b.h, 0.01, 1, "box.h", 0.2),
      };
      if (box.x + box.w > 1 || box.y + box.h > 1) throw new Error("box must fit in the picture");
      const [w, h] = source.size.split("x").map(Number) as [number, number];
      return JSON.stringify(await track(path, from, to, box, w / h));
    },
  },
];
