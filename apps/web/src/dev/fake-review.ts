import type { Changed, VersionInfo } from "@mockingbird/wire";
import { still } from "./fake-picture";

/**
 * The fake server's Review (#666): what keeping would change in the video,
 * and a long thread like the owner's, where each move of a colour slider
 * saved a version.
 */

type Look = Parameters<typeof still>[0];

const change = (text: string, kind: Changed["kind"], before?: Look, after?: Look): Changed => {
  const b = before && still(before);
  const a = after && still(after);
  return { text, kind, ...(b && { before: b }), ...(a && { after: a }) };
};

/** What differs from the video now: two grades, a trim, captions on, a clip in, a new order and a clip out. */
export const against = (): Changed[] => [
  change(
    "Clip 1 (interview.mov) at 0:00.0 grade changed",
    "changed",
    { hue: 200 },
    { hue: 215, light: 0.8 },
  ),
  change(
    "Clip 5 (interview.mov) at 1:18.0 grade changed",
    "changed",
    { hue: 320 },
    { hue: 335, light: 0.8 },
  ),
  change(
    "Clip 2 (interview.mov) trimmed 0.2 s shorter: ends 0.2 s earlier",
    "changed",
    { hue: 170 },
    { hue: 170, light: 0.9 },
  ),
  change("Captions turned on", "added", { hue: 200 }, { hue: 200, caption: "So here's the thing" }),
  change("Clip 6 added at 1:36.0 (lisbon.mov, 0:00 to 0:08)", "added", undefined, { hue: 50 }),
  // Nothing to picture, as the engine says it.
  change("Clips put in a new order (they were clips 2, 1)", "changed"),
  change("Clip 3 (interview.mov) removed", "removed", { hue: 30 }),
];

/** 50 versions, newest first: 43 saves of clip 1's grade, and 7 others before them. They fold to 8 rows. */
export function fifty(now: number): VersionInfo[] {
  const grade = (clip: number, hue: number, n: number) =>
    change(
      `Clip ${clip} (interview.mov) at 0:00.0 grade changed`,
      "changed",
      { hue },
      { hue: hue + n, light: 0.8 },
    );
  // With no hue, there's nothing to picture.
  const titles: [string, Changed["kind"], number?][] = [
    ["Clip 3 (interview.mov) removed", "removed", 30],
    ["Clip 2 (interview.mov) trimmed 0.2 s shorter: ends 0.2 s earlier", "changed", 170],
    ["Captions turned on", "added", 200],
    ['Text "Lisbon" added at 0:02.0', "added", 260],
    ["Clips put in a new order (they were clips 2, 1)", "changed"],
    ["Clip 6 added at 1:36.0 (lisbon.mov, 0:00 to 0:08)", "added", 50],
  ];
  const others = titles.map(([title, kind, hue]) => ({
    title,
    change: change(
      title,
      kind,
      kind === "added" || hue === undefined ? undefined : { hue },
      kind === "removed" || hue === undefined ? undefined : { hue, light: 0.85 },
    ),
  }));
  const list = [
    ...Array.from({ length: 43 }, (_, n) => ({
      title: grade(1, 200, 43 - n).text,
      change: grade(1, 200, 43 - n),
    })),
    ...others,
    {
      title: "Added to mockingbird",
      change: change("Added to mockingbird", "added", undefined, { hue: 200 }),
    },
  ];
  return list.map((v, n) => ({
    id: `v${list.length - n}`,
    at: now - (n + 1) * 60_000,
    title: v.title,
    changes: [v.change],
  }));
}
