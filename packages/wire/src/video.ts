import type { Grade, GradeLook, MatchResult } from "@mockingbird/grade";
import type { Captioned, FixWord } from "./captions.ts";

/**
 * The video beside a thread's conversation (#382): what it rendered, what
 * each version changed, and what's on its timeline. The page asks for it
 * when a thread opens and again whenever one of the thread's turns ends or
 * a tool finishes. Every address in it is a path on this server, ready to
 * be an `<img>` or `<video>` source. Times are seconds in the finished
 * video.
 */
export type ThreadVideo = {
  /** Renders in the thread's folder, newest first. */
  outputs: Output[];
  /** The thread's versions, newest first. The first is what the thread holds now. */
  versions: VersionInfo[];
  /** How many versions the thread has, when `versions` doesn't list them all: `?shown=` asks for more (#568). */
  count?: number;
  /** The thread's folder can't be found (#568): it has no versions or timeline to show. */
  missing?: true;
  /** The project's folder can't be found (#950). Its versions are in it, so none are listed until it is. */
  away?: true;
  /** Each video in the project, as the thread has it now. */
  timelines: Timeline[];
  /** The fonts a text can be set in (#461), by name: the pinned families, then the library's. */
  fonts: string[];
  /** True when the thread has an edit of its own that differs from the project's, so keeping it would change something. */
  canKeep: boolean;
  /**
   * What keeping would take, when there's a choice to make, so each can be named and left out
   * (#1186). `id` is what `Keep.leave` names, `names` the videos that go or stay together, `fresh`
   * when the project has none of them, and `out` when an earlier keep left it out.
   */
  takes?: { id: string; names: string[]; fresh?: true; out?: true }[];
  /** Why this thread's edit can't be kept though it has one (#865), with what to do about it. `canKeep` is false then. */
  refused?: string;
  /**
   * Videos this thread kept before that the project has another edit of now, by name ("" for files
   * outside any video): keeping leaves the project's (#1048).
   */
  left?: string[];
  /** Those the project has none of any more, named the same way: keeping doesn't bring them back. */
  gone?: string[];
  /** The thread's own edit is the video's current one; or the version keeping replaces, kept from another thread since (#421). */
  current?: true;
  /** The thread's version the video is now, if one is (#441). */
  inVideo?: string;
  replaces?: { title: string; at: number; changes: Changed[] };
  /**
   * What keeping would change in the video (#666): the changes from the version the video is
   * now to this thread's latest. Absent when keeping changes nothing; empty while the thread
   * has unsaved work, which keeping saves first.
   */
  against?: Changed[];
  /** The draft being rendered for the page now (#384), if one is. */
  rendering?: Rendering;
  /** Videos whose project file can't be read (#415). Their timeline isn't in `timelines`. */
  damaged?: string[];
  /** Those of `damaged` that a newer mockingbird may have made (#1160). */
  newer?: string[];
  /** Changes no version has (#428, #415): a save that failed, or a file changed elsewhere. The latest version can be gone back to. */
  unsaved?: true;
  /** The agent is working and has changes no version has yet: `against` is empty until it saves them (#686). */
  pending?: true;
  /** The names a grade's `look` can take, in the order to show them. Absent while the engine has no grade. */
  looks?: GradeLook[];
};

/** A draft, or the `full` video (#427), on its way: which video, and how far along from 0 to 1. */
/** `queued`: a change made by hand waits for the full video to be made, and its preview shows after (#567). */
/** `waiting`: it hasn't started, since other videos on this computer have their turn first (#1360). */
export type Rendering = {
  video: string;
  fraction?: number;
  full?: true;
  queued?: true;
  waiting?: true;
};

/** A rendered file: `draft` is a half-size preview, `video` the video it's of if known (#387). */
export type Output = {
  name: string;
  url: string;
  at: number;
  bytes: number;
  draft: boolean;
  video?: string;
  /** True when its video's project file, or a file that plays, changed after it was made (#403, #1113): it's of an earlier edit. */
  stale?: boolean;
  /** A look board from `look` (#420), or a full render of a video; a draft is neither. */
  board?: true;
  final?: true;
};

/**
 * `POST /api/threads/:id/keep`: `leave` has the `id`s of `ThreadVideo.takes` the project
 * shouldn't get (#1186). They stay in the thread.
 */
export type Keep = { leave?: string[] };

/**
 * What's in a thread and stays there when it's kept, or would be lost with it when it's deleted
 * (#1070, #1095): the biggest few files by their path in the thread, and how many `more` there
 * are. `page` is the graphic that needs the file to be drawn again. For a delete it's every file
 * the project hasn't got, but for its edit, previews and look boards.
 */
