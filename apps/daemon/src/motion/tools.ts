import { dirname, resolve } from "node:path";
import { libraryFolders, saveVersion } from "@mockingbird/versions";
import { seconds, within } from "../mcp/args.ts";
import type { Tool } from "../mcp/types.ts";
import { writeInThread } from "../project/thread.ts";
import { lookBoard } from "./look.ts";
import {
  boardFrom,
  LOOK_DESCRIPTION,
  LOOK_INPUT,
  MOTION_DESCRIPTION,
  MOTION_INPUT,
} from "./motion.schema.ts";
import type { Host, Motion } from "./run.ts";

const path = (v: unknown) => (v === undefined ? undefined : resolve(String(v)));
const text = (v: unknown) => (v === undefined ? undefined : String(v));

/** The look and motion tools; `host` is render's side of a draw (output names, mixing). */
export function motionTools(motion: Motion, host: Host): Tool[] {
  return [
    {
      name: "look",
      description: LOOK_DESCRIPTION,
      inputSchema: LOOK_INPUT,
      run: async (a) => {
        const file = resolve(String(a.file));
        const [out, page] = [path(a.out), path(a.page)];
        // The board goes beside the look, and its built module and pages beside it and `page`.
        writeInThread(
          "look",
          { renders: [out ?? file], files: [file, ...(page ? [page] : [])] },
          "Put the look, its `page` and any `out`",
        );
        return lookBoard(motion, host, file, boardFrom(a.board), {
          size: text(a.size),
          duration: within(a.duration, 1, 60, "duration", 8.5),
          out,
          page,
          path: path(a.path),
        });
      },
    },
    {
      name: "motion",
      description: MOTION_DESCRIPTION,
      inputSchema: MOTION_INPUT,
      run: async (a) => {
        const script = resolve(String(a.script));
        const [video, to] = [path(a.path), path(a.out)];
        // Without `out` it goes beside the video, which may be footage outside the thread.
        writeInThread(
          "motion",
          { renders: [to ?? video ?? script], files: [script] },
          "Put the page and `out`",
        );
        const out = await motion(script, {
          path: video,
          size: text(a.size),
          duration: seconds(a.duration),
          fps: Math.round(within(a.fps, 1, 120, "fps", 30)),
          captions: text(a.captions),
          out: to,
          seed: Math.round(within(a.seed, 0, 2 ** 32 - 1, "seed", 1)),
          start: seconds(a.start),
          // A project's page may read its footage and assets, from a thread too (#370).
          folders: libraryFolders(dirname(script)),
        });
        // A page in a versioned project folder is part of the edit (#370).
        saveVersion(dirname(script), "A graphic made");
        return out;
      },
    },
  ];
}
