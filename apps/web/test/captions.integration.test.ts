import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allText,
  buildPage,
  GIT_WORDS,
  launch,
  removeDir,
  sideShows,
  versionsIn,
} from "./browser.ts";
import { shot } from "./serve.ts";

/**
 * Fixing a misheard caption word by hand (#408), in the pinned headless
 * Chrome on the real server with the scripted agent. The engine is a
 * stand-in that keeps the words of bench/fixtures/hello.wav as Whisper's
 * base.en heard them, so nothing waits on Whisper. With MOCKINGBIRD_SHOTS set
 * to a folder, it saves the captions selected before and after the fix.
 */

const root = mkdtempSync(join(tmpdir(), "web-captions-"));
afterAll(() => removeDir(root));

/** hello.wav's words, each word's middle where Whisper's base.en heard it, "Mockingbird" misheard. */
const HEARD = (
  [
    ["Umm,", 0.175],
    ["so", 0.658],
    ["hello", 0.935],
    ["world,", 1.307],
    ["this", 1.741],
    ["is", 1.92],
    ["a", 2.06],
    ["test", 2.245],
    ["of", 2.425],
    ["the", 2.545],
    ["Mocking", 2.875],
    ["dictation", 3.49],
    ["pipeline.", 4.15],
  ] as const
).map(([word, middle]) => ({ word: ` ${word}`, start: middle - 0.05, end: middle + 0.05 }));

