import {
  type Bar,
  type Changed,
  GRADE_LOOKS,
  type HandEdit,
  type ServerMessage,
  type ThreadVideo,
  type Timeline,
  type VersionInfo,
} from "@mockingbird/wire";
import { PINNED } from "../lib/fonts";
import { applyOps, videoFor } from "./fake-hand";
import { FONTS, texts, title } from "./fake-text";

/**
 * The fake server's video side: canned renders, versions and a timeline for
 * its threads. Pictures are drawn on a canvas in the page and the clip is
 * recorded from one, so nothing comes from the network or the engine. Outside
 * a browser (the unit tests) the pictures are left out.
 */

const W = 320;
const H = 180;

/** A frame of a made-up interview: a sky, a hill and a speaker, at a hue and brightness. */
function draw(
  c: CanvasRenderingContext2D,
  o: { hue: number; light?: number; caption?: string; title?: string },
) {
  const light = o.light ?? 1;
  const sky = c.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, `hsl(${o.hue} 60% ${62 * light}%)`);
  sky.addColorStop(1, `hsl(${o.hue + 30} 55% ${82 * light}%)`);
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);
  c.fillStyle = `hsl(${o.hue + 120} 35% ${38 * light}%)`;
  c.beginPath();
  c.ellipse(W * 0.3, H * 1.05, W * 0.6, H * 0.4, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = `hsl(25 30% ${30 * light}%)`;
  c.beginPath();
  c.ellipse(W * 0.62, H * 0.95, 46, 52, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = `hsl(28 45% ${66 * light}%)`;
  c.beginPath();
  c.arc(W * 0.62, H * 0.42, 24, 0, Math.PI * 2);
  c.fill();
  if (o.title) {
    // Where the timeline's first text says it is: across the middle, a quarter of the way down.
    c.font = "600 15px system-ui, sans-serif";
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.fillText(o.title, W / 2, H * 0.25 + 5);
  }
  if (o.caption) {
    c.font = "600 15px system-ui, sans-serif";
    const w = c.measureText(o.caption).width + 16;
    c.fillStyle = "rgba(0,0,0,0.65)";
    c.fillRect((W - w) / 2, H - 36, w, 24);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.fillText(o.caption, W / 2, H - 19);
  }
}

const browser = typeof document !== "undefined";

export function still(o: Parameters<typeof draw>[1]): string | undefined {
  if (!browser) return undefined;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  draw(c, o);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Two seconds of the scene drifting through hues, recorded into a `blob:` address. */
async function record(): Promise<string | undefined> {
  if (!browser || typeof MediaRecorder === "undefined") return undefined;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm" });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise((r) => {
    rec.onstop = r;
  });
  const start = performance.now();
  const frame = () => {
    const t = (performance.now() - start) / 2000;
    draw(c, {
      hue: 200 + t * 60,
      caption: t < 0.5 ? "So here's the thing" : "It changed everything",
      title: t < 0.5 ? undefined : "Ana Duarte, designer",
    });
    if (rec.state === "recording") requestAnimationFrame(frame);
  };
  rec.start();
  frame();
  setTimeout(() => rec.stop(), 2000);
  await done;
  return URL.createObjectURL(new Blob(parts, { type: "video/webm" }));
}

/** A bar, with what a change by hand is counted in: source seconds for a clip, seconds from `origin` for the rest. */
const bar = (
  id: string,
  start: number,
  length: number,
  label: string,
  more: Partial<Bar> & { hue?: number } = {},
): Bar => {
  const { hue, ...rest } = more;
  const s = hue === undefined ? undefined : still({ hue });
  return { id, start, length, label, ...rest, ...(s ? { still: s } : {}) };
};

