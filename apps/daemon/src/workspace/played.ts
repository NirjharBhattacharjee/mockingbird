import { statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { namedIn, plays } from "@mockingbird/versions";
import { lutPath } from "../colour/library.ts";
import { share } from "../runtime.ts";
import { lutsOf } from "./gone.ts";
import { readProject } from "./projects.ts";

/**
 * What the video in `file`, of the thread at `dir`, is made from, each file with its size and when
 * it last changed (#1113): its project file, what that plays, the library LUTs its grades use
 * (#1219), and what its overlay pages show or load.
 * Not a page only a finished clip was drawn from. One that isn't there has neither.
 */
export function played(
  dir: string,
  file: string,
): Map<string, { size: number; at: number } | undefined> {
  const project = readProject(file);
  const files = new Set([file]);
  // By full path too, which `plays` leaves out.
  for (const { path } of project ? namedIn(project) : []) files.add(resolve(dirname(file), path));
  for (const lut of project ? lutsOf(project) : []) files.add(lutPath(lut));
  const loads = (inside: string) => files.add(join(dir, inside));
  const name = relative(dir, file).split(sep).join("/");
  for (const { inside } of plays(dir, [name], { loads })) loads(inside);
  return new Map(
    [...files].map((f) => {
      try {
        const s = share(f) ? undefined : statSync(f, { throwIfNoEntry: false });
        return [f, s && { size: s.size, at: s.mtimeMs }];
      } catch {
        return [f, undefined]; // it can't be looked at
      }
    }),
  );
}

/** When the last of `files` changed. A time still to come, from a camera with its clock wrong, says nothing. */
export const changedAt = (files: ReturnType<typeof played>, now = Date.now()) =>
  Math.max(0, ...[...files.values()].flatMap((s) => (s && s.at <= now ? [s.at] : [])));
