import { expect, test } from "bun:test";
import { join } from "node:path";
import { onClock } from "@mockingbird/audio";
import { num, seekClips } from "../src/render/camera.ts";
import { fitted, soundOf } from "../src/render/clip-sound.ts";
import { renderGraph } from "../src/render/graph.ts";
import { opening } from "../src/render/insert.ts";
import { soundGraph } from "../src/render/sound-graph.ts";

/** A crop to the whole of a 16:9 picture: what framing a clip to 16:9 does without a zoom. */
const FULL =
  "crop=w='floor(min(iw,ih*16/9)/1/2)*2':h='floor(min(ih,iw*9/16)/1/2)*2':x='clip(0.5*iw-ow/2,0,iw-ow)':y='clip(0.5*ih-oh/2,0,ih-oh)'";

/** A clip's own frames, none that starts at its end, `seconds` into it. */
const own = (seconds: number) => `select='eq(n,0)+lt(t,${num(seconds - 1e-3)})',`;
/** The same for a clip whose input opens 0.1 s before it, for its sound (#1215). */
const led = (seconds: number) => `trim=start=0.1,${own(seconds + 0.1)}`;
const heard = (seconds: number) => `atrim=start=0.1:duration=${seconds}`;
/** Exactly `frames` of them at 30 a second, the last held if there are too few (#837). */
const at30 = (frames: number) =>
  `fps=30,tpad=stop_mode=clone:stop=${frames},trim=end_frame=${frames}`;
/** Its sound exactly as long. */
const fit = (seconds: number) =>
  `apad=whole_dur=${seconds},asetpts=N/SR/TB,atrim=duration=${seconds}`;

test("the render graph keeps each clip in order and joins them", () => {
  expect(
    renderGraph(
      [
        { from: 1, to: 2.5 },
        { from: 10, to: 12 },
      ],
      { audio: true, fps: 30 },
    ),
  ).toBe(
    // Each clip framed to the picture's shape (all of a 16:9 source), its size and rate.
    `[0:v]${led(1.5)}setpts=PTS-STARTPTS,scale='trunc(iw*sar/2)*2':ih,setsar=1,${FULL},scale=1920:1080,setsar=1,${at30(45)}[v0];` +
      `[0:a:0]${onClock(0)},${heard(1.5)},asetpts=PTS-STARTPTS,${fit(1.5)}[a0];` +
      `[1:v]${led(2)}setpts=PTS-STARTPTS,scale='trunc(iw*sar/2)*2':ih,setsar=1,${FULL},scale=1920:1080,setsar=1,${at30(60)}[v1];` +
      `[1:a:0]${onClock(1)},${heard(2)},asetpts=PTS-STARTPTS,${fit(2)}[a1];` +
      "[v0][a0][v1][a1]concat=n=2:v=1:a=1[joined][speech];[joined]null[v];" +
      "[speech]atrim=duration=3.5[a]",
  );
});

test("the render graph crops to 9:16, draws captions, and works without sound", () => {
  const graph = renderGraph([{ from: 0, to: 5 }], {
    audio: false,
    fps: 30,
    size: "1080x1920",
    burn: true,
  });
  expect(graph).not.toContain("[0:a");
  expect(graph).toBe(
    `[0:v]${own(5)}setpts=PTS-STARTPTS,scale='trunc(iw*sar/2)*2':ih,setsar=1,` +
      "crop=w='floor(min(iw,ih*9/16)/1/2)*2':h='floor(min(ih,iw*16/9)/1/2)*2'" +
      `:x='clip(0.5*iw-ow/2,0,iw-ow)':y='clip(0.5*ih-oh/2,0,ih-oh)',scale=1080:1920,setsar=1,${at30(150)}[v0];` +
      "[v0]concat=n=1:v=1:a=0[joined];[joined]null[laid];" +
      "[laid]subtitles=filename=captions.srt:force_style='Alignment=2,MarginV=76'[v]",
  );
});

test("each clip is framed around its focus, punched in by its zoom", () => {
  const graph = renderGraph(
    [
      { from: 0, to: 2 },
      { from: 2, to: 4, focus: { x: 0.3, y: 0.4 }, zoom: 1.2 },
    ],
    { audio: false, fps: 30, size: "1280x720" },
  );
  // Both get square pixels and the picture's shape; the zoomed clip a smaller window of it.
  expect(graph).toStartWith(
    `[0:v]${own(2)}setpts=PTS-STARTPTS,scale='trunc(iw*sar/2)*2':ih,setsar=1,${FULL},scale=1280:720,setsar=1,${at30(60)}[v0];`,
  );
  expect(graph).toContain(
    `crop=w='floor(min(iw,ih*16/9)/1.2/2)*2':h='floor(min(ih,iw*9/16)/1.2/2)*2':x='clip(0.3*iw-ow/2,0,iw-ow)':y='clip(0.4*ih-oh/2,0,ih-oh)',scale=1280:720,setsar=1,${at30(60)}[v1]`,
  );
});

