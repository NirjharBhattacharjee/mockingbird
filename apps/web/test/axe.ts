import axe from "axe-core";
import type { Page } from "./browser.ts";

/**
 * Looks over the page as it is on screen with axe-core, against WCAG 2.0 to 2.2, A and AA, with
 * targets of 24 px or more. It can't tell whether a label helps, or see into a canvas or a video.
 */

export type Problem = { rule: string; at: string; why: string };

/** `within`, a selector, is for a menu: the page behind an open one is hidden from a screen reader. */
export async function scan(page: Page, within?: string): Promise<Problem[]> {
  if (!(await page.eval<boolean>("!!window.axe"))) await page.eval(`${axe.source}; 0`);
  // Half way through a fade, text has less contrast than it will.
  await page.until(
    `document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`,
  );
  return page.eval<Problem[]>(`axe.run(${within ? JSON.stringify(within) : "document"}, {
    runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
    rules: { "target-size": { enabled: true } },
    resultTypes: ["violations"],
  }).then((r) => r.violations.flatMap((v) => v.nodes.map((n) => ({
    rule: v.id,
    at: n.target.join(" "),
    why: [...n.any, ...n.all, ...n.none].map((c) => c.message).join("; "),
  })).filter((p) => {
    // A clip on the timeline is as wide as it is long, which WCAG lets be. Its height isn't.
    const e = document.querySelector(p.at);
    return p.rule !== "target-size" || !e?.closest("[data-row]") || e.getBoundingClientRect().height < 24;
  })))`);
}
