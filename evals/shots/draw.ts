/** One shot, drawn in a workspace conversation of its own, in the box. */
import { constants, cpSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Item } from "../../packages/wire/src/index.ts";
import { type Ask, type Conversation, converse } from "../conversation.ts";
import { box, boxEnv, closeRoot, openRoot } from "./box.ts";
import { frames } from "./pictures.ts";
import { promptFor, type Row } from "./shots.ts";
import { type Drawn, type Settings, type Store, save } from "./store.ts";

export type Setup = Pick<Ask, "agent" | "model" | "minutes"> & {
  /** Starts the server, given the run's folder. */
  command: (root: string) => string[];
  effort?: string;
  sdk: string;
  /** Places outside the run's folder that it reads. */
  reads: string[];
  /** A folder with `bin/` (the pinned Chrome) and `fonts/`, copied in. */
  tools?: string;
  /** Added to the environment: the sign-in. */
  env?: Record<string, string>;
  claude?: string;
  /** What the row is drawn with, written down with its first shot. */
  settings?: Settings;
};

/**
 * The workspace takes a model by its short name, which means another model in
 * time, so Claude is told which one it is: `claude-opus-5-6` is `opus`.
 */
export function pinned(model: string): { model: string; env: Record<string, string> } {
  const short = /opus|sonnet|haiku/.exec(model)?.[0];
  if (!short || short === model) {
    throw new Error("--model is a full name, such as claude-opus-5-6.");
  }
  return { model: short, env: { [`ANTHROPIC_DEFAULT_${short.toUpperCase()}_MODEL`]: model } };
}

/** What a program or a command says it draws with. */
const WAYS: [RegExp, string][] = [
  [/\bblender\b|\bbpy\b/i, "Blender"],
  [/\bswiftc?\b|\.swift\b/, "Swift"],
  [/\.metal\b|\bimport Metal\b|MTLCreateSystemDefaultDevice/, "Metal"],
  [/\.mm\b/, "Objective-C++"],
  [/\bclang\+\+|\bg\+\+|\.(cpp|cc)\b/, "C++"],
  [/\brustc\b|\bcargo\b/, "Rust"],
  [/\bpython3?\b|\.py\b/, "Python"],
  [/\bWebGL|\bTHREE\b/, "WebGL"],
];

/** Every text in what a tool was given, as it is: in JSON a new line is an `n` before the next word. */
const strings = (o: unknown): string[] =>
  typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(strings) : [];

/** What drew the shot, from the tools the agent used. */
export function drewWith(items: Item[]): string[] {
  const tools = items.filter((i) => i.kind === "tool" && i.state === "done");
  const said = tools.flatMap((i) => (i.kind === "tool" ? strings(i.input) : [])).join("\n");
  const motion = tools.some((i) => i.kind === "tool" && /__motion$/.test(i.name));
  const ways = WAYS.filter(([sign]) => sign.test(said)).map(([, name]) => name);
  return [...(motion ? ["motion"] : []), ...ways];
}

/** One conversation in a box and a temporary home of its own, gone when this returns. */
export async function inBox(text: string, o: Setup): Promise<Conversation> {
  const root = openRoot();
  try {
    const home = join(root, "home");
    for (const name of ["bin", "fonts"]) {
      const from = o.tools && join(o.tools, name);
      const how = { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE };
      if (from && existsSync(from)) cpSync(realpathSync(from), join(home, name), how);
    }
    mkdirSync(home, { recursive: true });
    const c = await converse({
      command: [...box(root, o.reads), ...o.command(root)],
      env: {
        ...{ ...boxEnv(root), SDKROOT: o.sdk, DISABLE_AUTOUPDATER: "1", ...o.env },
        ...{ MOCKINGBIRD_HOME: home, MOCKINGBIRD_PROJECTS: join(root, "projects") },
      },
      ...{ cwd: root, text, agent: o.agent, model: o.model },
      ...{ effort: o.effort, minutes: o.minutes },
    });
    // Not the run's fault, and the next one would fail the same way: nothing is saved.
    if (c.end === "failed") throw new Error(`The agent's turn failed: ${c.error}`);
    return c;
  } finally {
    closeRoot(root);
  }
}

export async function drawShot(s: Store, row: Row, shot: string, o: Setup): Promise<Drawn> {
  const c = await inBox(promptFor(row, shot), o);
  save(join(s.out, row, `${shot}-items.json`), JSON.stringify(c.items, null, 1));
  let why = c.end === "late" ? `no end after ${o.minutes} minutes` : "it made no video";
  if (c.unread) why = "its video can't be read";
  if (c.clip) {
    const file = s.clip(row, shot);
    save(file, c.clip);
    if (!(await frames(file)).count) why = "its video can't be read";
    else why = "";
  }
  const drawn: Drawn = {
    ...{ clip: !why, ...(why && { why }), minutes: Math.round(c.minutes * 10) / 10 },
    ...{
      ...c.asked,
      drewWith: drewWith(c.items),
      costUsd: c.costUsd,
      models: c.models,
      claude: o.claude,
    },
  };
  if (o.settings) s.settle(row, o.settings);
  s.saveDrawn(row, shot, drawn);
  return drawn;
}