test("a project's clips from different sources are framed to one size and rate, a silent one given silence", () => {
  const graph = renderGraph(
    [
      { from: 0, to: 2, path: "/wide.mp4" },
      { from: 1, to: 4, path: "/phone.mov", focus: { x: 0.3, y: 0.5 }, zoom: 1.5, silent: true },
    ],
    { audio: true, size: "1080x1920", fps: 30 },
  );
  expect(graph).toStartWith(
    `[0:v]${own(2)}setpts=PTS-STARTPTS,scale='trunc(iw*sar/2)*2':ih,setsar=1,` +
      "crop=w='floor(min(iw,ih*9/16)/1/2)*2':h='floor(min(ih,iw*16/9)/1/2)*2'" +
      `:x='clip(0.5*iw-ow/2,0,iw-ow)':y='clip(0.5*ih-oh/2,0,ih-oh)',scale=1080:1920,setsar=1,${at30(60)}[v0];` +
      `[0:a:0]${onClock(0)},asetpts=PTS-STARTPTS,${fit(2)}[a0];`,
  );
  expect(graph).toContain(
    "crop=w='floor(min(iw,ih*9/16)/1.5/2)*2':h='floor(min(ih,iw*16/9)/1.5/2)*2'" +
      `:x='clip(0.3*iw-ow/2,0,iw-ow)':y='clip(0.5*ih-oh/2,0,ih-oh)',scale=1080:1920,setsar=1,${at30(90)}[v1];` +
      "aevalsrc=0:c=stereo:s=48000:d=3[a1];",
  );
  expect(seekClips("/x.mp4", [{ from: 1, to: 2, path: "/phone.mov" }])).toEqual([
    ...["-hwaccel", "auto", "-ss", "0.9", "-t", "1.1", "-i", "/phone.mov"],
  ]);
});

test("an HDR clip is brought to SDR before anything else, HDR b-roll too (#252)", () => {
  const graph = renderGraph(
    [
      { from: 0, to: 2, path: "/iphone.mov", sdr: "lut3d=file=/hlg.cube" },
      { from: 0, to: 2, path: "/screen.mp4" },
    ],
    {
      audio: false,
      size: "1920x1080",
      fps: 30,
      inserts: [
        { start: 0.5, end: 1.5, sdr: "lut3d=file=/hlg.cube" },
        { start: 2.5, end: 3 },
      ],
    },
  );
  expect(graph).toStartWith(`[0:v]lut3d=file=/hlg.cube,${own(2)}setpts=PTS-STARTPTS,`);
  expect(graph).toContain(`[1:v]${own(2)}setpts=PTS-STARTPTS,`);
  // HDR b-roll is converted before it's trimmed and scaled; a plain insert isn't.
  expect(graph).toContain("[2:v]lut3d=file=/hlg.cube,trim=duration=1.0");
  expect(graph).toContain("[3:v]trim=duration=0.5");
});

test("a still is read and brought to size once, then repeated for as long as it shows (#1376)", () => {
  expect(opening([{ path: "/photo.jpg" }, { path: "/b-roll.mp4" }])).toEqual(
    ["/photo.jpg", "/b-roll.mp4"].flatMap((path) => ["-i", path]),
  );
  const at = { start: 1, end: 3, still: true };
  const moves = [
    { at: 0, zoom: 1 },
    { at: 2, zoom: 1.5 },
  ];
  const drawn = [at, { ...at, moves }, { ...at, blend: "screen" }, { ...at, still: false }].map(
    (insert) =>
      renderGraph([{ from: 0, to: 4 }], { audio: false, fps: 30, inserts: [insert] })
        .split(";")
        .find((step) => step.startsWith("[1:v]")),
  );
  const once = /^\[1:v\]scale=.*,crop=.*,loop=-1:1,trim=duration=2\.0\d+,/;
  expect(drawn.map((step) => once.test(step ?? ""))).toEqual([true, true, true, false]);
  expect(drawn[3]).toStartWith("[1:v]trim=duration=2.0");
});

test("renderGraph adds no colour label of its own (#252)", () => {
  const graph = renderGraph([{ from: 0, to: 2 }], { audio: false, size: "1920x1080", fps: 30 });
  expect(graph).not.toContain("setparams");
});

