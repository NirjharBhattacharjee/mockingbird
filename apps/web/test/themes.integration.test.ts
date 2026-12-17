import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildPage, launch, type Page } from "./browser.ts";

/**
 * Themes, fonts, the logo and the Settled entry (#537), on the fake
 * (`?fake`) in the pinned Chrome. With MOCKINGBIRD_SHOTS set to a folder,
 * it saves the same screen in each flavour there.
 */

const shots = process.env.MOCKINGBIRD_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.shot(join(shots, `${name}.png`));
};
const bg = (page: Page) => page.eval<string>("getComputedStyle(document.body).backgroundColor");
const pick = (page: Page, name: string) =>
  page.eval(
    `[...document.querySelectorAll('[role="dialog"] label')].find((l) => l.innerText.startsWith(${JSON.stringify(name)})).click()`,
  );

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("themes", () => {
  let chrome: Awaited<ReturnType<typeof launch>>;
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    const dist = buildPage();
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const path = join(dist, new URL(req.url).pathname);
        const file = statSync(path, { throwIfNoEntry: false })?.isFile();
        return new Response(Bun.file(file ? path : join(dist, "index.html")));
      },
    });
    chrome = await launch();
  });
  afterAll(async () => {
    try {
      await chrome?.close();
    } finally {
      server?.stop(true);
    }
  });

  const open = async (dark = false) => {
    const page = await chrome.open("about:blank");
    await page.view({ width: 1440, height: 900, dark });
    await page.goto(`http://127.0.0.1:${server.port}/?fake#t2`);
    await page.until(`document.documentElement.dataset.ready === "true"`);
    // What an earlier test saved, such as a folded list, is forgotten.
    await page.eval(`localStorage.clear()`);
    // The old page is marked, so the wait can't be answered by it before the reload starts.
    await page.eval("window.old = true; location.reload()");
    await page.until(`!window.old && document.documentElement.dataset.ready === "true"`);
    return page;
  };

  test("the logo is top left, and the folded rail shows the bird alone", async () => {
    const page = await open();
    // The bird is drawn once its file has loaded, which a slow machine hasn't done yet.
    await page.until(`document.querySelector("#sidebar img")?.naturalHeight > 0`);
    const brand = await page.eval<{ src: string; h: number; text: string }>(`(() => {
      const img = document.querySelector("#sidebar img");
      return { src: img.src, h: img.naturalHeight, text: img.parentElement.innerText };
    })()`);
    expect(brand.src).toContain("logo");
    expect(brand.h).toBe(64);
    expect(brand.text).toBe("mockingbird");
    await shot(page, "header");
    await page.click("", 'button[aria-label="Fold the list"]');
    await page.until(`document.querySelector('button[aria-label="Unfold the list"] img')`);
    const rail = await page.eval<string[]>(
      `[...document.querySelectorAll('nav[aria-label="List"] button')].map((b) => b.ariaLabel)`,
    );
    expect(rail).toEqual([
      "Unfold the list",
      "New project",
      "Open a folder",
      "Side chat",
      "Settled threads",
      "Agents",
      "Settings",
    ]);
    await shot(page, "rail");
    // The rail's chat button unfolds the list to its Chat tab (#540).
    await page.click("", 'button[aria-label="Side chat"]');
    await page.until(
      `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === "Chat"`,
    );
    await page.until(`document.querySelector("#side-message")`);
  }, 30_000);

  test("System follows the computer, and a flavour is picked at once with no reload", async () => {
    const page = await open(true);
    expect(await page.eval<string>("document.documentElement.dataset.theme")).toBe("mocha");
    expect(await bg(page)).toBe("rgb(30, 30, 46)");
    await page.eval("window.stayed = true");
    await page.click("", 'button[aria-label="Settings"]');
    await page.until(`document.querySelector('[role="dialog"]')`);
    // Each flavour's base, once its colours have eased in.
    for (const [name, id, base] of [
      ["Latte", "latte", "rgb(239, 241, 245)"],
      ["Frappé", "frappe", "rgb(48, 52, 70)"],
      ["Macchiato", "macchiato", "rgb(36, 39, 58)"],
      ["Mocha", "mocha", "rgb(30, 30, 46)"],
      ["Classic", "classic", ""],
    ]) {
      await pick(page, name);
      await page.until(`document.documentElement.dataset.theme === "${id}"`);
      if (base) await page.until(`getComputedStyle(document.body).backgroundColor === "${base}"`);
      else await Bun.sleep(400);
      await shot(page, `settings-${id}`);
    }
    expect(await page.eval<boolean>("window.stayed === true")).toBe(true);
    // Each card shows its own flavour, whatever the page is in.
    expect(
      await page.eval<string>(
        `getComputedStyle(document.querySelector('[data-theme="latte"]')).backgroundColor`,
      ),
    ).toBe("rgb(239, 241, 245)");

    // A font that isn't on this computer says so, and the page stays on System.
    await pick(page, "Aa\nCustom");
    await page.type(
      '[role="dialog"] input[type="text"], [role="dialog"] input:not([type])',
      "No Such Font 537",
    );
    await page.until(
      `document.querySelector('[role="dialog"] [role="status"]').innerText.includes("isn't installed")`,
    );
    expect(await page.eval<string>("getComputedStyle(document.body).fontFamily")).toStartWith(
      "system-ui",
    );
    await pick(page, "Aa\nMono");
    await page.until(`getComputedStyle(document.body).fontFamily.startsWith("ui-monospace")`);
    // "Saved" once the engine (the fake's) has taken it, not before (#558).
    await page.until(
      `document.querySelector('[role="dialog"] [data-saved="saved"]')?.innerText.includes("Saved")`,
    );

    // Another window picks Serif while this dialog is open; a theme picked here keeps it.
    await page.eval(`(() => {
      const k = "mockingbird:prefs";
      localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), font: "serif" }));
      dispatchEvent(new StorageEvent("storage", { key: k }));
    })()`);
    await pick(page, "Latte");
    await page.until(`document.documentElement.dataset.theme === "latte"`);
    expect(
      await page.eval<string>(`JSON.parse(localStorage.getItem("mockingbird:prefs")).font`),
    ).toBe("serif");
  }, 60_000);

  test("the screen in each flavour, with Settled open", async () => {
    const page = await open();
    await page.click("", 'button[aria-label="Settled threads (2)"]');
    for (const id of ["latte", "frappe", "macchiato", "mocha"]) {
      await page.eval(`document.documentElement.dataset.theme = "${id}"`);
      await shot(page, `screen-${id}`);
    }
  }, 30_000);
});
