import { dockShows, type Page, pickIn, SETTLED, showOnly, sideShows } from "./browser.ts";
import { CHAT, MENU, NEW, openMenu } from "./chat-page.ts";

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
    `document.querySelector('#review-panel > [role="tabpanel"]:not([hidden]) ${shown}')`,
  );
};
const dialog = (open: (page: Page) => Promise<void>) => async (page: Page) => {
  await open(page);
  await page.until(DIALOG);
};

/** Two side chats, one that waits on an answer and isn't on screen, and one with its reply in. */
const chat = async (page: Page) => {
  await side("Side chat", "h2")(page);
  for (const [text, done] of [
    ["Ask me", "Go ahead with it?"],
    ["Suggest a title for this video", "Show you the result"],
  ] as const) {
    await page.click("New chat", NEW);
    await page.until(`${CHAT} === "New chat" && document.querySelector("#side-message")`);
    await page.type("#side-message", text);
    await page.click("Send", "#side-chat section button");
    await page.until(`document.querySelector("#side-chat").innerText.includes("${done}")`);
  }
};
/** The Changes tab's other half: every version, with a way back to each. */
const history = async (page: Page) => {
  await side("Changes", "li")(page);
  await page.click("History", "#review-panel [role=tab]");
  await page.until(`document.querySelector('[aria-label="History"] > li')`);
};
/** The first of the project's files picked, with its preview. */
const file = async (page: Page) => {
  await side("Files", "[data-file]")(page);
  await page.eval(`document.querySelector("#review-panel [data-file]").click()`);
  await page.until(`document.querySelector('[aria-label="Picked file"] button')`);
};
/** A preview asked for while another video on the computer has its turn. */
const waits = async (page: Page) => {
  await side("Video", "[data-make]")(page);
  await page.eval("window.busyFake = true");
  await page.click("Render a preview", "#review-panel button");
  await page.until(
    `document.querySelector("[data-render-row]").innerText.includes("Waiting for another video")`,
  );
};
/** The graded picture and the frame as shot, either side of a line on the player. */
const wiped = async (page: Page) => {
  await dock("Colour", "[aria-label=Clips]")(page);
  const graded = `document.querySelector('#review-panel img[data-graded="after"]')`;
  await page.until(graded);
  await page.eval(`window.plain = ${graded}.src`);
  await page.click("Warm film", "#dock-panel button");
  await page.until(`${graded}?.src !== window.plain`);
  await press("Before and after")(page);
  await page.until(
    `document.querySelector("#review-panel [data-wipe]")?.innerText.includes("Graded")`,
  );
};
/** The notes kept about colour, from the dock's More menu. */
const notes = async (page: Page) => {
  await dock("Colour", "[aria-label=Clips]")(page);
  await menu("#dock-actions [aria-label=More]")(page);
  await page.click("Colour notes", '[role="menuitem"]');
};
/** On a phone, from the Colour tab's own button. */
const phoneNotes = async (page: Page) => {
  await side("Colour", '[aria-label="Clips"]')(page);
  await page.click("Colour notes", "#review-panel button");
};
/** Once the list is in. */
const listed = (go: (page: Page) => Promise<void>) => async (page: Page) => {
  await go(page);
  await page.until(`${DIALOG}?.querySelector("li")`);
};
/** A grade the agent wrote that shifts two colours, a face's and a wall's. */
const moves = async (page: Page) => {
  await dock("Colour", "[aria-label=Clips]")(page);
  await page.eval(`window.agentGrade = { c1: { warp: "c48a7e>c58f72 4f7fb0>3f8f9c" } }`);
  await page.type("#message", "Put the face right");
  await page.click("Send", "button");
  await page.until(`document.querySelector('[aria-label="Shifted colours"]')`, 10_000);
  await page.until(SETTLED);
  await page.eval(
    `document.querySelector('[aria-label="Shifted colours"]').scrollIntoView({ block: "nearest" })`,
  );
};
/** Two clips the agent has graded, on the page the message was sent from. */
const regraded = async (page: Page) => {
  await page.eval("window.agentGrade = { c2: { exposure: 0.4 }, c5: { look: 'warm-film' } }");
  await page.type("#message", "Warm the ending");
  await page.click("Send");
  await page.until("!window.agentGrade");
};
const LINE = "[data-agent-changes] button:not(:disabled)[aria-pressed]";
const files = async (page: Page) => {
  await showOnly(page, "Podcast episode 12");
  await press("Files of Podcast episode 12")(page);
  await page.until(`${DIALOG}?.innerText.includes("Footage")`);
};

const install = async (page: Page) => {
  await page.click("Install them");
  await page.until(
    `document.querySelector("[data-needs]").innerText.startsWith("Apple's installer is open")`,
  );
};
/** The settled threads, each with its size, and their total. */
const settled = async (page: Page) => {
  await press("Settled threads")(page);
  await page.until(
    `document.querySelector('section[aria-label="Settled threads"]')?.innerText.includes("in all")`,
  );
};
/** A dialog, once it has checked what would be lost. */
const checked = (page: Page) =>
  page.until(`${DIALOG} && !${DIALOG}.innerText.includes("Checking what they hold")`);