test("a transition joins clips with xfade and acrossfade on one timebase, the rest with concat", () => {
  const graph = renderGraph(
    [
      { from: 0, to: 2, path: "/a.mp4" },
      { from: 0, to: 2, path: "/b.mp4", transition: { type: "fadeblack", duration: 0.5 } },
      { from: 4, to: 6, path: "/a.mp4", speed: 2 },
    ],
    { audio: true, size: "1280x720", fps: 30 },
  );
  expect(graph).toContain(`,${at30(60)},settb=1/30[v0];`);
  expect(graph).toContain("[v0][v1]xfade=transition=fadeblack:duration=0.5:offset=1.500000[jv1]");
  expect(graph).toContain("[a0][a1]acrossfade=d=0.5[ja1]");
  // The third clip at 2x: half the frames, the sound sped up to match.
  expect(graph).toContain(`[2:v]${led(2)}setpts=PTS-STARTPTS,setpts=PTS/2,`);
  expect(graph).toContain(
    `[2:a:0]${onClock(2)},${heard(2)},asetpts=PTS-STARTPTS,${more("s2", 2, 1.8)},atempo=2,atrim=duration=1,${fit(1)}[a2]`,
  );
  // Picture and sound join apart: a J or L cut can make a clip's sound longer than its picture.
  expect(graph).toContain(
    "[jv1][v2]concat=n=2:v=1:a=0,settb=1/30[joined];[ja1][a2]concat=n=2:v=0:a=1[speech]",
  );
  // 2 + 2 - 0.5 + 1 = 4.5 s of sound.
  expect(graph).toEndWith("[speech]atrim=duration=4.5[a]");
});

test("a J cut opens the clip early enough for its sound, and joins picture and sound apart", () => {
  const clips = [
    { from: 10, to: 13.5, path: "/a.mp4", sound: { from: 10, to: 13 } },
    { from: 20, to: 24, path: "/b.mp4", sound: { from: 19.5, to: 24 } },
  ];
  // The second clip's input opens for the half second of sound before its picture.
  expect(seekClips("/x", clips)).toEqual([
    ...["-hwaccel", "auto", "-ss", "9.9", "-t", "3.6", "-i", "/a.mp4"],
    ...["-hwaccel", "auto", "-ss", "19.4", "-t", "4.6", "-i", "/b.mp4"],
  ]);
  const graph = renderGraph(clips, { audio: true, size: "640x360", fps: 30 });
  expect(graph).toContain(`[1:v]trim=start=0.6,${own(4.6)}setpts=PTS-STARTPTS,`);
  expect(graph).toContain(
    `[1:a:0]${onClock(1)},${heard(4.5)},asetpts=PTS-STARTPTS,${fit(4.5)}[a1]`,
  );
  expect(graph).toContain(`[0:a:0]${onClock(0)},${heard(3)},asetpts=PTS-STARTPTS,${fit(3)}[a0]`);
  expect(graph).toContain("[v0][v1]concat=n=2:v=1:a=0[joined];[a0][a1]concat=n=2:v=0:a=1[speech]");
});

test("a split stacks two areas of the picture into 1080x1920", () => {
  const graph = renderGraph([{ from: 0, to: 4, zoom: 2 }], {
    audio: false,
    fps: 30,
    split: { top: { x: 0, y: 0, w: 0.8, h: 1 }, bottom: { x: 0.8, y: 0.7, w: 0.2, h: 0.3 } },
  });
  // The areas come from the whole picture, so a clip's zoom doesn't apply.
  expect(graph).not.toContain("/2/2");
  expect(graph).toContain("[joined]split[upper][lower];");
  expect(graph).toContain(
    "[lower]crop=w='floor(0.2*iw/2)*2':h='floor(0.3*ih/2)*2':x='0.8*iw':y='0.7*ih',scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960[bottom];",
  );
  expect(graph).toEndWith("[top][bottom]vstack,setsar=1[stacked];[stacked]null[v]");
});

