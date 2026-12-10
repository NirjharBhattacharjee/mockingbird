/**
 * What a smoke run's file dialogs answer instead of opening, and the files it
 * drops on the page. The test gives them in MOCKINGBIRD_SMOKE_PICKS (#464).
 */
export type Picks = { folder: string; files: string[]; drop: string[] };

const paths = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((p) => typeof p === "string");

/**
 * The stand-in answers, only under `--smoke`. A normal start ignores the
 * variable, so the page only ever gets paths a person picked.
 */
export function standIns(args: string[], env: Record<string, string | undefined>) {
  const given = env.MOCKINGBIRD_SMOKE_PICKS;
  if (!args.includes("--smoke") || !given) return undefined;
  let p: Partial<Picks> | null = null;
  try {
    p = JSON.parse(given);
  } catch {
    // Not JSON: refused below, in the same words as the wrong shape.
  }
  if (typeof p?.folder !== "string" || !paths(p.files) || !paths(p.drop)) {
    throw new Error("MOCKINGBIRD_SMOKE_PICKS must be {folder, files, drop}.");
  }
  return p as Picks;
}
