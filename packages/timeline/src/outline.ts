import { basename } from "node:path";
import { lookBy } from "./look.ts";
import { placeOf, type Text } from "./text.ts";
import type { Adjust, Insert, Project, Sound } from "./types.ts";
import { attached, lengthOf } from "./types.ts";

/**
 * Each clip's start in the finished video: a clip lasts its source stretch
 * over its speed, and one with a transition starts that much before the
 * clip ahead of it ends.
 */
export function clipStarts(
  clips: { from: number; to: number; speed?: number; transition?: { duration: number } }[],
): number[] {
  const out: number[] = [];
  let length = 0;
  for (const c of clips) {
    const start = Math.max(0, length - (c.transition?.duration ?? 0));
    out.push(start);
    length = start + lengthOf(c);
  }
  return out;
}

/** Each clip's start in the finished video, by id, and the video's length. */
export function starts(p: Project): { at: Map<string, number>; length: number } {
  const from = clipStarts(p.clips);
  const last = p.clips.at(-1);
  return {
    at: new Map(p.clips.map((c, i) => [c.id, from[i] as number])),
    length: last ? (from.at(-1) as number) + lengthOf(last) : 0,
  };
}

/** `m:ss.cc`, to the hundredth of a second. */
export const stamp = (seconds: number) => {
  const cs = Math.round(seconds * 100);
  const m = Math.floor(cs / 6000);
  const s = String(Math.floor(cs / 100) % 60).padStart(2, "0");
  return `${m}:${s}.${String(cs % 100).padStart(2, "0")}`;
};

/** `n` without trailing zeros, for the outline. */
export const short = (n: number) => String(Number(n.toFixed(2)));

/** What a project's captions set about their cues, for the outline: `set` replaces them whole, so the agent should see it. */
function cueBreaks(c: NonNullable<Project["captions"]>) {
  const set = [
    c.draw === false && "drawn by a page",
    c.perCue && `${c.perCue} a cue`,
    c.maxSeconds && `at most ${c.maxSeconds} s a cue`,
    c.pauseSeconds && `new cue after a ${c.pauseSeconds} s pause`,
  ].filter(Boolean);
  return set.length ? ` (${set.join(", ")})` : "";
}

/**
 * The project as a few lines for the agent: each clip at its place in the
 * finished video with its source stretch, what's on it under it, then what's
 * timed from the start of the video.
 */
export function outline(p: Project, file: string): string {
  const { at, length } = starts(p);
  const head = [
    p.size ?? "size of the first clip's source",
    p.fps ? `${p.fps} fps` : undefined,
    p.split ? "split" : undefined,
    stamp(length),
    p.captions ? `captions on${cueBreaks(p.captions)}` : undefined,
    p.level ? `sources levelled to ${p.level.target} LUFS` : undefined,
    p.loudness && (p.loudness === "off" ? "loudness off" : `loudness ${p.loudness} LUFS`),
    p.ducking && `ducking ${Object.entries(p.ducking).flat().join(" ")}`,
    p.words && `word fixes saved: ${p.words.length}`,
    p.look
      ? p.look.skipped
        ? `look skipped ${lookBy(p.look)}`
        : `look ${p.look.file ? `${basename(p.look.file)}${p.look.mood ? ` (${p.look.mood})` : ""}, ` : ""}${p.look.approved ? `approved ${lookBy(p.look)}` : p.look.by === "user" ? "changed since the user's yes, which still counts" : "not approved yet"}`
      : undefined,
  ].filter(Boolean);
  const line = (t: Text | Insert | Sound | Adjust, base: number) => {
    if ("at" in t) {
      const how = [
        t.volume === undefined ? "" : ` volume ${short(t.volume)}`,
        t.loop ? " loop" : "",
        t.duck ? " duck" : "",
      ].join("");
      const what = t.generator
        ? `music ${basename(t.generator.generator)}`
        : `audio ${basename(t.path ?? "")}`;
      return `${t.id}  ${stamp(base + t.at)}  ${what}${how}`;
    }
    const when = `${stamp(base + t.from)}-${stamp(base + t.to)}`;
    if ("text" in t) return `${t.id}  ${when}  text ${JSON.stringify(t.text)}${placeOf(t)}`;
    const fx = t.effects?.length ? ` effects ${t.effects.map((e) => e.name).join(", ")}` : "";
    if (!("path" in t)) return `${t.id}  ${when}  adjust${fx}`;
    const look = [
      t.box ? ` box ${short(t.box.x)},${short(t.box.y)} ${short(t.box.w)}x${short(t.box.h)}` : "",
      t.blend ? ` blend ${t.blend}` : "",
      t.moves?.length ? ` moves ${t.moves.length}` : "",
    ].join("");
    return `${t.id}  ${when}  ${/\.html?$/i.test(t.path) ? "overlay" : "insert"} ${basename(t.path)}${look}${fx}`;
  };
  const lines = [`${file}: ${head.join(", ")}`];
  if (p.tried?.length) lines.push("ideas tried:", ...p.tried.map((idea) => `  - ${idea}`));
  for (const c of p.clips) {
    const start = at.get(c.id) ?? 0;
    const look = [
      c.transition ? `  ${c.transition.type} in ${short(c.transition.duration)} s` : "",
      c.lead ? `  ${c.lead > 0 ? "J" : "L"} cut ${short(Math.abs(c.lead))} s` : "",
      c.speed && c.speed !== 1 ? `  speed ${short(c.speed)}x` : "",
      c.focus ? `  focus ${short(c.focus.x)},${short(c.focus.y)}` : "",
      c.zoom && c.zoom !== 1 ? `  zoom ${short(c.zoom)}` : "",
      c.fit ? `  fit ${c.fit}${c.background ? ` on ${c.background}` : ""}` : "",
      c.moves?.length
        ? `  moves ${c.moves.map((m) => `${short(m.at)}s${m.zoom === undefined ? "" : ` zoom ${short(m.zoom)}`}${m.focus ? ` focus ${short(m.focus.x)},${short(m.focus.y)}` : ""}`).join("; ")}`
        : "",
    ].join("");
    lines.push(
      `${c.id}  ${stamp(start)}-${stamp(start + lengthOf(c))}  ${basename(c.path)} ${short(c.from)}-${short(c.to)}${look}`,
    );
    for (const t of attached(p)) if (t.clip === c.id) lines.push(`    ${line(t, start)}`);
  }
  for (const t of attached(p)) if (t.clip === undefined) lines.push(line(t, 0));
  if (!p.clips.length)
    lines.push('No clips yet: add one with { op: "add", type: "clip", path, from, to }.');
  return lines.join("\n");
}