export type Stays = {
  files: { name: string; bytes: number; page?: string }[];
  more?: number;
  /** For a delete: videos a keep left out, by name, which go with the thread (#1186). */
  left?: string[];
  /** For a delete: its edit isn't in the project (#1362). */
  unkept?: true;
  /** For a delete: some of it couldn't be checked, so more may be lost than this says. */
  unsure?: true;
  /** For a delete: all of it was checked, and only its conversation, versions and previews would be lost. */
  safe?: true;
};

/** One saved version. `id` is for `GoBack` and for keys, never for the user's eyes. */
export type VersionInfo = { id: string; at: number; title: string; changes: Changed[] };

/** One change in a sentence, with the frame that shows it before and after, when there is one. */
export type Changed = {
  text: string;
  /** Whether it adds something, takes something away, or changes it: the page's mark (#666). */
  kind?: "added" | "removed" | "changed";
  before?: string;
  after?: string;
  /** The footage a frame of the composed video is drawn from changed after its version (#635). */
  footageChanged?: boolean;
};

/** A video's timeline, read from its project file. */
export type Timeline = Captioned & {
  /** The video's name, as `State`'s `Video.name`. */
  name: string;
  /** Seconds. */
  length: number;
  /** Frames a second of the finished video (#569): the project's, or its first clip's; absent when unknown. */
  fps?: number;
  /** The library LUTs its grades name that the library hasn't got (#1191): it can't be rendered until it has. */
  lutsGone?: string[];
  /** The rest of them, each with a mark that's another once its file is replaced (#1224). */
  luts?: Record<string, string>;
  /** The clips, in order, end to end. */
  clips: Bar[];
  texts: Bar[];
  /** Pictures and clips laid over the video (b-roll, overlays, generated graphics). */
  inserts: Bar[];
  /** Music and other sound added under the video. */
  sound: Bar[];
  /** A split layout's two areas of the source, stacked top over bottom (#633); its clips then have no framing. */
  /** `aspect` is the first clip's source, width over height: the render crops every clip to it first. */
  split?: { top: Area; bottom: Area; aspect?: number };
};

/**
 * `GET /api/threads/<id>/wave?file=`: how loud a file is all along, a byte (0 to 255, full scale)
 * for each `1 / WAVE_RATE` of a second from the file's start: the square root of the loudest sample
 * in it, so quiet speech keeps its shape in a byte. Empty for a file with no sound. Refused as a still is for a file that's gone or can't be read.
 */
export type Wave = Uint8Array;
export const WAVE_RATE = 100;

/** A part of the picture, each side from 0 to 1 of its width or height, from the top left. */
export type Area = { x: number; y: number; w: number; h: number };

/**
 * Something on a timeline: where it starts, how long it lasts, what to call
 * it, and a frame of it when it has one.
 *
 * The rest is what a change by hand (#384) is counted in, as the project
 * file holds it. A clip's `from` and `to` are seconds in its source, played
 * at `speed` (1 when absent). A text's, an overlay's or a sound's `from` and
 * `to` are seconds from `origin`: the start, in the finished video, of the
 * clip it's tied to, or 0 when it's tied to none. A sound has `from` only,
 * which the project file calls `at`. `text` is a text's words in full, where
 * `label` may be cut short.
 *
 * Where it is in the picture (#387): a text has `y`, the height of its
 * middle from 0 at the top to 1 at the bottom. It's centred across unless it
 * has `x`, its middle from 0 at the left to 1 at the right (#461). Its `size`
 * is a caption's letters times 0.25 to 4, and `font` one of `ThreadVideo`'s
 * `fonts`; without them it's set as the captions are.
 * An overlay with `box` sits in that part of the picture, and one without
 * fills it. `follows` means the box moves with something in the picture, so
 * it can't be moved by hand.
 */
