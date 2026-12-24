import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptProject } from "../src/workspace/adopt.ts";
import { createProjectAsync, workspaceDb } from "../src/workspace/projects.ts";
import { sentence, UNREADABLE_FOLDER } from "../src/workspace/refuse.ts";

/** Errors whose cause the user can mend are named, with no path or system words (#1109). */

let root: string;
let logged: ReturnType<typeof spyOn>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mb-messages-"));
  logged = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

const thrown = async (run: () => unknown) => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("It didn't fail.");
};

test("a file where the projects folder should be is said so", async () => {
  const ws = workspaceDb(join(root, "home"));
  const file = join(root, "projects");
  writeFileSync(file, "x");
  for (const parent of [file, join(file, "under")]) {
    const said = sentence(await thrown(() => createProjectAsync(ws, "A", parent)));
    expect(said).toStartWith("A file is where a folder should be");
    expect(said).not.toContain(root);
  }
});

// Windows ignores these modes, and root reads through them.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a folder that can't be read is said so",
  async () => {
    const ws = workspaceDb(join(root, "home"));
    const folder = join(root, "locked");
    mkdirSync(folder);
    for (const mode of [0o000, 0o400, 0o100]) {
      chmodSync(folder, mode);
      try {
        expect(sentence(await thrown(() => adoptProject(ws, folder)))).toBe(UNREADABLE_FOLDER);
      } finally {
        chmodSync(folder, 0o700);
      }
    }
  },
);

test("a refused listing is the same on Windows (EPERM) as on a Mac (EACCES)", () => {
  for (const code of ["EPERM", "EACCES"]) {
    const error = Object.assign(new Error("no"), { code, syscall: "scandir", path: root });
    expect(sentence(error)).toBe(UNREADABLE_FOLDER);
  }
});

test("a missing ffmpeg or ffprobe is named", async () => {
  for (const program of ["ffmpeg", "ffprobe"]) {
    // An empty folder for a PATH: the program isn't found, whatever this computer has.
    const error = await thrown(() => Bun.spawn([program], { env: { PATH: root } }));
    expect(sentence(error)).toStartWith("ffmpeg is missing from this computer");
    expect(sentence(error)).toContain("`mockingbird doctor`");
  }
});