function timeline(): Timeline {
  return {
    name: "Interview",
    length: 96,
    // Shot at 60 frames a second, so a frame is 1/60 s (#569).
    fps: 60,
    clips: [
      bar("c1", 0, 12, "Opening line", { hue: 200, from: 4, to: 16 }),
      bar("c2", 12, 31, "Why Lisbon", { hue: 170, from: 30, to: 61 }),
      bar("c3", 43, 8, "The laugh", { hue: 30, from: 80, to: 88 }),
      bar("c4", 51, 27, "Moving here", { hue: 260, from: 100, to: 127 }),
      // Played at double speed, so 36 s of footage fill 18 s.
      bar("c5", 78, 18, "Last word", { hue: 320, from: 140, to: 176, speed: 2 }),
    ],
    texts: texts(),
    inserts: [
      bar("i1", 20, 9, "Tram on the hill", {
        hue: 50,
        origin: 12,
        from: 8,
        to: 17,
        box: { x: 0.55, y: 0.1, w: 0.35, h: 0.35 },
      }),
      // One that keeps to the speaker's face, so it can't be moved by hand.
      bar("i3", 32, 6, "Name tag", {
        from: 32,
        to: 38,
        box: { x: 0.1, y: 0.3, w: 0.3, h: 0.15 },
        follows: true,
      }),
      // No part of the picture of its own: it fills it.
      bar("i2", 60, 7, "Map of the city", { from: 60, to: 67 }),
    ],
    sound: [bar("s1", 0, 96, "Soft piano", { from: 0 })],
    captions: true,
    captionsY: 0.87,
  };
}

/** A cut nobody has rendered yet. */
function rough(): Timeline {
  return {
    name: "Episode 12",
    length: 40,
    clips: [
      bar("c1", 0, 25, "Cold open", { hue: 140, from: 0, to: 25 }),
      bar("c2", 25, 15, "Intro", { hue: 290, from: 60, to: 75 }),
    ],
    texts: [],
    inserts: [],
    sound: [],
    captions: false,
  };
}

const change = (text: string, before?: Parameters<typeof still>[0], after?: typeof before) => {
  const b = before && still(before);
  const a = after && still(after);
  const c: Changed = { text, ...(b && { before: b }), ...(a && { after: a }) };
  return c;
};

function versions(now: number): VersionInfo[] {
  return [
    {
      id: "v3",
      at: now - 120_000,
      title: "Warmer colour and captions",
      changes: [
        change("Warmed the colour so skin looks natural.", { hue: 210, light: 0.75 }, { hue: 200 }),
        change(
          "Added captions in white with a soft shadow.",
          { hue: 200 },
          { hue: 200, caption: "So here's the thing" },
        ),
        change("Moved the title up so it clears her face.", undefined, { hue: 30 }),
        change("Turned the music down under the talking."),
        change("Cut the cough at 0:51.", { hue: 260, light: 0.9 }, { hue: 260 }),
      ],
    },
    {
      id: "v2",
      at: now - 3_600_000,
      title: "Cut the pauses",
      changes: [
        change("Took out 14 pauses, 23 seconds in all.", { hue: 170, light: 0.8 }, { hue: 170 }),
        change("Dropped the two false starts at the beginning."),
      ],
    },
    {
      id: "v1",
      at: now - 86_400_000,
      title: "First cut",
      changes: [change("Put the interview on the timeline.", undefined, { hue: 200 })],
    },
  ];
}

const empty = (): ThreadVideo => ({
  outputs: [],
  versions: [],
  timelines: [],
  // Only the first project's library has fonts.
  fonts: PINNED,
  canKeep: false,
});