export type Bar = {
  id: string;
  start: number;
  length: number;
  /**
   * The player's times at its first and last frame in the render, for a clip, a text and an overlay
   * (#1145): the render puts each on whole frames, so its first can be one after `start`. Absent
   * when the timeline's `fps` is.
   */
  seen?: [first: number, last: number];
  /**
   * When a clip's first frame starts in the render (#1145), up to a frame before or after `start`:
   * from here on it's the clip shown. Absent when `seen` is.
   */
  shownFrom?: number;
  label: string;
  still?: string;
  /** The name of its file when that can't be found (#909). It has no `still` then. */
  missing?: string;
  /**
   * The address of its file's sound wave (`Wave`), for a clip and a sound. One that may turn out to
   * have no sound has one too; absent when the file can't be found or a sound is generated. It's
   * another address once the file is replaced.
   */
  wave?: string;
  /**
   * Where a clip is heard when a J or L cut moves that from where it's seen: `start` and `length` in
   * the finished video, `from` in its source. Absent when it's heard just where it's seen.
   */
  heard?: { start: number; length: number; from: number };
  /** Seconds a clip comes in over the end of the one before it, when it has a transition: both are seen and heard then. */
  over?: number;
  /** Seconds of a sound's file skipped at its start, its volume (1 when absent), and whether it loops. */
  skip?: number;
  volume?: number;
  loop?: true;
  from?: number;
  to?: number;
  speed?: number;
  origin?: number;
  text?: string;
  y?: number;
  x?: number;
  size?: number;
  font?: string;
  box?: Area;
  follows?: true;
  /** A clip's grade, every setting filled in (`checkGrade`); absent when it has none. */
  grade?: Grade;
  /** The clip's grade has a mask (#917): "paused" when its still shows it and only the live view doesn't, "never" when neither does. */
  masked?: "paused" | "never";
  /** A clip's framing as the project has it (`focus`, `zoom`, `moves`), so the page frames its still as the render does. */
  focus?: { x: number; y: number };
  zoom?: number;
  /** The whole picture inside the render's frame, on `background` (`#rrggbb`, black if none). */
  fit?: "contain";
  background?: string;
  moves?: {
    at: number;
    focus?: { x: number; y: number };
    zoom?: number;
    ease?: "linear" | "smooth";
  }[];
};

/**
 * A change made by hand on the timeline (#384) or in the picture (#387).
 * `ops` are the edit tool's own (MCP_PROJECTS.md), but for `captions` and `add`, which the
 * server turns into one. Applied all or none as one version; only these shapes get through,
 * never the look's approval. Refused with a 409 while the agent is working.
 */
export type HandEdit = { video: string; ops: HandOp[] };

export type HandOp =
  /** A clip's new source seconds. */
  | { op: "trim"; id: string; from?: number; to?: number }
  /** Cuts a clip in two at `at` seconds in its source. */
  | { op: "split"; id: string; at: number }
  /** Moves a clip to place `index` in the cut, counted from 0. */
  | { op: "move"; id: string; index: number }
  | { op: "remove"; id: string }
  /**
   * A text's words, when it shows, its `y`, `x`, `size` and `font`; an overlay's `from`, `to` and
   * `box` (refused for one that `follows`); a sound's `at`.
   */
  | {
      op: "set";
      id: string;
      text?: string;
      from?: number;
      to?: number;
      at?: number;
      y?: number;
      x?: number;
      size?: number;
      font?: string;
      box?: Area;
    }
  /** A clip's grade: the settings given, the rest as the identity (`checkGrade`). `null` takes the grade off. */
  | { op: "grade"; id: string; grade: Partial<Grade> | null }
  /** Moves the captions up or down. Refused when the video has none. */
  | { op: "captions"; y: number }
  /** The library's footage called `name`, whole, at the end; a thread with no video gets one called `video` (#407). */
  | { op: "add"; name: string }
  | FixWord;

/** Asks for a draft of `video` as the thread has it now, or with `full` the full video, copied to the project's `renders/` (#427). Refused with a 409 while the agent is working or one is already on its way. */
export type RenderDraft = { video: string; full?: boolean };

export type GoBack = { version: string };

/**
 * A picture or a video the colour tab can match a clip to: `path` from the project's folder, `dropped`
 * when it came from the tab and not the library, and `still` the address of a picture of it.
 */
export type ColourReference = { name: string; path: string; dropped?: true; still: string };

/**
 * `GET /api/threads/<id>/tags?file=`: a clip's file's range tag, `pc` for full
 * range and `tv` for video range or none, and its YUV matrix tag as ffprobe
 * names it (`bt709`, `smpte170m`, ...), empty when it has none. `boxed` when
 * an MP4 or MOV states them in its `colr` box, not only in the video stream:
 * browsers differ in which they follow. `frames` is where its frames are, which the live
 * view needs to show the one the render does (#1219): the engine counts from the file's start,
 * `zero`, and a file at one rate throughout has a `grid`, `rate` a second and the first `start` in.
 * None when they can't be read.
 */
export type SourceTags = {
  range: "pc" | "tv";
  matrix: string;
  boxed: boolean;
  frames?: { zero: number; grid?: { rate: number; start: number } };
};

/** `GET /api/threads/<id>/colour`: the LUTs in the library, and what a match can be made against. */
export type ColourInfo = { luts: string[]; references: ColourReference[] };

/**
 * `POST /api/threads/<id>/colour/match`: the clip `clip` of `video` matched to `reference` (a
 * `ColourReference.path`), at `strength` 0 to 1 (1 if left out). Refused with a 409 while the agent
 * works. The answer can take seconds, and an error comes as `{ error }`, as a refusal does.
 */
export type MatchAsk = { video: string; clip: string; reference: string; strength?: number };

/** What a match found: the grade the clip would have, how sure it is, and how much closer it got. */
export type Matched = Omit<MatchResult, "cube">;
