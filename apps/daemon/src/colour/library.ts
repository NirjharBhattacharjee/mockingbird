/**
 * The user's LUT library (docs/COLOUR_PLAN.md, foundation): `.cube` files in
 * `<home>/luts`, each named by `LUT_NAME`, that a grade's `lut` names. A
 * reference match saves its LUT here as `match-<hash>`; `color_lut` imports
 * into it and lists it (F5).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LUT_NAME } from "@mockingbird/grade";
import { userLuts } from "../guide.ts";

/** The path of library LUT `name`; an error for a name that isn't one. */
export function lutPath(name: string, dir = userLuts()): string {
  if (!LUT_NAME.test(name))
    throw new Error(`"${name}" isn't a LUT name: lower case letters, digits and dashes.`);
  return join(dir, `${name}.cube`);
}

/** `match-` and the first 12 hex digits of the sha256 of `cube`: a match's LUT name. */
export const matchName = (cube: string) =>
  `match-${createHash("sha256").update(cube).digest("hex").slice(0, 12)}`;

/** Saves `cube` (a `.cube`'s text) as library LUT `name`, replacing one of that name; its path. */
export function saveLut(name: string, cube: string, dir = userLuts()): string {
  const file = lutPath(name, dir);
  mkdirSync(dir, { recursive: true });
  const part = `${file}.${process.pid}-${Date.now()}.part`;
  writeFileSync(part, cube);
  renameSync(part, file);
  return file;
}

/** The library's LUT names, sorted. */
export function listLuts(dir = userLuts()): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".cube") && LUT_NAME.test(f.slice(0, -5)))
    .map((f) => f.slice(0, -5))
    .sort();
}
