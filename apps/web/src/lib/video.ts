import {
  type Bar,
  type Changed,
  goneSaid,
  type Item,
  type Output,
  type ThreadVideo,
  type Timeline,
  type VersionInfo,
} from "@mockingbird/wire";

/** The pure parts of the video panel, kept apart so they're tested without a browser. */

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["minute", 60_000],
  ["hour", 3_600_000],
  ["day", 86_400_000],
];

/** When something happened, in plain words: "just now", "2 minutes ago", "yesterday", "3 Dec". */
export function ago(at: number, now = Date.now()): string {
  const ms = Math.max(0, now - at);
  if (ms < 45_000) return "just now";
  if (ms >= 7 * 86_400_000) {
    return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }
  // The largest unit that fits once, so 90 minutes reads "2 hours ago", not "90 minutes ago".
  const [unit, size] = STEPS.findLast(([, s]) => ms >= s) ?? ["minute", 60_000];
  return rtf.format(-Math.max(1, Math.round(ms / size)), unit);
}

/** Seconds as a clock: 7 → "0:07", 3725 → "1:02:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/**
 * Seconds as hours, minutes, seconds and frames: 6.4 at 30 → "00:00:06:12". A second has a whole
 * number of frames, the nearest to `fps`, or 30 when that isn't known.
 */
export function timecode(seconds: number, fps?: number): string {
  const rate = Math.max(1, Math.round(fps || 30));
  // A player reads a frame's time back a microsecond early, which isn't the frame before.
  const frames = Math.floor(Math.max(0, seconds) * rate + 0.001);
  const s = Math.floor(frames / rate);
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, frames % rate];
  return parts.map((n) => String(n).padStart(2, "0")).join(":");
}

export type Block = { bar: Bar; left: number; width: number };

/** Where each bar sits on a strip `length` seconds long, as percentages, cut to fit inside it. */
export function blocks(bars: Bar[], length: number): Block[] {
  if (!(length > 0)) return [];
  const pct = (s: number) => Math.min(100, Math.max(0, (s / length) * 100));
  return bars.flatMap((bar) => {
    const left = pct(bar.start);
    const width = pct(bar.start + bar.length) - left;
    return width > 0 ? [{ bar, left, width }] : [];
  });
}

/** Whether an item means the video may have changed: a turn ended, or a tool finished. */
export const refreshes = (item: Item) =>
  item.kind === "end" || (item.kind === "tool" && item.state !== "running");

/** How long to wait before the next fetch so there's at most one every `gap` ms. */
export const wait = (last: number, now: number, gap = 1000) => Math.max(0, last + gap - now);

/** When to ask again by itself for what git took too long to read: the server's rest after that is 30 s (#1092). */
export const AGAIN_MS = 31_000;

/** Something the user chose (a render, a video), and the newest render when they chose it. */
export type Choice = { name: string; newest?: string };

/** What the user chose, while no render newer than what they saw has arrived. */
const holding = (choice: Choice | undefined, outputs: Output[]) =>
  choice && choice.newest === outputs[0]?.name ? choice.name : undefined;

/** The render the player shows: the one the user picked, until a newer render arrives and plays instead. */
export function shownOf(outputs: Output[], picked?: Choice): Output | undefined {
  const name = holding(picked, outputs);
  return outputs.find((o) => o.name === name) ?? outputs[0];
}

/**
 * The video whose timeline shows (#401): the one the user picked, until a
 * newer render arrives; then the one the picture is of; then the first
 * with something on its timeline.
 */
export function timelineOf(
  v: Pick<ThreadVideo, "timelines" | "outputs">,
  shown: Output | undefined,
  picked?: Choice,
): Timeline | undefined {
  const named = (name?: string) =>
    name === undefined ? undefined : v.timelines.find((t) => t.name === name);
  return (
    named(holding(picked, v.outputs)) ??
    named(shown?.video) ??
    v.timelines.find((t) => t.clips.length > 0) ??
    v.timelines[0]
  );
}

/** What a render is (#420): "Final" only for a full render, never a look board or a clip the agent named itself. */
export const kindSaid = (o: Output) =>
  o.board ? "Look board" : o.draft ? "Preview" : o.final ? "Final" : "Video";

/**
 * The look board to show on the engine's question about a look (#420),
 * while it waits: the newest board of the look it asks about, which the
 * engine names by its file stem. None when there's no such board.
 */