const PANEL = `document.querySelector('#review-panel')`;
const CAPTIONS = `document.querySelector('section[aria-label="Captions"]')`;
const word = (w: string) => `${CAPTIONS}?.querySelector('[data-word="${w}"]')`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("caption words (integration)", () => {
  test("a misheard word is fixed from the captions, as a version of its own", async () => {
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const { edit, load, wordList } = await import("../../../packages/timeline/src/index.ts");
    const words = () => HEARD;
    const asked: string[] = [];
    let refuse = false;
    const server = await startServer({
      home: join(root, "home"),
      agents: [scripted()],
      page: buildPage(),
      draft: () => ({ done: Promise.resolve(), stop() {} }),
      ask: async ({ name, args }) => {
        asked.push(name);
        const file = args.project as string;
        if (name === "transcribe") return wordList(load(file).project, file, words);
        if (refuse) throw new Error("ops[0]: fix_word: no word is said 3.49s into c1");
        edit(file, args.ops as unknown[], words);
        return "saved";
      },
    });
    try {
      const chrome = await launch();
      try {
        const page = await chrome.open("about:blank");
        await page.view({ width: 1440, height: 900 });
        await page.goto(server.url);
        await page.until(`document.documentElement.dataset.ready === "true"`);
        await page.click("New project");
        await page.type('[role="dialog"] input', "Caption film");
        await page.click("Create", '[role="dialog"] button');
        await page.until(`document.body.innerText.includes("Nothing is on the timeline yet.")`);

        // The fixture as footage, and a captioned cut of it, as an agent's edit would leave them.
        const footage = join(root, "projects", "Caption film", "footage");
        mkdirSync(footage, { recursive: true });
        const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
        Bun.spawnSync([
          ...["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30"],
          ...["-i", hello, "-shortest", "-pix_fmt", "yuv420p", join(footage, "hello.mp4")],
        ]);
        const threads = join(root, "home", "threads");
        const [file] = new Bun.Glob("**/videos/*/project.json").scanSync(threads);
        edit(join(threads, file ?? ""), [
          { op: "add", type: "clip", path: "../../footage/hello.mp4", from: 0, to: 5 },
          { op: "set", captions: { perCue: 3 } },
        ]);
        await page.eval("window.old = true; location.reload()");
        await page.until(`!window.old && ${PANEL}?.querySelector('[data-row="Clips"] button')`);

        // Before: the captions selected show the words as heard, "Mockingbird" as "Mocking".
        await page.click("All rows", "#review-panel button");
        await page.until(`${PANEL}.querySelector('[data-row="Captions"] button')`);
        await page.eval(`${PANEL}.querySelector('[data-row="Captions"] button').click()`);
        await page.until(word("Mocking"));
        expect(await page.eval<string>(`${CAPTIONS}.innerText`)).toContain(
          "Umm, so hello world, this is a test of the Mocking dictation pipeline.",
        );
        await shot(page, "before");

        const versions = `${versionsIn(PANEL)}`;
        const before = await page.eval<number>(versions);
        await page.eval(`${word("Mocking")}.click()`);
        await page.until(`document.activeElement?.dataset.hand === "Fixed word"`);
        await page.eval(`document.activeElement.select()`);
        await page.text("Mockingbird");
        await page.key("Enter");

        // After: one version more, saying what changed, and the word fixed where it's said.
        await page.until(word("Mockingbird"));
        await page.until(`${versions} === ${before + 1}`);
        // The version's note is on the Review tab, where a person reads it.
        await sideShows(page, "Review");
        expect(await page.eval<string>(`${PANEL}.innerText`)).toContain(
          'A word in the captions now reads "Mockingbird"',
        );
        await sideShows(page, "Video");
        expect(asked).toEqual(["transcribe", "edit", "transcribe"]);
        expect(await page.eval<string>(`${CAPTIONS}.innerText`)).toContain(
          "a test of the Mockingbird dictation pipeline.",
        );
        await page.eval(`${word("Mockingbird")}.focus()`);
        await shot(page, "after");
        expect(await page.eval<string>(allText("document.body"))).not.toMatch(GIT_WORDS);

        // An input method's Enter picks its word: nothing is saved yet.
        const field = `document.querySelector('[data-hand="Fixed word"]')`;
        refuse = true;
        await page.eval(`${word("dictation")}.click()`);
        await page.until(`document.activeElement?.dataset.hand === "Fixed word"`);
        await page.eval(`document.activeElement.select()`);
        await page.text("diction");
        await page.eval(
          `${field}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }))`,
        );
        await Bun.sleep(300);
        expect(asked).toEqual(["transcribe", "edit", "transcribe"]);
        // A fix refused keeps what was typed, to try again.
        page.expectError(/^400 from .*\/edit$/);
        await page.key("Enter");
        await page.until(`document.body.innerText.includes("No word is said there any more.")`);
        expect(await page.eval<string>(`${field}?.value`)).toBe("diction");
        refuse = false;
        await page.eval(`${field}.focus()`);
        await page.key("Enter");
        await page.until(word("diction"));
        // Going back to a version closes the word open: its clip and time may name another word there.
        await page.eval(`${word("diction")}.click()`);
        await page.until(field);
        await page.click("History", "#review-panel button");
        await page.click("Go back to this", "#review-panel button");
        await page.click("Go back", '[role="dialog"] button:not([aria-label])');
        await page.until(word("dictation"));
        expect(await page.eval<boolean>(`!!${field}`)).toBe(false);

        // Captions a page draws (`draw: false`, #1322): the same words, and nothing about moving them.
        edit(join(threads, file ?? ""), [{ op: "set", captions: { perCue: 3, draw: false } }]);
        await page.eval("window.old = true; location.reload()");
        const row = `${PANEL}?.querySelector('[data-row="Captions"] button')`;
        await page.until(`!window.old && ${PANEL}?.querySelector('[data-row="Clips"] button')`);
        await page.eval(`${row} || ${PANEL}.querySelector('[data-rows]').click()`);
        await page.until(row);
        await page.eval(`${row}.click()`);
        await page.until(word("dictation"));
        expect(await page.eval<string>(`${CAPTIONS}.innerText`)).not.toContain("drag them");
        await page.eval(`${word("dictation")}.click()`);
        await page.until(`document.activeElement?.dataset.hand === "Fixed word"`);
        await page.eval(`document.activeElement.select()`);
        await page.text("diction");
        await page.key("Enter");
        await page.until(word("diction"));
      } finally {
        await chrome.close();
      }
    } finally {
      await server.stop();
    }
  }, 60_000);
});