const deleteAll = async (page: Page) => {
  await settled(page);
  await press("Delete all settled threads")(page);
  await checked(page);
};
const removeProject = async (page: Page) => {
  await press("Remove from the list: Harbour walk")(page);
  await checked(page);
};
/** On a phone the list is behind a button. */
const inList = (go: (page: Page) => Promise<void>) => async (page: Page) => {
  await press("Show projects")(page);
  await go(page);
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
  { name: "tools missing", at: "&needs=tools#t2" },
  { name: "installer open", at: "&needs=tools#t2", go: install },
  { name: "git missing", at: "&needs=none#t2" },
  { name: "new thread", at: "#t4" },
  { name: "conversation", at: "#t1" },
  { name: "video", at: "#t2", go: dock("Timeline", '[data-row="Clips"] button') },
  {
    name: "video with every track",
    at: "&tracks=full#t2",
    go: dock("Timeline", '[data-row="Sound 3"] button'),
  },
  { name: "video waiting its turn", at: "#t2", go: waits },
  { name: "colour", at: "#t2", go: dock("Colour", "[aria-label=Clips]") },
  { name: "before and after", at: "#t2", go: wiped },
  { name: "shifted colours", at: "#t2", go: moves },
  {
    name: "the agent's grades",
    at: "#t2",
    go: async (page) => {
      await dock("Colour", "[aria-label=Clips]")(page);
      await regraded(page);
      await page.until(`document.querySelector("#dock-panel ${LINE}")`);
    },
  },
  { name: "hexagons", at: "#t2", go: dock("Hex", "[data-wheel]") },
  { name: "curves", at: "#t2", go: dock("Curves", "[aria-label=Curves]") },
  { name: "finish", at: "#t2", go: dock("Finish", "[aria-label=Finish]") },
  { name: "match", at: "#t2", go: dock("Match", "[aria-label=Match]") },
  { name: "changes", at: "#t2", go: side("Changes", "li") },
  { name: "history", at: "#t2", go: history },
  { name: "files", at: "#t2", go: side("Files", "img") },
  { name: "a file picked", at: "#t2", go: file },
  { name: "files of another project", at: "#t2", go: dialog(files) },
  { name: "side chat with none", at: "#t2", go: side("Side chat", "h2") },
  { name: "side chat", at: "#t2", go: chat },
  {
    name: "side chat menu",
    at: "#t2",
    go: async (page) => {
      await chat(page);
      await openMenu(page);
    },
    within: '[role="menu"]',
  },
  {
    name: "side chat delete",
    at: "#t2",
    go: dialog(async (page) => {
      await chat(page);
      await pickIn(page, MENU, "Delete Ask me");
    }),
  },
  { name: "settled", at: "#t2", go: settled },
  { name: "delete all settled", at: "#t2", go: deleteAll },
  { name: "folders missing", at: "&missing#t2" },
  { name: "remove a project", at: "&missing#t2", go: removeProject },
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
  { name: "colour notes", at: "#t2", go: listed(notes) },
];
const PHONE: Screen[] = [
  { name: "welcome", at: "" },
  { name: "tools missing", at: "&needs=tools#t2" },
  { name: "git missing", at: "&needs=none#t2" },
  { name: "new thread", at: "#t4" },
  { name: "conversation", at: "#t1" },
  { name: "list", at: "#t2", go: press("Show projects") },
  { name: "settled", at: "#t2", go: inList(settled) },
  { name: "delete all settled", at: "#t2", go: inList(deleteAll) },
  { name: "folders missing", at: "&missing#t2", go: press("Show projects") },
  { name: "remove a project", at: "&missing#t2", go: inList(removeProject) },
  { name: "video", at: "#t2", go: side("Video", '[data-row="Clips"] button') },
  { name: "video waiting its turn", at: "#t2", go: waits },
  { name: "changes", at: "#t2", go: side("Changes", "li") },
  { name: "history", at: "#t2", go: history },
  { name: "files", at: "#t2", go: side("Files", "img") },
  { name: "a file picked", at: "#t2", go: file },
  { name: "side chat with none", at: "#t2", go: side("Side chat", "h2") },
  { name: "side chat", at: "#t2", go: chat },
  { name: "colour", at: "#t2", go: side("Colour", '[aria-label="Clips"]') },
  { name: "colour notes", at: "#t2", go: listed(phoneNotes) },
  {
    name: "the agent's grades",
    at: "#t2",
    go: async (page) => {
      // What the grades were is known once the video is in.
      await side("Colour", '[aria-label="Clips"]')(page);
      await page.click("Conversation", "header button");
      await regraded(page);
      await side("Colour", "[data-agent-changes]")(page);
      await press("Clip 2, ")(page);
      await page.until(`document.querySelector("#review-panel ${LINE}")`);
    },
  },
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
