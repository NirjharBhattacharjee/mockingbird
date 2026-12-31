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
import { record, still } from "./fake-picture";
import { against, fifty } from "./fake-review";
import { FONTS, texts, title } from "./fake-text";
import { withTracks } from "./fake-tracks";
import { waveOf } from "./fake-wave";

/**
 * The fake server's video side: canned renders, versions and a timeline for
 * its threads, with pictures from fake-picture.
 */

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

/** The sound of the recording each video's clips are cut from. */
const interview = waveOf("interview.mov");
const podcast = waveOf("episode 12.mov");

function timeline(): Timeline {
  return {
    name: "Interview",
    length: 96,
    // Shot at 60 frames a second, so a frame is 1/60 s (#569).
    fps: 60,
    clips: [
      bar("c1", 0, 12, "Opening line", { hue: 200, from: 4, to: 16 }),
      // The laugh is heard before it's seen, over the end of this one.
      bar("c2", 12, 31, "Why Lisbon", {
        hue: 170,
        from: 30,
        to: 61,
        heard: { start: 12, length: 29.5, from: 30 },
      }),
      bar("c3", 43, 8, "The laugh", {
        hue: 30,
        from: 80,
        to: 88,
        heard: { start: 41.5, length: 9.5, from: 78.5 },
      }),
      bar("c4", 51, 27, "Moving here", { hue: 260, from: 100, to: 127 }),
      // Played at double speed, so 36 s of footage fill 18 s.
      bar("c5", 78, 18, "Last word", { hue: 320, from: 140, to: 176, speed: 2 }),
    ].map((c) => ({ ...c, wave: interview })),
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
    // 64 seconds long, so it starts over.
    sound: [
      bar("s1", 0, 96, "Soft piano", {
        from: 0,
        wave: waveOf("Soft piano", true),
        skip: 4,
        volume: 0.3,
        loop: true,
      }),
    ],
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
    ].map((c) => ({ ...c, wave: podcast })),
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
  /** A preview waiting for the full video, as the server keeps one (#567). */
  const queued = new Map<string, string>();
  let ids = 0;
  const made = (thread: string) => {
    let v = videos.get(thread);
    if (!v) {
      v = thread === "t1" || thread === "t2" ? rich(now) : empty();
      if (thread === "t4") v.timelines = [{ ...rough(), texts: [title()] }];
      // With `?fake&long`, a thread like the owner's: 50 versions, most of them one slider's moves (#666).
      const long = new URLSearchParams(globalThis.location?.search).has("long");
      if (thread === "t2" && long) v.versions = fifty(now);
      // With `?fake&unsaved`, work the agent hasn't saved: the engine says no changes then (#666).
      if (thread === "t2" && new URLSearchParams(globalThis.location?.search).has("unsaved")) {
        v.unsaved = true;
        delete v.against;
      }
      // `&pending`: the agent is working with changes not yet saved; `&nokeep`: nothing to keep (#686).
      const flags = new URLSearchParams(globalThis.location?.search);
      if (thread === "t2" && flags.has("pending")) {
        v.pending = true;
        v.against = [];
      }
      if (thread === "t2" && flags.has("nokeep")) {
        v.canKeep = false;
        delete v.against;
      }
      // `&unrendered`: a video to grade that nothing has been rendered of.
      if (thread === "t2" && flags.has("unrendered")) v.outputs = [];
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
      withTracks(timeline()),
      { name: "Short", length: 30, clips: [], texts: [], inserts: [], sound: [], captions: false },
    ],
    fonts: FONTS,
    looks: [...GRADE_LOOKS],
    canKeep: true, // and the video was kept from another thread since (#421)
    against: against(),
    replaces: {
      title: "Kept: Tighter intro",
      at: at - 6e5,
      changes: versions(at)[1]?.changes ?? [],
    },
  });

  /** Plays a draft's (or the `full` video's) messages: started, a few steps, done. A newer one takes over. */
  const draft = async (thread: string, video: string, full?: true) => {
    const v = made(thread);
    if (v.rendering?.full && !full) {
      queued.set(thread, video);
      v.rendering.queued = true;
      return o.emit({ type: "render", thread, ...v.rendering });
    }
    const mine = ++ids;
    drafts.set(thread, mine);
    // As on the server, in place of one that waits its turn it waits too, until it says otherwise.
    v.rendering = { video, full, waiting: v.rendering?.waiting };
    o.emit({ type: "render", thread, ...v.rendering });
    // A browser test sets window.busyFake: another video on the computer has its turn first (#1360).
    // As an engine that has to start, it takes a moment to say so.
    while ("busyFake" in globalThis) {
      await o.pause();
      if (drafts.get(thread) !== mine) return;
      if (v.rendering.waiting) continue;
      v.rendering.waiting = true;
      o.emit({ type: "render", thread, ...v.rendering });
    }
    if (v.rendering.waiting) {
      delete v.rendering.waiting;
      o.emit({ type: "render", thread, ...v.rendering });
    }
    for (const fraction of [0.2, 0.5, 0.8]) {
      await o.pause();
      if (drafts.get(thread) !== mine) return;
      v.rendering = { ...v.rendering, video, fraction, full };
      o.emit({ type: "render", thread, ...v.rendering });
    }
    // A held draft waits here, before it's done.
    do await o.pause();
    while (o.hold?.() && drafts.get(thread) === mine);
    if (drafts.get(thread) !== mine) return;
    drafts.delete(thread);
    delete v.rendering;
    // As the engine's render, a video with no clips can't be made.
    if (!v.timelines.find((x) => x.name === video)?.clips.length) {
      const error = "This video has no clips yet, so there's nothing to preview.";
      o.emit({ type: "render", thread, video, full, done: true, error });
      return;
    }
    // A browser test sets window.failFake for a draft the render refuses.
    if ("failFake" in globalThis) {
      const error =
        "The preview couldn't be made. Ask the agent to render the video, and it can say what went wrong.";
      o.emit({ type: "render", thread, video, full, done: true, error });
      return;
    }
    const kind = full
      ? { name: `final-${mine}.webm`, final: full }
      : { name: `preview-${mine}.webm` };
    v.outputs.unshift({ ...kind, url: "", at: Date.now(), bytes: 8e5, draft: !full, video });
    o.emit({ type: "render", thread, video, full, done: true });
    next(thread);
  };
  const next = (thread: string) => {
    const q = queued.get(thread);
    queued.delete(thread);
    if (q) draft(thread, q);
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
      delete v.against;
    },
    /** A change by hand: all of it or none, saved as one version, and a new draft started. */
    edit: async (thread: string, e: HandEdit) => {
      const v = made(thread);
      const at = videoFor(v, e);
      const next = structuredClone(v.timelines[at]);
      if (!next) throw new Error("That video isn't in this project any more.");
      const said = applyOps(next, e.ops);
      v.timelines[at] = next;
      // As on the server, its renders are of an earlier edit now (#403).
      for (const out of v.outputs) if (out.video === e.video) out.stale = true;
      v.versions.unshift({
        id: `v${v.versions.length + 1}`,
        at: Date.now(),
        title: "Changed by hand",
        changes: said.map((text) => ({ text })),
      });
      // As on the server, what keeping would change has it too (#666).
      v.against = [
        ...said.map((text) => ({ text, kind: "changed" as const })),
        ...(v.against ?? []),
      ];
      v.canKeep = true;
      delete v.current;
      // As on the server, a video with no clips left gets no draft, and one on its way stops (#569).
      if (next.clips.length) draft(thread, e.video);
      else if (drafts.delete(thread)) {
        delete v.rendering;
        o.emit({ type: "render", thread, video: e.video, done: true });
      }
    },
    render: async (thread: string, video: string, full?: true) => {
      const v = made(thread);
      if (v.rendering) throw new Error("A video is already being made.");
      if (!v.timelines.some((x) => x.name === video && x.clips.length > 0)) {
        throw new Error("There's nothing on the timeline to render yet.");
      }
      draft(thread, video, full);
    },
    /** Stops the one on its way with nothing made; a preview waiting for it takes its place at once. */
    stop: (thread: string) => {
      const v = made(thread);
      drafts.delete(thread);
      const video = queued.get(thread);
      if (video) v.rendering = { video, waiting: v.rendering?.waiting };
      else if (v.rendering) {
        o.emit({ type: "render", thread, video: v.rendering.video, done: true });
        delete v.rendering;
      }
      next(thread);
    },
  };
}
