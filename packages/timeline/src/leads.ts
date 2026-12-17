/** The rules a clip's `lead` (a J or L cut) has to keep, for `check`. */
import { type Clip, fail, lengthOf, ms, type Project } from "./index.ts";

export function leads(p: Project) {
  for (const [i, c] of p.clips.entries()) {
    if (!c.lead) continue;
    const before = p.clips[i - 1];
    if (!before) fail(`clips[0] can't have a lead: no cut comes before it`);
    if (c.transition)
      fail(`clips[${i}] has a transition and a lead; a transition already blends the sound`);
    // Only its own lead moves its sound's start (the next one moves its end).
    if (ms(c.lead * (c.speed ?? 1)) > c.from)
      fail(
        `clips[${i}].lead is ${c.lead} s, but ${c.id}'s sound can start at most ${ms(c.from / (c.speed ?? 1))} s early: its source starts at ${c.from} s. Make lead smaller or start ${c.id} later`,
      );
    // Each clip's sound runs from its own lead to the next clip's; it can't run out.
    // So the lead has to stay between these, in finished seconds (after speed).
    const after = p.clips[i + 1]?.lead ?? 0;
    const lowest = after - lengthOf(c);
    const highest = lengthOf(before as Clip) + (before?.lead ?? 0);
    if (c.lead <= lowest || c.lead >= highest) {
      const short = c.lead >= highest ? (before as Clip).id : c.id;
      fail(
        `clips[${i}].lead is ${c.lead} s, but here it has to be more than ${ms(lowest)} and less than ${ms(highest)}: ` +
          `${short}'s sound would run out. lead is in seconds of the finished video, after speed; ` +
          `make it ${c.lead >= highest ? "smaller" : "larger"} or ${short} longer`,
      );
    }
  }
}