export function fakeVideo(o: {
  emit: (m: ServerMessage) => void;
  pause: () => Promise<unknown>;
  hold?: () => boolean;
}) {
  const now = Date.now();
  const clip = record();
  const videos = new Map<string, ThreadVideo>();
  /** Each thread's draft on its way, by a number that a newer draft takes over. */
  const drafts = new Map<string, number>();
  let ids = 0;
  const made = (thread: string) => {
    let v = videos.get(thread);
    if (!v) {
      v = thread === "t1" || thread === "t2" ? rich(now) : empty();
      if (thread === "t4") v.timelines = [{ ...rough(), texts: [title()] }];
      if (thread === "t6") {
        // A look board is the newest render, and of no video's timeline (#420).
        const board = { name: "videos/Episode 12/look-board-1.mp4", url: "", bytes: 1 };
        v.outputs = [{ ...board, at: now - 200_000, draft: false, board: true }];
        v.timelines = [rough()];
      }
      if (thread === "t5") {
        // The agent made a second video and rendered that one (#401).
        const short = { ...rough(), name: "Episode 12 short", clips: rough().clips.slice(1) };
        v.timelines = [rough(), short];
        v.outputs = [
          { name: "s.webm", url: "", at: now, bytes: 1, draft: true },
          { name: "s0.webm", url: "", at: now - 60_000, bytes: 1, draft: true },
        ].map((o) => ({ ...o, video: short.name }));
      }
      videos.set(thread, v);
    }
    return v;
  };
  const rich = (at: number): ThreadVideo => ({
    outputs: [
      { name: "interview-preview.webm", url: "", at: at - 90_000, bytes: 8e5, draft: true },
      { name: "interview.webm", url: "", at: at - 3_500_000, bytes: 2e6, draft: false },
    ].map((o) => ({ ...o, video: "Interview", ...(!o.draft && { final: true as const }) })),
    versions: versions(at),
    timelines: [
      timeline(),
      { name: "Short", length: 30, clips: [], texts: [], inserts: [], sound: [], captions: false },
    ],
    fonts: FONTS,
    looks: [...GRADE_LOOKS],
    canKeep: true, // and the video was kept from another thread since (#421)
    replaces: {
      title: "Kept: Tighter intro",
      at: at - 6e5,
      changes: versions(at)[1]?.changes ?? [],
    },
  });

  /** Plays a draft's (or the `full` video's) messages: started, a few steps, done. A newer one takes over. */
  const draft = async (thread: string, video: string, full?: true) => {
    const v = made(thread);
    const mine = ++ids;
    drafts.set(thread, mine);
    v.rendering = { video, full };
    o.emit({ type: "render", thread, video, full });
    for (const fraction of [0.2, 0.5, 0.8]) {
      await o.pause();
      if (drafts.get(thread) !== mine) return;
      v.rendering = { video, fraction, full };
      o.emit({ type: "render", thread, video, fraction, full });
    }
    // A held draft waits here, before it's done.
    do await o.pause();
    while (o.hold?.() && drafts.get(thread) === mine);
    if (drafts.get(thread) !== mine) return;
    drafts.delete(thread);
    delete v.rendering;
    const kind = full
      ? { name: `final-${mine}.webm`, final: full }
      : { name: `preview-${mine}.webm` };
    v.outputs.unshift({ ...kind, url: "", at: Date.now(), bytes: 8e5, draft: !full, video });
    o.emit({ type: "render", thread, video, full, done: true });
  };

  return {
    clip,
    made,
    video: async (thread: string): Promise<ThreadVideo> => {
      const url = (await clip) ?? "";
      const v = made(thread);
      return structuredClone({ ...v, outputs: v.outputs.map((o) => ({ ...o, url })) });
    },
    keep: async (thread: string) => {
      const v = made(thread);
      Object.assign(v, { canKeep: false, current: true, inVideo: v.versions[0]?.id });
      delete v.replaces;
    },
    /** A change by hand: all of it or none, saved as one version, and a new draft started. */
    edit: async (thread: string, e: HandEdit) => {
      const v = made(thread);
      const at = videoFor(v, e);
      const next = structuredClone(v.timelines[at]);
      if (!next) throw new Error("That video isn't in this project any more.");
      const said = applyOps(next, e.ops);
      v.timelines[at] = next;
      v.versions.unshift({
        id: `v${v.versions.length + 1}`,
        at: Date.now(),
        title: "Changed by hand",
        changes: said.map((text) => ({ text })),
      });
      v.canKeep = true;
      delete v.current;
      draft(thread, e.video);
    },
    render: async (thread: string, video: string, full?: true) => {
      const v = made(thread);
      if (v.rendering) throw new Error("A video is already being made.");
      if (!v.timelines.some((x) => x.name === video && x.clips.length > 0)) {
        throw new Error("There's nothing on the timeline to render yet.");
      }
      draft(thread, video, full);
    },
  };
}
