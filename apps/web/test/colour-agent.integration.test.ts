import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../../../packages/agents/src/index.ts";
import { edit } from "../../../packages/timeline/src/index.ts";
import { buildPage, dockShows, launch, removeDir, SETTLED, saveGrade } from "./browser.ts";
import { ffmpeg } from "./pixels.ts";

/**
 * An agent grading on the real workspace server while the grading pages are open: each step it
 * finishes shows in the controls and the picture with its turn still going, the controls wait for
 * it, what it changed can be held against what was there while it waits on an answer, and once it's done a person carries on from its grade.
 */

const root = mkdtempSync(join(tmpdir(), "web-colour-agent-"));
const home = join(root, "home");
const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };
const projectFile = () => {
  const [f] = new Bun.Glob("**/videos/*/project.json").scanSync(join(home, "threads"));
  if (!f) throw new Error("the thread has no project file");
  return join(home, "threads", f);
};
const gradeSaved = async () => (await Bun.file(projectFile()).json()).clips[0].effects?.[0];

/** "Grade it" grades in two steps, and asks before each next one, which holds the turn there. */
const script: Script = function* (turn, _n, answers) {
  const step = function* (id: string, grade: object) {
    yield { type: "tool", id, name: "edit", state: "running", input: { ops: [] } } as const;
    edit(projectFile(), [{ op: "set", id: "c1", effects: [{ name: "grade", ...grade }] }]);
    yield { type: "tool", id, name: "edit", state: "done", output: "1 clip, 4.0s" } as const;
  };
  if (turn.text === "Add the clip") {
    const footage = join(root, "projects", "Agent footage", "footage");
    mkdirSync(footage, { recursive: true });
    ffmpeg(
      ...["-f", "lavfi", "-i", "smptehdbars=size=1280x720:rate=30:duration=4"],
      ...["-pix_fmt", "yuv420p", join(footage, "bars.mp4")],
    );
    edit(projectFile(), [
      { op: "add", type: "clip", path: "../../footage/bars.mp4", from: 0, to: 4 },
    ]);
    yield { type: "tool", id: "u0", name: "edit", state: "done", output: "1 clip, 4.0s" };
  }
  if (turn.text === "Grade it") {
    yield* step("u1", { gainR: 1.2, gainB: 0.9 });
    yield { type: "question", id: "q1", title: "Go on?", tool: "edit", input: {} };
    yield* step("u2", { gainR: 1.2, gainB: 0.9, curve: "0/0 0.5/0.6 1/1" });
    yield { type: "question", id: "q2", title: "Finish?", tool: "edit", input: {} };
  }
  yield { type: "text", id: `t${answers.length}`, delta: `Done: ${turn.text}` };
};

const STATUS = `(document.querySelector("#dock [role=status]")?.textContent ?? "")`;
const PICTURE = `document.querySelector('img[data-graded="after"]')?.src`;

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("an agent grading with Colour open", () => {
  beforeAll(() => {
    mkdirSync(home, { recursive: true });
    const real = saved.home ?? join(homedir(), ".mockingbird");
    for (const d of ["bin", "models", "fonts"]) {
      if (existsSync(join(real, d))) symlinkSync(join(real, d), join(home, d));
    }
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_PROJECTS = join(root, "projects");
  });
  afterAll(() => {
    for (const [k, v] of [
      ["MOCKINGBIRD_HOME", saved.home],
      ["MOCKINGBIRD_PROJECTS", saved.projects],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return removeDir(root);
  });

  test("each step shows while it works, then a person carries on from it", async () => {
    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const { scripted } = await import("../../../packages/agents/src/index.ts");
    const server = await startServer({ home, agents: [scripted(script)], page: buildPage() });
    const chrome = await launch();
    try {
      const page = await chrome.open("about:blank");
      await page.view({ width: 1600, height: 1000, dark: true });
      await page.goto(server.url);
      await page.until(`document.documentElement.dataset.ready === "true"`);
      await page.click("New project");
      await page.type('[role="dialog"] input', "Agent footage");
      await page.click("Create", '[role="dialog"] button');
      await page.until(`document.querySelector("#message")`);
      await page.type("#message", "Add the clip");
      await page.click("Send");
      await page.until(`document.body.innerText.includes("Done: Add the clip")`, 30_000);
      await dockShows(page, "Hex");
      await page.until(PICTURE, 20_000);
      const plain = await page.eval<string>(PICTURE);

      await page.type("#message", "Grade it");
      await page.click("Send");
      const gain = `document.querySelector('[data-wheel="gain"]')`;
      await page.until(`${gain}?.getAttribute("aria-valuetext").startsWith("R 1.2,")`, 10_000);
      // The turn is still going: the picture has changed, and the hexagon can't be moved.
      expect(await page.eval<string>(STATUS)).toContain("The agent is working");
      await page.until(`${PICTURE} && ${PICTURE} !== ${JSON.stringify(plain)}`, 10_000);
      expect(await page.eval<string>(`${gain}.getAttribute("aria-disabled")`)).toBe("true");

      // It has stopped to ask: a person can look at what it did, against what was there, first.
      const button = `[...document.querySelectorAll("[data-agent-changes] button")].find((b) => b.innerText === "Before the agent")`;
      await page.until(`${button} && !${button}.disabled`, 10_000);
      const at = await page.eval<{ x: number; y: number }>(
        `(() => { const b = ${button}.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`,
      );
      await page.mouse("move", at.x, at.y);
      await page.mouse("down", at.x, at.y);
      await page.until(`document.body.innerText.includes("Before the agent ·")`);
      await page.mouse("up", at.x, at.y);
      await page.until(`!document.body.innerText.includes("Before the agent ·")`);

      await page.click("Curves", '#dock-panel [role="tab"]');
      await page.click("Allow");
      const points = `document.querySelector('[aria-label="Luma curve points"]')?.value`;
      await page.until(`${points}?.includes("0.5/0.6")`, 10_000);
      expect(await page.eval<string>(STATUS)).toContain("The agent is working");

      await page.click("Allow");
      await page.until(`document.body.innerText.includes("Done: Grade it")`, 30_000);
      await page.until(SETTLED, 10_000);
      await page.click("Basic", '#dock-panel [role="tab"]');
      await page.click("Warm film", "#dock-panel button:not(:disabled)");
      await saveGrade(page);
      await page.until(SETTLED, 20_000);
      expect(await gradeSaved()).toMatchObject({
        ...{ gainR: 1.2, gainB: 0.9, curve: "0/0 0.5/0.6 1/1", look: "warm-film" },
      });
    } finally {
      await chrome.close();
      await server.stop();
    }
  }, 120_000);
});
