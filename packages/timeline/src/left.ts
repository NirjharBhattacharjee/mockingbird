/** What an export leaves out or can't promise, said plainly, for both writers. */
import { basename } from "node:path";
import type { Compiled } from "./index.ts";
import type { Placed, Source } from "./layout.ts";

/** What the export leaves out, said plainly. */
export function left(cut: Compiled, fcpxml: boolean, more: string[] = []): string[] {
  const notes: string[] = [...more];
  const fx = [...cut.clips, ...cut.inserts].filter((c) => c.effects?.length).length;
  if (fx) notes.push(`${fx} clips' and inserts' effects (grade, key, masks)`);
  if (cut.adjust.length) notes.push(`${cut.adjust.length} adjustment layers`);
  const framed = cut.clips.filter(
    (c) => (c.zoom ?? 1) !== 1 || c.focus || c.fit || c.moves?.length,
  ).length;
  if (framed) notes.push(`the framing of ${framed} clips (focus, zoom, moves, fit)`);
  if (cut.split) notes.push("the split screen");
  if (cut.inserts.some((i) => i.box || i.blend || i.moves?.length)) {
    notes.push("inserts' boxes, blend modes and moves (they come in full frame)");
  }
  const generated = cut.sounds.filter((s) => !s.path).length;
  if (generated)
    notes.push(`${generated} generated music beds (render one with soundOnly: true and add it)`);
  if (fcpxml && cut.clips.some((c) => (c.speed ?? 1) !== 1))
    notes.push("speed changes (OTIO keeps them)");
  if (fcpxml && cut.clips.some((c) => c.sound)) notes.push("J and L cuts (OTIO keeps them)");
  if (cut.captions) notes.push("the word captions (export them with `captions`)");
  const wipes = cut.clips.filter(
    (c) => c.transition && !["fade", "dissolve"].includes(c.transition.type),
  ).length;
  if (wipes) notes.push(`${wipes} transitions other than a fade (they come in as dissolves)`);
  const ducked = cut.sounds.filter((s) => s.path && s.duck).length;
  if (ducked) notes.push(`the ducking of ${ducked} sounds under the speech`);
  if (!fcpxml && cut.sounds.some((s) => s.path && s.volume !== 1)) {
    notes.push("the sounds' volumes (OTIO has no standard gain; FCPXML keeps them)");
  }
  return notes;
}

/**
 * A note per file that a clip or insert asks for past the end of, such as a
 * path swapped for a shorter file that kept its `trimmed` (#651). In the
 * frames written at `rate`, with one frame's slack: start and length each
 * round on their own, so a range that ends at the media's end can land a
 * frame over it.
 */
export function past(
  ranges: { path: string; from: number; length: number }[],
  rate: number,
  info: (path: string) => Source,
): string[] {
  const frames = (s: number) => Math.round(s * rate);
  const over = new Map<string, number>();
  for (const r of ranges) {
    const seconds = info(r.path).seconds;
    // A probe that found no length (probe.ts falls back to 0) can't say what runs past it.
    if (!(seconds > 0)) continue;
    const n = frames(r.from) + frames(r.length) - frames(seconds);
    if (n > 1) over.set(r.path, Math.max(n, over.get(r.path) ?? 0));
  }
  return [...over].map(
    ([path, n]) =>
      `${basename(path)} is used ${(n / rate).toFixed(2)} s past its end (relink a longer file or shorten the clip)`,
  );
}

/**
 * The source stretch each main clip and insert is written with. OTIO writes a
 * clip's timeline length with its speed, so it reads `length × speed` of the
 * source, and its sound's own stretch, which a J or L cut moves off the
 * picture's. FCPXML drops both and reads `length` at 1x. A transition written
 * into clip i (`fits`, per track) also reads the handle frames around its cut
 * (#658): its `before` from clip i's media ahead of its start (OTIO's
 * in_offset) and its `after` from clip i-1's media past its end (out_offset).
 */
export function ranged(
  cut: Compiled,
  main: Placed[],
  otio: boolean,
  picture = main.map((c) => !!c.transition),
  sound = picture,
) {
  const span = (fits: boolean[], c: Placed, i: number, from: number, length: number) => {
    const scale = otio ? c.speed : 1;
    const before = fits[i] ? c.before : 0;
    const after = fits[i + 1] ? (main[i + 1] as Placed).after : 0;
    return { path: c.path, from: from - before * scale, length: (before + length + after) * scale };
  };
  return [
    ...main.map((c, i) => span(picture, c, i, c.from, c.length)),
    ...(otio ? main.map((c, i) => span(sound, c, i, c.sound.from, c.sound.length)) : []),
    ...cut.inserts.map((i) => ({ path: i.path, from: i.trimmed ?? 0, length: i.to - i.from })),
  ];
}