export function boardFor(item: Item, outputs: Output[] | undefined): Output | undefined {
  if (item.kind !== "question" || item.tool || item.answer) return undefined;
  const look = item.input.look;
  if (typeof look !== "string" || !look) return undefined;
  return outputs?.find((o) => o.board && o.name.split("/").pop()?.startsWith(`${look}-board-`));
}

/** When a render was made, or that it's of an earlier edit (#403), so an old picture never passes for the edit now. */
export const madeWhen = (o: Output, now = Date.now()) =>
  o.stale ? "from before the last change" : ago(o.at, now);

/**
 * Whether the timeline's video has been emptied under the render shown
 * (#403): the picture is then of clips that are gone, and the player says
 * there's nothing to preview in its place.
 */
export const emptied = (shown: Output | undefined, tl: Timeline | undefined) =>
  !!shown && !!tl && tl.clips.length === 0 && (shown.video ?? tl.name) === tl.name;

/** What the timeline says about a video whose project file can't be read (#415). */
export const damagedSaid = (name: string, several: boolean, newer = false) =>
  newer
    ? `A newer mockingbird may have made ${several ? `the video ${name}` : "this video"}, so its timeline can't be shown. Update this one to open it.`
    : `${several ? `The file of the video ${name}` : "This video's file"} is damaged, so its timeline can't be shown. Go back to a version from before it broke, under What changed.`;

/** What the page says of a project whose folder can't be found (#950). */
export const AWAY =
  "This project's folder can't be found. Its versions and footage are in it, so they show again once it's found. Until then, new edits aren't saved as versions.";

/** The names of the files on a timeline that can't be found (#909). */
export const goneOn = (tl: Timeline) =>
  [...tl.clips, ...tl.inserts, ...tl.sound].flatMap((b) => b.missing ?? []);

/** What the timeline says of the files on it that can't be found, however many bars use them (#909). */
export function missingSaid(names: string[]): string {
  const many = new Set(names).size > 1;
  return `${goneSaid(names)} ${many ? "They" : "It"} may have been moved, renamed or deleted. Put ${many ? "them back where they were" : "it back where it was"} to use ${many ? "them" : "it"} again.`;
}

/** What the versions say when the thread holds changes no version has (#428, #415). */
export const UNSAVED =
  "The latest changes to this video aren't a version yet. Going back saves them as one first, so they can be brought back.";

/** Whether a version's change says only what its heading already does: its one change, said once (#406). */
export const echoes = (v: VersionInfo) => v.changes.length === 1 && v.changes[0]?.text === v.title;

/** A frame of the composed video, made on the spot in seconds (#608), so only a row that's opened by hand asks for one. */
export const slow = (src?: string) => !!src?.includes("/frame?");
export const pictured = (c: Changed) => !!(c.before || c.after);
/** Which change What changed opens on: the first whose pictures are there at once, or -1. */
export const opensOn = (changes: Changed[]) =>
  changes.findIndex((c) => pictured(c) && !slow(c.before) && !slow(c.after));

/** A name for each change by its words, and by its turn where several say the same: they have no id. */
export function idsOf(changes: Changed[]): string[] {
  const met = new Map<string, number>();
  return changes.map(({ text }) => {
    const n = met.get(text) ?? 0;
    met.set(text, n + 1);
    return `${n} ${text}`;
  });
}

/** Whether a History row has more to show: earlier saves, a picture, or words it doesn't already say. */
export const unfolds = ([v, ...rest]: VersionInfo[]) =>
  rest.length > 0 || !!v?.changes.some(pictured) || (!!v?.changes.length && !echoes(v));

/** A render's address that saves it under its video's name rather than playing it (#427). */
export const saveUrl = (url: string) => `${url}${url.includes("?") ? "&" : "?"}download`;

/** A picture's shape, width over height, as a wipe's frame takes it: 16:9 until the picture has loaded. */
export const shapeOf = (w: number, h: number) => (w > 0 && h > 0 ? w / h : 16 / 9);

/** History's rows (#666): neighbouring versions with the same title, newest first, folded into one. */
export function fold(versions: VersionInfo[]): VersionInfo[][] {
  const rows: VersionInfo[][] = [];
  for (const v of versions) {
    const row = rows.at(-1);
    if (row?.[0]?.title === v.title) row.push(v);
    else rows.push([v]);
  }
  return rows;
}

/** The mark of several changes: what they all do, or "changed" when they differ or there are none. */
export function markOf(changes: Changed[]): NonNullable<Changed["kind"]> {
  const kinds = new Set(changes.map((c) => c.kind ?? "changed"));
  return kinds.size === 1 ? ([...kinds][0] ?? "changed") : "changed";
}
