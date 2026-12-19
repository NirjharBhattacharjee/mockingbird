/**
 * A project as FCPXML 1.10 and OpenTimelineIO (#198), so a person can finish
 * the agent's cut in Final Cut, Resolve or Premiere: the clips with their
 * source times and transitions, inserts on video tracks above, texts as
 * titles (markers in OTIO), and sounds on their own audio tracks. What an
 * editor can't take this way (effects, framing, generated music) is listed
 * back, not dropped silently.
 */
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import type { Compiled } from "./index.ts";
import { heard, lanes, type Placed, placed, type Source, stills } from "./layout.ts";
import { left, past, ranged } from "./left.ts";

export { toFcpxml } from "./fcpxml.ts";
export type { Source } from "./layout.ts";

// --- OpenTimelineIO ---------------------------------------------------------

const rt = (seconds: number, fps: number) => ({
  OTIO_SCHEMA: "RationalTime.1",
  rate: fps,
  value: Math.round(seconds * fps),
});
const range = (from: number, length: number, fps: number) => ({
  OTIO_SCHEMA: "TimeRange.1",
  start_time: rt(from, fps),
  duration: rt(length, fps),
});
const gap = (length: number, fps: number) => ({
  OTIO_SCHEMA: "Gap.1",
  name: "",
  source_range: range(0, length, fps),
  effects: [],
  markers: [],
  enabled: true,
  metadata: {},
});

function otioClip(
  path: string,
  from: number,
  length: number,
  fps: number,
  info: Source,
  extra: { effects?: unknown[]; markers?: unknown[] } = {},
) {
  return {
    OTIO_SCHEMA: "Clip.2",
    name: basename(path),
    source_range: range(from, length, fps),
    media_references: {
      DEFAULT_MEDIA: {
        OTIO_SCHEMA: "ExternalReference.1",
        name: basename(path),
        target_url: pathToFileURL(path).href,
        available_range: range(0, info.seconds, fps),
        available_image_bounds: null,
        metadata: {},
      },
    },
    active_media_reference_key: "DEFAULT_MEDIA",
    effects: extra.effects ?? [],
    markers: extra.markers ?? [],
    enabled: true,
    metadata: {},
  };
}

const track = (name: string, kind: "Video" | "Audio", children: unknown[]) => ({
  OTIO_SCHEMA: "Track.1",
  name,
  kind,
  children,
  source_range: null,
  effects: [],
  markers: [],
  enabled: true,
  metadata: {},
});

/** Stretches on a track, with gaps between them. */
function spaced(items: { from: number; to: number; clip: unknown }[], fps: number) {
  const out: unknown[] = [];
  let t = 0;
  for (const i of items) {
    if (i.from > t + 1e-6) out.push(gap(i.from - t, fps));
    out.push(i.clip);
    t = i.to;
  }
  return out;
}

/** `cut` as an OpenTimelineIO timeline (JSON), and what it leaves out. */
export function toOtio(
  cut: Compiled,
  name: string,
  fps: number,
  probed: (path: string) => Source,
): { text: string; left: string[] } {
  const info = stills(cut, fps, probed);
  const main = placed(cut, fps);
  // OTIO lets a transition reach only into its two clips, and two can't overlap:
  // one that doesn't fit beside the transitions before it comes in as a cut.
  // In whole frames, so an exact fit isn't lost to floating point. The sound
  // track is checked on its own lengths: a J or L cut can leave a clip's sound
  // shorter than its picture.
  const frames = (t: number) => Math.round(t * fps);
  const fitting = (length: (c: Placed) => number) => {
    const fits = main.map((c, i) => {
      const prev = main[i - 1];
      return (
        !!c.transition &&
        !!prev &&
        frames(c.after) <= frames(length(c)) &&
        frames(c.before) <= frames(length(prev))
      );
    });
    for (let i = 1; i < main.length; i++) {
      const prev = main[i - 1] as Placed;
      const both = frames(prev.after) + frames((main[i] as Placed).before);
      if (fits[i] && fits[i - 1] && both > frames(length(prev))) fits[i] = false;
    }
    return fits;
  };
  const fitsPicture = fitting((c) => c.length);
  const fitsSound = fitting((c) => c.sound.length);
  const cuts = main.filter((c, i) => c.transition && !fitsPicture[i]).length;
  const soundCuts = main.filter((c, i) => c.transition && fitsPicture[i] && !fitsSound[i]).length;
  const pieces = (sound: boolean) =>
    main.flatMap((c, i) => {
      const [from, length] = sound ? [c.sound.from, c.sound.length] : [c.from, c.length];
      const warp =
        c.speed === 1
          ? []
          : [
              {
                OTIO_SCHEMA: "LinearTimeWarp.1",
                name: "",
                effect_name: "LinearTimeWarp",
                time_scalar: c.speed,
                metadata: {},
              },
            ];

      return [
        ...(c.transition && (sound ? fitsSound : fitsPicture)[i]
          ? [
              {
                OTIO_SCHEMA: "Transition.1",
                name: c.transition.type,
                transition_type: "SMPTE_Dissolve",
                in_offset: rt(c.before, fps),
                out_offset: rt(c.after, fps),
                metadata: {},
              },
            ]
          : []),
        otioClip(c.path, from, length, fps, info(c.path), { effects: warp }),
      ];
    });
  const markers = cut.texts.map((t) => ({
    OTIO_SCHEMA: "Marker.2",
    name: t.text,
    marked_range: range(t.from, t.to - t.from, fps),
    color: "YELLOW",
    comment: t.text,
    metadata: {},
  }));
  const video = [
    { ...track("V1", "Video", pieces(false)), markers },
    ...lanes(cut.inserts).map((lane, k) =>
      track(
        `V${k + 2}`,
        "Video",
        spaced(
          lane.map((i) => ({
            ...i,
            clip: otioClip(i.path, i.trimmed ?? 0, i.to - i.from, fps, info(i.path)),
          })),
          fps,
        ),
      ),
    ),
  ];
  const audio = [
    ...(main.some((c) => info(c.path).audio) ? [track("A1", "Audio", pieces(true))] : []),
    ...lanes(heard(cut, info), true).map((lane, k) =>
      track(
        `A${k + 2}`,
        "Audio",
        spaced(
          lane.map((s) => ({
            ...s,
            clip: {
              ...otioClip(s.path, s.start, s.to - s.from, fps, info(s.path)),
              metadata: { mockingbird: { volume: s.volume } },
            },
          })),
          fps,
        ),
      ),
    ),
  ];
  const timeline = {
    OTIO_SCHEMA: "Timeline.1",
    name,
    global_start_time: null,
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      name: "tracks",
      children: [...video, ...audio],
      source_range: null,
      effects: [],
      markers: [],
      enabled: true,
      metadata: {},
    },
    metadata: { mockingbird: { size: cut.size } },
  };
  return {
    text: `${JSON.stringify(timeline, null, 2)}\n`,
    left: left(cut, false, [
      ...past(ranged(cut, main, true, fitsPicture, fitsSound), fps, info),
      ...(cuts
        ? [
            `${cuts} transitions longer than a clip beside them leaves room for (they come in as cuts)`,
          ]
        : []),
      ...(soundCuts
        ? [
            `${soundCuts} transitions' sound, where a J or L cut leaves too little of it (a cut on A1)`,
          ]
        : []),
    ]),
  };
}
