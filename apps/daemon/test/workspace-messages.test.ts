import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptProject } from "../src/workspace/adopt.ts";
import { createProjectAsync, workspaceDb } from "../src/workspace/projects.ts";
import { sentence, UNREADABLE_FOLDER } from "../src/workspace/refuse.ts";

/** Errors whose cause the user can mend are named, with no path or system words (#1109). */

let root: string;
/** Every database a test opened: closed even when a check failed, so Windows can remove its folder. */
const open: { close(): void }[] = [];
const db = () => {
  const ws = workspaceDb(join(root, "home"));
  open.push(ws);
  return ws;
};
let logged: ReturnType<typeof spyOn>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mb-messages-"));
  logged = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  for (const ws of open.splice(0)) ws.close();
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
  const ws = db();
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
    const ws = db();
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

// Windows ignores these modes, and root reads through them.
const unix = process.platform !== "win32" && process.getuid?.() !== 0;

// A process of its own, whose home is ours: the real Desktop and Documents are never touched.
test.skipIf(!unix)("a shared folder is refused before it's listed", () => {
  const real = ["Desktop", "Documents", "Downloads"].map((name) => join(root, name));
  for (const folder of real) mkdirSync(folder);
  const link = join(root, "link");
  symlinkSync(join(root, "Desktop"), link);
  const folders = [
    ...real,
    link,
    `${link}/`,
    `${join(root, "Desktop")}/.`,
    // A Mac finds a folder however its letters are cased.
    ...(process.platform === "darwin"
      ? [join(root, "desktop"), `${join(root, "DOCUMENTS")}/`]
      : []),
  ];
  // Searched but not read, so one that's listed before it's refused says another sentence.
  for (const folder of real) chmodSync(folder, 0o100);
  const src = join(import.meta.dir, "../src/workspace");
  const script = `
    import { adoptProject } from ${JSON.stringify(join(src, "adopt.ts"))};
    import { workspaceDb } from ${JSON.stringify(join(src, "projects.ts"))};
    const ws = workspaceDb(${JSON.stringify(join(root, "home"))});
    for (const folder of ${JSON.stringify(folders)}) {
      try { adoptProject(ws, folder); } catch (e) { console.log(e.message); }
    }
    ws.close();`;
  try {
    const run = Bun.spawnSync([process.execPath, "-e", script], {
      env: { ...process.env, HOME: root },
    });
    expect(run.stdout.toString().trim().split("\n")).toEqual(
      folders.map((f) => `${f} holds more than one thing. Make a folder in it for the project.`),
    );
  } finally {
    for (const folder of real) chmodSync(folder, 0o700);
  }
});

test.skipIf(!unix)("a folder inside it that can't be read is named", async () => {
  const ws = db();
  const folder = join(root, "edit");
  const inner = join(folder, "videos");
  mkdirSync(inner, { recursive: true });
  chmodSync(inner, 0o000);
  try {
    const said = sentence(await thrown(() => adoptProject(ws, folder)));
    expect(said).toStartWith("The videos folder inside it can't be read.");
  } finally {
    chmodSync(inner, 0o700);
  }
});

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
