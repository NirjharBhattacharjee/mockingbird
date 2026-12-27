import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject } from "@mockingbird/versions";
import { overlays } from "../src/render/overlays.ts";

type Asked = { cues: unknown[]; folders: string[] };

/**
 * A page in a project's videos/, with a picture in assets/, and a Chrome that never starts:
 * `lay` draws it over `from` to `to`, saying it read what `read` says.
 */
async function inProject(
  run: (p: {
    lay: (words: string, read: object, more?: object) => Promise<string>;
    asked: Asked[];
    picture: string;
  }) => Promise<void>,
) {
  // As Chrome reports what a page read, links followed (macOS's temp folder is one).
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-page-reads-")));
  const [saved, chrome] = [process.env.MOCKINGBIRD_HOME, process.env.MOCKINGBIRD_CHROME];
  process.env.MOCKINGBIRD_HOME = join(dir, "home");
  process.env.MOCKINGBIRD_CHROME = process.execPath;
  try {
    const project = join(dir, "project");
    const video = join(project, "videos", "short");
    mkdirSync(video, { recursive: true });
    mkdirSync(join(project, "assets"));
    const picture = join(project, "assets", "logo.png");
    writeFileSync(picture, "one");
    const page = join(video, "captions.html");
    writeFileSync(page, "<body></body>");
    initProject(project);
    const asked: Asked[] = [];
    const lay = async (words: string, read: object, more: object = {}) => {
      const draw = async (options: object) => {
        asked.push(options as Asked);
        writeFileSync(String((options as { out: string }).out), "");
        return `${JSON.stringify({ read })}\n`;
      };
      const laid = await overlays(
        [{ path: page, from: 2, to: 4, ...more }],
        { size: "320x180", fps: 30 },
        () => {},
        undefined,
        draw,
        [
          { start: 0, end: 1, text: "before" },
          { start: 1.5, end: 2.5, text: "*over* the start" },
          { start: 3, end: 3.5, text: words },
          { start: 4, end: 5, text: "after" },
        ],
      );
      return laid.inserts[0]?.path ?? "";
    };
    await run({ lay, asked, picture });
  } finally {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    if (chrome === undefined) delete process.env.MOCKINGBIRD_CHROME;
    else process.env.MOCKINGBIRD_CHROME = chrome;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a page insert gets its stretch's cues, timed from its start, and the project's folders (#974)", () =>
  inProject(async ({ lay, asked, picture }) => {
    await lay("here", {});
    expect(asked[0]?.cues).toEqual([
      { start: 0, end: 0.5, text: "*over* the start" },
      { start: 1, end: 1.5, text: "here" },
    ]);
    expect(asked[0]?.folders).toEqual([join(picture, "..")]);
    // A trim hid its first second: the page's clock runs from there.
    await lay("here", {}, { trimmed: 1 });
    expect(asked[1]?.cues).toEqual([
      { start: 1, end: 1.5, text: "*over* the start" },
      { start: 2, end: 2.5, text: "here" },
    ]);
  }));

test("a fixed word draws again only the page that read the cues (#974)", () =>
  inProject(async ({ lay, asked }) => {
    const title = await lay("teh", { files: [], cues: false });
    expect(await lay("the", { files: [], cues: false })).toBe(title);
    expect(asked).toHaveLength(1);
  }).then(() =>
    inProject(async ({ lay, asked }) => {
      const read = { files: [], cues: true };
      const first = await lay("teh", read);
      expect(await lay("teh", read)).toBe(first);
      expect(asked).toHaveLength(1);
      const fixed = await lay("the", read);
      expect(fixed).not.toBe(first);
      expect(asked).toHaveLength(2);
      expect(await lay("the", read)).toBe(fixed);
      // Put back, it's the drawing made before.
      expect(await lay("teh", read)).toBe(first);
      expect(asked).toHaveLength(2);
    }),
  ));

test("a change to a library file a page read draws it again (#974)", () =>
  inProject(async ({ lay, asked, picture }) => {
    const read = { files: [picture, "/elsewhere/kit.js"], cues: false };
    const first = await lay("a", read);
    expect(await lay("b", read)).toBe(first);
    expect(asked).toHaveLength(1);
    writeFileSync(picture, "another");
    const second = await lay("b", read);
    expect(second).not.toBe(first);
    expect(await lay("b", read)).toBe(second);
    expect(asked).toHaveLength(2);
  }));
