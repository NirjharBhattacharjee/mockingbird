/** Draws what isn't drawn, the two versions in turn, then the sheets, the judging and the table. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Conversation } from "../conversation.ts";
import type { AskJudge } from "../shots/judge.ts";
import { frames } from "../shots/pictures.ts";
import { save } from "../shots/store.ts";
import { BRIEFS, JUDGES, promptFor, VERSIONS, type Version } from "./briefs.ts";
import { judgeBrief } from "./judge.ts";
import { stack, strip } from "./pictures.ts";
import type { Drawn, Settings, Store } from "./store.ts";
import { saveTable } from "./table.ts";

/** Openings made by hand took 1.4 to 3.4 minutes (#963). The dollars go by what a minute of `eval:shots` costs. */
const DRAW = { minutes: 2.5, usd: 0.35 };
const JUDGING = { minutes: 1, usd: 0.14 };

const ids = (brief: string, runs: number) =>
  VERSIONS.flatMap((v) => Array.from({ length: runs }, (_, i) => `${v}/${brief}-${i + 1}`));

/** The runs with a clip. */
const made = (s: Store, brief: string, runs: number) =>
  ids(brief, runs).filter((id) => s.drawn(id)?.clip);

export function todo(s: Store, runs: number) {
  // The versions take turns, so a change in the service meanwhile falls on both.
  const draw = Array.from({ length: runs }, (_, i) =>
    Object.keys(BRIEFS).flatMap((brief) =>
      VERSIONS.map((version) => ({ version, brief, id: `${version}/${brief}-${i + 1}` })),
    ),
  )
    .flat()
    .filter(({ id }) => !s.drawn(id));
  const judge = Object.keys(BRIEFS).flatMap((brief) =>
    [...JUDGES.keys()].filter((n) => {
      const was = s.judged(brief, n)?.clips.join();
      return draw.some((d) => d.brief === brief) || was !== made(s, brief, runs).join();
    }),
  );
  return { draw, judgings: judge.length };
}

export function price({ draw, judgings }: ReturnType<typeof todo>): string {
  const minutes = draw.length * DRAW.minutes + judgings * JUDGING.minutes;
  const usd = draw.length * DRAW.usd + judgings * JUDGING.usd;
  return `${draw.length} runs of your agent and ${judgings} judgings: about ${Math.ceil(minutes)} minutes, and as much of your Claude plan as $${usd.toFixed(0)} at list prices. A guess.`;
}

export type Run = {
  store: Store;
  settings: Settings;
  runs: number;
  /** One conversation with the version's engine. */
  draw: (version: Version, prompt: string) => Promise<Conversation>;
  ask: AskJudge;
  log: (line: string) => void;
};

export async function run({ store: s, settings, runs, draw, ask, log }: Run): Promise<void> {
  for (const { version, brief, id } of todo(s, runs).draw) {
    log(`${id}: drawing`);
    const c = await draw(version, promptFor(brief));
    save(join(s.out, `${id}-items.json`), JSON.stringify(c.items, null, 1));
    let why = c.end === "late" ? "it took too long" : "it made no video";
    if (c.clip) {
      save(s.clip(id), c.clip);
      why = (await frames(s.clip(id))).count ? "" : "its video can't be read";
    } else if (c.unread) why = "its video can't be read";
    const drawn: Drawn = {
      ...{ clip: !why, ...(why && { why }), minutes: Math.round(c.minutes * 10) / 10 },
      costUsd: c.costUsd,
    };
    s.saveDrawn(id, brief, drawn);
    log(`${id}: ${why ? `no clip (${why})` : "a clip"} after ${drawn.minutes} minutes`);
  }
  const sheets: string[] = [];
  for (const brief of Object.keys(BRIEFS)) {
    for (const version of VERSIONS) {
      // One row of six stills for each run that made a clip.
      const own = made(s, brief, runs).filter((id) => id.startsWith(`${version}/`));
      if (!own.length) continue;
      const dir = join(s.out, "sheets");
      mkdirSync(dir, { recursive: true });
      const rows: string[] = [];
      for (const id of own) {
        rows.push(join(s.out, `${id}.jpg`));
        await strip(s.clip(id), rows.at(-1) as string, 6);
      }
      const sheet = join(dir, `${brief}-${version}.jpg`);
      await stack(rows, sheet);
      sheets.push(sheet);
    }
    for (const n of JUDGES.keys()) {
      const clips = made(s, brief, runs);
      if (s.judged(brief, n)?.clips.join() === clips.join()) continue;
      log(`${brief}: judge ${n + 1} of ${JUDGES.length} on ${clips.length} openings`);
      await judgeBrief(s, brief, n, clips, ask);
    }
  }
  log(`\n${saveTable(s, settings, runs)}\n\nThe table: ${join(s.out, "table.md")}`);
  log(`The contact sheets:\n${sheets.join("\n")}`);
}