test("inserts go under the text, and music ducks under the speech", () => {
  const graph = renderGraph(
    [
      { from: 0, to: 4 },
      { from: 6, to: 8 },
    ],
    {
      audio: true,
      fps: 30,
      size: "1080x1920",
      overlays: [{ start: 0, end: 1, y: 0.5 }],
      inserts: [{ start: 1, end: 2 }],
      sounds: [
        { at: 0, volume: 0.15, loop: true, duck: true },
        { at: 3, volume: 1, loop: false, duck: false },
      ],
    },
  );
  const steps = graph.split(";");
  // Inputs 0 and 1 are the clips, 2 the text, 3 the insert, 4 and 5 the sounds.
  const insert = steps.findIndex((s) => s.startsWith("[c0][i0]overlay"));
  const text = steps.findIndex((s) => s.includes("[2:v]overlay"));
  expect(insert).toBeGreaterThan(0);
  expect(text).toBeGreaterThan(insert);
  expect(graph).toContain("[3:v]trim=duration=1.0");
  expect(graph).toContain(
    `y=main_h*0.5-overlay_h/2:enable='gte(t,${-0.5 / 30})*lt(t,${29.5 / 30})'[v]`,
  );
  // The music lasts the 6 seconds of video, and the speech is its key.
  expect(steps).toContain("[speech]asplit=2[voice][key0]");
  expect(steps).toContain("[4:a:0]atrim=duration=6,adelay=0:all=1,volume=0.15[s0]");
  expect(steps).toContain(
    "[s0][key0]sidechaincompress=threshold=0.04:ratio=8:attack=100:release=500[m0]",
  );
  expect(steps).toContain("[n1][t1]concat=n=2:v=0:a=1,adelay=3000:all=1,volume=1[m1]");
  expect(steps.at(-1)).toBe(
    "[voice][m0][m1]amix=inputs=3:duration=longest:normalize=0,atrim=duration=6[a]",
  );
});

test("a batch's sound is left whole, for the last pass to cut and bring to -14 LUFS", () => {
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: true,
    fps: 30,
    whole: true,
  });
  expect(graph).toEndWith("[speech]anull[a]");
});

test("libass's captions go over the inserts, where captionsY puts them", () => {
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    fps: 30,
    size: "1080x1920",
    burn: true,
    captionsY: 0.5,
    inserts: [{ start: 1, end: 2 }],
  });
  expect(graph).toContain(
    `[c0][i0]overlay=eof_action=pass:enable='gte(t,${29.5 / 30})*lt(t,${59.5 / 30})'[laid]`,
  );
  expect(graph).toEndWith(
    "[laid]subtitles=filename=captions.srt:force_style='Alignment=2,MarginV=134'[v]",
  );
});

test("music under a silent video sets the length itself", () => {
  const graph = renderGraph([{ from: 0, to: 4 }], {
    audio: false,
    fps: 30,
    sounds: [
      { at: 0, volume: 0.5, loop: true, duck: true },
      { at: 1, volume: 1, loop: false, duck: false },
    ],
  });
  expect(graph).not.toContain("sidechaincompress");
  expect(graph).toContain("[1:a:0]atrim=duration=4,adelay=0:all=1,volume=0.5[m0]");
  expect(graph).toContain("amix=inputs=2:duration=longest");
  // A sound longer than the video is cut where the picture ends.
  expect(graph).toEndWith(",atrim=duration=4[a]");
});

test("the render graph lays each caption image over the picture for its cue", () => {
  const graph = renderGraph([{ from: 0, to: 5 }], {
    audio: false,
    fps: 30,
    overlays: [
      { start: 0, end: 1.5 },
      { start: 1.5, end: 3 },
    ],
  });
  const at = "x=(main_w-overlay_w)/2:y=main_h*0.7-overlay_h/2";
  expect(graph).toEndWith(
    "[joined]settb=AVTB[c0];" +
      `[c0][1:v]overlay=${at}:enable='gte(t,${-0.5 / 30})*lt(t,${44.5 / 30})'[c1];` +
      `[c1][2:v]overlay=${at}:enable='gte(t,${44.5 / 30})*lt(t,${89.5 / 30})'[v]`,
  );
});

test("a caption track goes at its own row and never makes the video longer (#864)", () => {
  const graph = renderGraph([{ from: 0, to: 5 }], {
    audio: false,
    fps: 30,
    overlays: [{ start: 0, end: 3, top: 412 }],
  });
  expect(graph).toEndWith(
    `[c0][1:v]overlay=x=(main_w-overlay_w)/2:y=412:eof_action=pass:enable='gte(t,${-0.5 / 30})*lt(t,${89.5 / 30})'[v]`,
  );
});

/** A sound of `has` seconds with what's from `start` on after it again, backwards (#1154). */
const more = (tag: string, has: number, start: number, fade = "") =>
  `apad=whole_dur=${has},asetpts=N/SR/TB,asplit[${tag}a][${tag}b];` +
  `[${tag}b]atrim=start=${start},areverse,asetpts=N/SR/TB${fade}[${tag}c];` +
  `[${tag}a][${tag}c]concat=n=2:v=0:a=1`;

