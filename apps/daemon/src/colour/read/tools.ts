import { statSync } from "node:fs";
import { resolve } from "node:path";
import { items, seconds, within } from "../../mcp/args.ts";
import type { Tool } from "../../mcp/types.ts";
import { measure } from "./measure.ts";
import { INPUT } from "./read.schema.ts";
import { show } from "./show.ts";
import { ROOM } from "./strip.ts";
import type { Thing } from "./things.ts";

const IS = /^(white|grey|#[0-9a-f]{6})$/i;

/** `clips`: nothing for all of them, or a list of ids, each once. */
function ids(value: unknown): string[] | undefined {
  if (value == null) return;
  if (Array.isArray(value) && value.length && value.every((v) => typeof v === "string"))
    return [...new Set(value)];
  throw new Error(`clips is a list of ids, such as ["c2"]; leave it out for all of them.`);
}

/** `things`, checked. */
function thingsOf(value: unknown): Thing[] {
  if (!Array.isArray(value) || !value.length || value.length > 16)
    throw new Error("things is a list of 1 to 16 things to measure.");
  return items(value).map((a, i) => {
    const what = `things[${i}]`;
    const name = typeof a.name === "string" ? a.name.replace(/\s+/g, " ").trim() : "";
    if (!name || name.length > 40) throw new Error(`${what}.name is 1 to 40 characters.`);
    if (typeof a.clip !== "string" || !a.clip)
      throw new Error(`${what} needs \`clip\`: the id of the clip it's in.`);
    if (a.is != null && !(typeof a.is === "string" && IS.test(a.is)))
      throw new Error(
        `${what}.is must be white, grey or a colour like "#e4002b"; got ${JSON.stringify(a.is)}`,
      );
    return {
      ...{
        name,
        clip: a.clip,
        x: within(a.x, 0, 1, `${what}.x`),
        y: within(a.y, 0, 1, `${what}.y`),
      },
      ...{ at: seconds(a.at), is: a.is == null ? undefined : String(a.is).toLowerCase() },
    };
  });
}

/** `color_read`: what's in the footage and what it measures, with nothing changed. */
export const colourReadTools: Tool[] = [
  {
    name: "color_read",
    description:
      "See a project's footage and measure it; nothing in the project changes. Without `things`: a numbered strip of every shot in cut order and a large still of each different picture, and for each shot its grade, the light as the engine reads it, tones, faces, what's burnt or black, its camera and time of filming if the file says, and the first words said if they've been transcribed. With `things`: what each spot you name reads in the camera's picture and as it is now. A white or grey thing reads how far off neutral it is, as an object `color_grade`'s `cast` takes; a colour, how far off that colour; the same name in two clips, how they differ. A crop of each spot comes back, to see that it's the thing meant. The engine measures but can't tell what a thing is, or a coloured light from a camera set wrong.",
    inputSchema: INPUT,
    run: async (a, call) => {
      if (typeof a.project !== "string" || !a.project)
        throw new Error("color_read needs a `project`: the path of its file.");
      const file = resolve(a.project);
      // One bigger than a whole reply's pictures is refused by the client with everything else in it.
      const put = (jpeg: string, label: string) =>
        statSync(jpeg).size <= ROOM && !!call?.show?.(jpeg, label);
      if (a.things != null) {
        for (const k of ["clips", "camera"])
          if (a[k] != null)
            throw new Error(
              `\`things\` can't be given with \`${k}\`: each thing names its clip, and is read in the camera's picture and as it is now.`,
            );
        return measure(file, thingsOf(a.things), put, call?.progress);
      }
      if (a.camera != null && typeof a.camera !== "boolean")
        throw new Error("camera is true or false.");
      return show(file, { clips: ids(a.clips), camera: a.camera === true }, put, call?.progress);
    },
  },
];
