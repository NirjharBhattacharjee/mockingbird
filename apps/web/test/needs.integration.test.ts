import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPage, launch, type Page, removeDir } from "./browser.ts";

/** The bar that says what projects and versions need (#1361), on the real server with no git on its PATH. */

const root = mkdtempSync(join(tmpdir(), "web-needs-"));
afterAll(() => removeDir(root));

const bar = (page: Page) =>
  page.eval<string | null>(`document.querySelector("[data-needs] p")?.innerText ?? null`);

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "what this computer is missing",
  () => {
    test("is said at the top of the page, and goes once it's there, with no reload", async () => {
      const { startServer } = await import("../../daemon/src/workspace/server.ts");
      const { scripted } = await import("../../../packages/agents/src/index.ts");
      const git = Bun.which("git") ?? "";
      const dist = buildPage(); // before git is taken away
      const PATH = process.env.PATH;
      const bin = join(root, "bin");
      mkdirSync(bin);
      const chrome = await launch();
      process.env.PATH = bin;
      let opened = 0;
      const server = await startServer({
        home: join(root, "home"),
        agents: [scripted()],
        page: dist,
        ownWindow: true,
        openInstaller: async () => ++opened > 0,
      });
      try {
        const page = await chrome.open("about:blank");
        await page.view({ width: 1440, height: 900 });
        await page.goto(server.url);
        await page.until(`document.querySelector("[data-needs]")`);
        if (process.platform === "darwin") {
          expect(await bar(page)).toBe(
            "Projects and versions need Apple's command line tools, which aren't on this Mac.",
          );
          await page.click("Install them");
          await page.until(
            `document.querySelector("[data-needs]").innerText === "Apple's installer is open on this Mac. This goes away when it's done."`,
          );
          expect(opened).toBe(1);
          // The keyboard goes to what's said now, as the button it was on has gone.
          expect(await page.eval(`!!document.activeElement.closest("[data-needs]")`)).toBe(true);
        } else {
          expect(await bar(page)).toBe(
            "Projects and versions need a free program called Git, which isn't on this computer. Install it with your system's package manager, for example sudo apt install git.",
          );
        }
        await page.eval("window.same = true");
        symlinkSync(git, join(bin, "git"));
        await page.until(`!document.querySelector("[data-needs]")`, 10_000);
        expect(await page.eval("window.same")).toBe(true);
      } finally {
        process.env.PATH = PATH;
        await server.stop();
        await chrome.close();
      }
    }, 60_000);
  },
);
