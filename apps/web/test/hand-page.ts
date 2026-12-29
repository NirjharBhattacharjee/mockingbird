import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { allText, type Page, startChanges, versionsIn } from "./browser.ts";

/**
 * The video's parts, as the page's browser tests of changes by hand find and
 * drive them. With MOCKINGBIRD_SHOTS set to a folder, `shot` saves
 * a screenshot there.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
export const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};

/** What holds the side panel, with the player and the versions, and the dock, with the timeline. */
export const PANEL = `document.querySelector('#review-panel')?.parentElement`;
export const BAR = `${PANEL}.querySelector('[role="progressbar"]')`;
export const q = (selector: string) => `${PANEL}.querySelector(${JSON.stringify(selector)})`;
export const panelText = (page: Page) => page.eval<string>(allText(PANEL));
export const versions = async (page: Page) => {
  await startChanges(page);
  return page.eval<number>(versionsIn(PANEL));
};
/** The clips' names, in the order they play. */
export const clips = (page: Page) =>
  page.eval<string[]>(
    `[...${PANEL}.querySelectorAll('[data-row="Clips"] button')].map((b) => b.title)`,
  );
/** What a screen reader is told about a bar: its name and when it shows. */
export const said = (page: Page, row: string, label: string) =>
  page.eval<string>(`${bar(row, label)}?.getAttribute("aria-label") ?? ""`);
export const bar = (row: string, label: string) =>
  q(`[data-row="${row}"] button[aria-label^="${label}"]`);
export const hand = (name: string) => q(`[data-hand="${name}"]`);
export const focused = (page: Page) =>
  page.eval<string>(`document.activeElement?.dataset.hand ?? ""`);

/** Waits for the timeline's rows, opening them where they aren't always: in the narrow side panel. */
export async function rows(page: Page) {
  await page.until(q('[data-row="Clips"] button'));
  await page.eval(`${q('[data-rows][aria-expanded="false"]')}?.click()`);
  await page.until(q('[data-row="Captions"]'));
}

/** Selects a bar as the keyboard does, and waits for its controls. */
export async function pick(page: Page, row: string, label: string) {
  await page.eval(`${bar(row, label)}.click()`);
  await page.until(`${bar(row, label)}.getAttribute("aria-pressed") === "true"`);
}

/** Presses one of the selection's buttons once it can be pressed. */
export async function press(page: Page, name: string) {
  await page.until(`${hand(name)} && !${hand(name)}.disabled`);
  await page.eval(`${hand(name)}.focus(); ${hand(name)}.click()`);
}

/** Types over what a field holds and presses Enter. */
export async function fill(page: Page, name: string, value: string) {
  await page.until(`${hand(name)} && !${hand(name)}.disabled`);
  await page.eval(`${hand(name)}.select()`);
  await page.type(`[data-hand="${name}"]`, value);
  await page.eval(
    `${hand(name)}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
  );
}

/** Waits for one more version than `before`, which is how a change that was made shows. */
export const saved = (page: Page, before: number) =>
  page.until(`${versionsIn(PANEL)} === ${before + 1}`);

/** Shows the Changes tab's History (#666), whether or not the tab is the one in sight. */
export const history = async (page: Page) => {
  await startChanges(page);
  await page.eval(
    `[...document.querySelectorAll("#review-panel button")].find((b) => b.textContent === "History").click()`,
  );
};

/** Opens the conversation called `title` from the sidebar. */
export const go = (page: Page, title: string) =>
  page.eval(
    `[...document.querySelectorAll("nav button")].find((b) => b.querySelector("span > span")?.innerText === ${JSON.stringify(title)}).click()`,
  );
