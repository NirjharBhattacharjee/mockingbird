import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approve, changed, serveReview, type Verdict } from "../look/review.ts";
import { shoot, shots } from "../look/shoot.ts";
import { scan } from "./axe.ts";
import { buildPage, launch, removeDir } from "./browser.ts";

/**
 * The look review (`bun run look`), without GitHub: the page shot as built and with one colour
 * changed, then the review page answered. MOCKINGBIRD_SHOTS keeps a picture of it.
 */

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("look review", () => {
  const root = mkdtempSync(join(tmpdir(), "web-look-"));
  const [before, after, approved] = ["before", "after", "approved"].map((n) => join(root, n)) as [
    string,
    string,
    string,
  ];
  // One with a video, one with a dialog, one on a phone.
  const some = shots().filter((s) =>
    ["video-1440-light", "settings-1440-dark", "welcome-390-light"].includes(s.id),
  );

  beforeAll(async () => {
    const dist = buildPage();
    const other = join(root, "dist");
    cpSync(dist, other, { recursive: true });
    const css = readdirSync(other).find((f) => f.endsWith(".css")) as string;
    // Only the light look: two levels of one colour.
    writeFileSync(
      join(other, css),
      `${readFileSync(join(other, css), "utf8")}\n@media (prefers-color-scheme: light) { #message { background: rgb(1 2 3) !important } }`,
    );
    // The same page on a computer that takes a second to load its video.
    const slow = join(root, "slow");
    cpSync(dist, slow, { recursive: true });
    const late = `<script>
      const set = Element.prototype.setAttribute;
      HTMLVideoElement.prototype.setAttribute = function (name, to) {
        if (name !== "src") return set.call(this, name, to);
        set.call(this, name, URL.createObjectURL(new MediaSource())); // nothing comes from it
        setTimeout(() => set.call(this, name, to), 1000);
      };
    </script>`;
    const html = join(slow, "index.html");
    writeFileSync(html, readFileSync(html, "utf8").replace("<head>", `<head>${late}`));
    const failed = await Promise.all([
      shoot(dist, before, { hands: 1, only: some }),
      shoot(other, after, { hands: 1, only: some }),
      shoot(slow, join(root, "again"), { hands: 1, only: some }),
    ]);
    expect(failed.map((f) => [...f])).toEqual([[], [], []]);
  }, 60_000);
  afterAll(() => removeDir(root));

  test("the same page has no changes, and a changed one only where it changed", async () => {
    expect(await changed(before, join(root, "again"), approved, some)).toEqual([]);
    const found = await changed(before, after, approved, some);
    expect(found.map((s) => s.id)).toContain("video-1440-light");
    expect(found.map((s) => s.id)).not.toContain("settings-1440-dark");
  }, 30_000);

  test("an approved screen isn't asked about again until it or what it was changes", async () => {
    const kept = join(root, "kept");
    const id = "video-1440-light";
    approve(id, before, after, kept);
    const ids = async (b: string, a: string) =>
      (await changed(b, a, kept, some)).map((s) => s.id).includes(id);
    expect(await ids(before, after)).toBe(false);
    expect(await ids(after, before)).toBe(true);
  }, 30_000);

  test("a screen that wasn't there before is new", async () => {
    const none = join(root, "none");
    mkdirSync(none, { recursive: true });
    const found = await changed(none, after, approved, some.slice(0, 1));
    expect(found).toMatchObject([{ fresh: true, boxes: [] }]);
  });

  test("each screen gets an answer, a rejection needs its reason, and a failed send can be tried again", async () => {
    const screens = (await changed(join(root, "none"), after, approved, some)).slice(0, 2);
    const [first] = await changed(before, after, approved, some);
    if (first) screens[0] = first;
    const sent: Verdict[][] = [];
    const review = serveReview({
      title: "#7 A new look",
      screens,
      before,
      after,
      done: async (v) => {
        sent.push(v);
        if (sent.length === 1) throw new Error("The PR has a newer commit.");
      },
    });
    const chrome = await launch();
    try {
      expect((await fetch(new URL("/screens", review.url))).status).toBe(403);
      const page = await chrome.open("about:blank");
      page.expectError(/^500 from .*\/send/);
      await page.view({ width: 1440, height: 900 });
      await page.goto(review.url);
      const said = `document.querySelector("#said").textContent`;
      await page.until(`${said} === "2 left"`);
      await page.until(`[...document.images].every((i) => i.naturalWidth)`);
      expect(await page.eval<number>(`document.querySelectorAll(".pic").length`)).toBe(2);
      expect(await scan(page)).toEqual([]);
      if (process.env.MOCKINGBIRD_SHOTS)
        await page.shot(join(process.env.MOCKINGBIRD_SHOTS, "look-review.png"));
      await page.click("Slider");
      expect(await page.eval<number>(`document.querySelectorAll(".slide").length`)).toBe(1);

      await page.click("Reject");
      expect(await page.eval<string>(said)).toBe("Say what's wrong with it first.");
      await page.type("#note", "Too dark");
      await page.click("Reject");
      await page.until(`${said} === "1 left"`);
      expect(await page.eval<boolean>(`document.querySelector("#send").disabled`)).toBe(true);
      // The answers so far are kept over a reload.
      await page.goto(review.url);
      await page.until(`${said} === "1 left"`);
      await page.eval(`document.querySelectorAll("nav button")[1].click()`);
      await page.click("Approve");
      await page.click("Send");
      await page.until(`${said} === "The PR has a newer commit."`);
      await page.click("Send");
      await page.until(`document.querySelector("#done")`);
      const verdicts = await review.finished;
      expect(verdicts).toEqual([
        { id: screens[0]?.id ?? "", ok: false, note: "Too dark" },
        { id: screens[1]?.id ?? "", ok: true, note: "" },
      ]);
    } finally {
      await chrome.close();
      await review.server.stop(true);
    }
  }, 60_000);
});
