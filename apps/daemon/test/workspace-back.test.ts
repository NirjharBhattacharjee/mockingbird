import { afterEach, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { saveVersion, walk } from "@mockingbird/versions";
import { lutPath, saveLut } from "../src/colour/library.ts";
import { aged, MP4 } from "./workspace-previews.test.ts";
import { CLIP, cleanup, setup } from "./workspace-setup.ts";

/** Whether the preview follows the files an edit plays, not only its project file (#1113). */

afterEach(cleanup);

const IN_PAGE = '<link rel="stylesheet" href="card.css"><img src="logo.png">';
/** What the edit's folder holds: an overlay page and what it shows, a LUT, and a page only a finished clip was drawn from. */
const FILES = {
  "card.html": IN_PAGE,
  "card.css": "p { color: red }",
  "logo.png": "one",
  "warm.cube": "one",
  "title.html": '<img src="old.png">',
  "old.png": "one",
};

/** A thread with a clip through a LUT and an overlay page, saved, and a preview newer than all of it. */
async function film() {
  const s = await setup({
    first: [
      {
        ...{ op: "add", type: "clip", path: CLIP, from: 0, to: 4 },
        effects: [{ name: "lut", file: "warm.cube" }],
      },
      { op: "add", type: "overlay", page: "card.html", clip: "c1", from: 0, to: 1 },
    ],
  });
  const at = (name: string) => join(dirname(s.file), name);
  for (const [name, text] of Object.entries(FILES)) writeFileSync(at(name), text);
  // The edit plays the clip drawn from it, not the page.
  writeFileSync(at("title-motion-1.mp4"), MP4);
  saveVersion(s.dir);
  const first = (await s.video()).versions[0]?.id;
  /** Everything is a minute old, and the preview half that. */
  const previewed = () => {
    for (const name of [CLIP, "project.json", ...Object.keys(FILES)]) {
      if (existsSync(at(name))) aged(at(name), 60_000);
    }
    writeFileSync(at("project-draft-1.mp4"), MP4);
    aged(at("project-draft-1.mp4"), 30_000);
  };
  const stale = async () =>
    (await s.video()).outputs.find((o) => o.name.endsWith("project-draft-1.mp4"))?.stale ?? false;
  const back = async (version = first) => {
    expect((await s.call(`/api/threads/${s.thread}/back`, { version })).status).toBe(200);
    await Bun.sleep(50); // a draft starts once the request is answered
    return s.engine.asked.map((a) => a.file);
  };
  return { ...s, at, previewed, stale, back };
}

test.each(["card.html", "card.css", "logo.png", "warm.cube"])(
  "going back to another %s makes a preview, and marks the old one until it's there",
  async (name) => {
    const { dir, file, at, previewed, stale, back } = await film();
    writeFileSync(at(name), `${FILES[name as keyof typeof FILES]} two`);
    saveVersion(dir);
    previewed();
    expect(await stale()).toBe(false);
    expect(await back()).toEqual([file]);
    expect(await stale()).toBe(true);
  },
);

test("going back to before a file the edit plays marks the preview too", async () => {
  const { dir, file, at, previewed, stale, back } = await film();
  // The first version's style sheet is lost from the edit, then written again: gone, it has no time to go by.
  rmSync(at("card.css"));
  saveVersion(dir);
  const without = walk(dir)[0]?.id;
  writeFileSync(at("card.css"), FILES["card.css"]);
  saveVersion(dir);
  previewed();
  expect(await back(without)).toEqual([file]);
  expect(await stale()).toBe(true);
});

test("going back that changes nothing the edit plays makes no preview", async () => {
  const { dir, at, previewed, stale, back } = await film();
  writeFileSync(at("title.html"), '<img src="old.png"> two');
  writeFileSync(at("notes.css"), "p {}");
  saveVersion(dir);
  previewed();
  expect(await back()).toEqual([]);
  expect(await stale()).toBe(false);
  expect(existsSync(at("notes.css"))).toBe(false); // it did go back
});

test("a file the edit plays that's changed by hand marks the preview", async () => {
  const { at, previewed, stale } = await film();
  previewed();
  writeFileSync(at("old.png"), "two"); // only the finished clip's page shows it
  expect(await stale()).toBe(false);
  // A camera whose clock is ahead isn't a change to come.
  aged(at("warm.cube"), -3_600_000);
  expect(await stale()).toBe(false);
  writeFileSync(at("logo.png"), "two");
  expect(await stale()).toBe(true);
});

test("a library LUT replaced marks the preview of a video whose grade uses it, and no other (#1219)", async () => {
  const { file, previewed, stale } = await film();
  const luts = ["used", "unused"];
  for (const name of luts) saveLut(name, "one");
  edit(file, [{ op: "set", id: "c1", effects: [{ name: "grade", lut: "used" }] }]);
  previewed();
  for (const name of luts) aged(lutPath(name), 60_000);
  expect(await stale()).toBe(false);
  saveLut("unused", "two");
  expect(await stale()).toBe(false);
  saveLut("used", "two");
  expect(await stale()).toBe(true);
});
