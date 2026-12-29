import { dockShows, type Page, showOnly, sideShows } from "./browser.ts";

/**
 * The page's main screens and how to get to each on the fake (`?fake`), for the accessibility scan
 * and for the pictures a change to the look is approved by (apps/web/look). A new screen goes here.
 */

export const DIALOG = `document.querySelector('[role="dialog"]')`;
export const press = (label: string) => async (page: Page) => {
  await page.until(`document.querySelector('button[aria-label^="${label}"]')`);
  await page.eval(`document.querySelector('button[aria-label^="${label}"]').click()`);
};
/** Opens a menu as the keyboard does; a scripted click doesn't. */
const menu = (button: string) => async (page: Page) => {
  await page.until(`document.querySelector('${button}')`);
  await page.eval(
    `document.querySelector('${button}').dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
  );
  await page.until(`document.querySelector('[role="menu"]')`);
};
export const dock = (name: string, shown: string) => async (page: Page) => {
  await dockShows(page, name);
  await page.until(`document.querySelector(${JSON.stringify(`#dock-panel ${shown}`)})`);
};
/** A side panel tab; on a phone, from the page's own switch to it. */
const side = (name: string, shown: string) => async (page: Page) => {
  if (await page.eval<boolean>("innerWidth < 1024")) await page.click("Tabs", "header button");
  else await page.until(`document.querySelector("#side-tabs [role=tab]")`);
  await sideShows(page, name);
  await page.until(
    `document.querySelector('#review-panel [role="tabpanel"]:not([hidden]) ${shown}')`,
  );
};
const dialog = (open: (page: Page) => Promise<void>) => async (page: Page) => {
  await open(page);
  await page.until(DIALOG);
};

export type Screen = {
  name: string;
  /** What comes after `?fake` in its address. */
  at: string;
  go?: (page: Page) => Promise<void>;
  /** The part to scan, a selector. */
  within?: string;
};
const DESK: Screen[] = [
  { name: "welcome", at: "" },
  { name: "conversation", at: "#t1" },
  { name: "video", at: "#t2", go: dock("Video", '[data-row="Clips"] button') },
  { name: "colour", at: "#t2", go: dock("Colour", "[aria-label=Clips]") },
  { name: "wheels", at: "#t2", go: dock("Wheels", "[data-wheel]") },
  { name: "curves", at: "#t2", go: dock("Curves", "[aria-label=Curves]") },
  { name: "finish", at: "#t2", go: dock("Finish", "[aria-label=Finish]") },
  { name: "match", at: "#t2", go: dock("Match", "[aria-label=Match]") },
  { name: "review", at: "#t2", go: side("Review", "li") },
  { name: "library", at: "#t2", go: side("Library", "button") },
  { name: "settled", at: "#t2", go: press("Settled threads") },
  { name: "settings", at: "#t2", go: dialog(press("Settings")) },
  { name: "new project", at: "#t2", go: dialog((page) => page.click("New project")) },
  {
    name: "thread menu",
    at: "#t2",
    go: menu('button[aria-label^="More for Colour pass"]'),
    within: '[role="menu"]',
  },
  {
    name: "project menu",
    at: "#t2",
    go: menu('button[aria-label="Showing all projects"]'),
    within: '[role="menu"]',
  },
  {
    name: "one project",
    at: "#t2",
    go: (page) => showOnly(page, "Podcast episode 12"),
    within: "#sidebar",
  },
  {
    name: "grade menu",
    at: "#t2",
    go: async (page) => {
      await dock("Colour", "[aria-label=Clips]")(page);
      await menu("#dock-actions [aria-label=More]")(page);
    },
    within: '[role="menu"]',
  },
];
const PHONE: Screen[] = [
  { name: "welcome", at: "" },
  { name: "conversation", at: "#t1" },
  { name: "list", at: "#t2", go: press("Show projects") },
  { name: "video", at: "#t2", go: side("Video", '[data-row="Clips"] button') },
  { name: "review", at: "#t2", go: side("Review", "li") },
  { name: "library", at: "#t2", go: side("Library", "button") },
  { name: "colour", at: "#t2", go: side("Colour", '[aria-label="Clips"]') },
  {
    name: "settings",
    at: "#t2",
    go: async (page) => {
      await press("Show projects")(page);
      await dialog(press("Settings"))(page);
    },
  },
];

/** Every screen, by the size of window it's in. */
export const SIZES = [
  { width: 1440, height: 900, screens: DESK },
  { width: 390, height: 844, screens: PHONE },
];