test("the speech is measured as the render hears it, gain and J cut included (#257)", () => {
  const clip = {
    path: "/a.mp4",
    from: 2,
    to: 4,
    speed: 2,
    effects: [{ name: "gain", db: 15 }],
    sound: { from: 1.5, to: 4 },
  };
  // A project's level puts a gain on each clip: measuring without it would lift the speech twice.
  expect(soundOf(clip, 0, { width: 1, height: 1, fps: 30, length: 1 })).toBe(
    `[0:a:0]${onClock(0)},${heard(2.5)},asetpts=PTS-STARTPTS,${more("s0", 2.5, 2.3)},atempo=2,atrim=duration=1.25,volume=15dB`,
  );
  // atempo drops the end of what it's given, so it gets some of it again, backwards (#1154).
  // Slowed down it's early too, so it gets some of the start in front, quieter (#1251).
  const front =
    "asplit[e0a][e0b];[e0b]atrim=end=0.010667,areverse,asetpts=N/SR/TB," +
    "afade=t=in:st=0.008667:d=0.002:curve=exp:silence=0.35[e0c];[e0c][e0a]concat=n=2:v=0:a=1";
  expect(
    soundOf({ from: 2, to: 4, speed: 0.5 }, 0, { width: 1, height: 1, fps: 30, length: 4 }),
  ).toBe(
    `[0:a:0]${onClock(0)},${heard(2)},asetpts=PTS-STARTPTS,${more("s0", 2, 1.9)},${front},aresample=48000,atempo=0.5,atrim=duration=4`,
  );
});

test("a clip's end goes on over the rest of its place, backwards (#1154)", () => {
  expect(fitted(3, 1, 1.03)).toBe(
    `,${more("f3", 1, 0.97, ",afade=t=out:st=0:d=0.002:curve=exp:silence=0.35")}` +
      ",apad=whole_dur=1.03,asetpts=N/SR/TB,atrim=duration=1.03",
  );
});

test("a time in a graph has no exponent, which ffmpeg rejects (#837)", () => {
  // A piece's start, 0 but for float error.
  expect(fitted(0, 1, 1, 1.7763568394002505e-15)).toBe(
    ",apad=whole_dur=1,asetpts=N/SR/TB,atrim=duration=1",
  );
  expect(fitted(0, 0.4 - 1 / 60, 0.4, 1 / 60)).toBe(
    ",asplit[h0a][h0b];[h0b]atrim=end=0.016667,areverse,asetpts=N/SR/TB,afade=t=in:st=0.014667:d=0.002:curve=exp:silence=0.35[h0c];[h0c][h0a]concat=n=2:v=0:a=1,apad=whole_dur=0.4,asetpts=N/SR/TB,atrim=duration=0.4",
  );
  expect(fitted(0, 0.4 + 1 / 60, 0.4, -1 / 60)).toBe(
    ",atrim=start=0.016667,asetpts=PTS-STARTPTS,apad=whole_dur=0.4,asetpts=N/SR/TB,atrim=duration=0.4",
  );
  expect([num(-2e-16), num(1e-6), num(12.5)]).toEqual(["0", "0.000001", "12.5"]);
  // atrim reads duration=0 as no limit, so a sound of no length is never written.
  expect(() => fitted(0, 1, 0)).toThrow("can't last 0 s");
});

test("the sound alone is the sound half of the whole graph, and reads no picture (#906)", () => {
  const clips = [
    { from: 0, to: 2 },
    { from: 5, to: 7, transition: { type: "fadeblack", duration: 0.5 } },
    { from: 9, to: 11, speed: 2, sound: { from: 8.5, to: 11 } },
  ];
  const sounds = [{ at: 1, volume: 0.4, loop: false, duck: true }];
  const graph = soundGraph(clips, { audio: true, fps: 30, sounds, gain: 3 });
  expect(graph).not.toMatch(/:v\]|\[v\d*\]/);
  const whole = renderGraph(clips, { audio: true, size: "640x360", fps: 30, sounds, gain: 3 });
  const steps = whole.split(";");
  for (const step of graph.split(";")) expect(steps).toContain(step);
  // With no sound of their own the clips aren't inputs, so the music is the first.
  const under = soundGraph(clips, { audio: false, fps: 30, sounds });
  expect(under).toStartWith("[0:a:0]");
  expect(under).toEndWith("[a]");
});

test("no sound goes through aselect, which keeps everything in ffmpeg 8.0 (#1305)", async () => {
  const root = join(import.meta.dir, "../../..");
  const used: string[] = [];
  for await (const file of new Bun.Glob("{apps,packages}/*/src/**/*.ts").scan(root)) {
    if ((await Bun.file(join(root, file)).text()).includes("aselect=")) used.push(file);
  }
  expect(used).toEqual([]);
});
