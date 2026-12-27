import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { initProject, keep, keeping, newThread, saveVersion } from "../src/index.ts";

/** A thread's clip that its edit names in another spelling than the disk has (#1076). */

setDefaultTimeout(20_000);

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Whether this disk takes `file` and `edit`, two spellings, for one name. */
function oneName(file: string, spelled: string): boolean {
  const root = mkdtempSync(join(tmpdir(), "mb-keep-case-disk-"));
  dirs.push(root);
  writeFileSync(join(root, file), "x");
  return existsSync(join(root, spelled));
}

const read = (path: string) => readFileSync(path, "utf8");

describe.each([
  ["letter case", "R.mp4", "r.MP4"],
  ["a folder's letter case", "Cuts/R.mp4", "cuts/r.mp4"],
  ["accents written apart in the edit", "caf\u00e9.mp4", "cafe\u0301.mp4"],
  ["accents written as one in the edit", "cafe\u0301.mp4", "caf\u00e9.mp4"],
  ["accents and letter case", "caf\u00e9.mp4", "CAFE\u0301.mp4"],
])("a clip named in other %s", (_name, file, spelled) => {
  test.skipIf(!oneName(file.replace("/", "-"), spelled.replace("/", "-")))(
    "is kept under a name of its own when the project has another by that name",
    () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-keep-case-")));
      dirs.push(root);
      const dir = join(root, "Shots");
      mkdirSync(dir);
      const project = join(dir, "project.json");
      edit(project, [{ op: "add", type: "text", text: "s", from: 0, to: 1 }]);
      initProject(dir);
      saveVersion(dir);
      const t = newThread(dir, "one", join(root, "threads"));
      for (const [top, text] of [
        [t, "thread"],
        [dir, "project"],
      ] as const) {
        mkdirSync(dirname(join(top, file)), { recursive: true });
        writeFileSync(join(top, file), text);
      }
      edit(join(t, "project.json"), [{ op: "add", type: "insert", path: spelled, from: 0, to: 1 }]);
      // A word fixed in it follows the new name.
      const mine = JSON.parse(read(join(t, "project.json")));
      mine.words = [{ path: spelled, at: 0, word: "mockingbird" }];
      writeFileSync(join(t, "project.json"), JSON.stringify(mine));
      expect(keeping(t).keeping.canKeep).toBe(true);
      keep(t, "Mine");
      const kept = JSON.parse(read(project));
      const { path } = kept.inserts[0];
      expect(kept.words[0].path).toBe(path);
      expect(path.toLowerCase()).not.toBe(spelled.toLowerCase());
      expect(read(join(dir, path))).toBe("thread");
      expect(read(join(dir, file))).toBe("project");
    },
  );
});
