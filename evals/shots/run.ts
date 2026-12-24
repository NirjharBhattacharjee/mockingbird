/** A row's shots, one after the other, then the judging: only what isn't done yet. */

import { drawShot, type Setup } from "./draw.ts";
import { type AskJudge, JUDGES, judgeShot, rowsOf, unjudged } from "./judge.ts";
import type { Row } from "./shots.ts";
import type { Store } from "./store.ts";
import { saveReport } from "./table.ts";

/** From the test in #982: its ten clips took 123 minutes and $16.62 at list prices, and a judging $0.14. */
const SHOT = { minutes: 12.3, usd: 1.66 };
const JUDGING = { minutes: 1, usd: 0.14 };

export function todo(s: Store, row: Row, shots: string[]) {
  const draw = shots.filter((shot) => !s.drawn(row, shot));
  const judge = shots.flatMap((shot) =>
    JUDGES.map((_, n) => n).filter((n) => draw.includes(shot) || unjudged(s, shot, n)),
  );
  return { draw, judgings: judge.length };
}

/** What's left would cost, for the user to say yes to. */
export function price({ draw, judgings }: ReturnType<typeof todo>): string {
  const minutes = draw.length * SHOT.minutes + judgings * JUDGING.minutes;
  const usd = draw.length * SHOT.usd + judgings * JUDGING.usd;
  const time =
    minutes < 90 ? `${Math.ceil(minutes)} minutes` : `${(minutes / 60).toFixed(1)} hours`;
  return `${draw.length} shots to draw and ${judgings} judgings: about ${time}, and as much of your Claude plan as $${usd.toFixed(0)} at list prices. A guess, from one earlier test.`;
}

/** Only a clear yes. */
export const agreed = (answer: string | null) => /^\s*y(es)?\s*$/i.test(answer ?? "");

export type Run = {
  store: Store;
  row: Row;
  shots: string[];
  testClip: (shot: string) => string;
  setup: Setup;
  ask: AskJudge;
  log: (line: string) => void;
};

export async function run({ store, row, shots, testClip, setup, ask, log }: Run): Promise<void> {
  for (const shot of todo(store, row, shots).draw) {
    log(`${shot}: drawing`);
    const d = await drawShot(store, row, shot, setup);
    log(`${shot}: ${d.clip ? "a clip" : `no clip (${d.why})`} after ${d.minutes} minutes`);
    saveReport(store);
  }
  for (const shot of shots) {
    for (const n of JUDGES.keys()) {
      if (!unjudged(store, shot, n)) continue;
      log(`${shot}: judge ${n + 1} of ${JUDGES.length} on ${rowsOf(store, shot).join(", ")}`);
      await judgeShot(store, shot, n, testClip(shot), ask);
    }
  }
  log(`\n${saveReport(store)}\nThe table and the contact sheet: ${store.out}/table.md, sheet.html`);
}
