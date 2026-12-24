import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installStatus, printStatus } from "../src/install/status.ts";
import { tilde } from "../src/install/tilde.ts";
import { doctor } from "../src/setup.ts";

test("the home folder reads as ~, and only the home folder (#1123)", () => {
  const show = (line: string) => tilde(line, "/home/ann/", "linux");
  expect(show("/home/ann/.mockingbird/models")).toBe("~/.mockingbird/models");
  expect(show("not found at /home/ann/a.bin, or /home/ann: see")).toBe(
    "not found at ~/a.bin, or ~: see",
  );
  expect(show('X=/home/ann/a ("/home/ann/b")')).toBe('X=~/a ("~/b")');
  for (const other of [
    "/home/anna/a",
    "/home/ann.old/a",
    "/home/ann smith/a",
    "/mnt/home/ann/a",
    "/home/Ann/a",
  ]) {
    expect(show(other)).toBe(other);
  }
  // A command to run keeps a path that works there.
  expect(show("run `/home/ann/w --help` for /home/ann/w")).toBe("run `/home/ann/w --help` for ~/w");
  expect(tilde("/home/ann/a", "/", "linux")).toBe("/home/ann/a");
  expect(show("[/home/ann/x] </home/ann/x> a,/home/ann/x")).toBe("[~/x] <~/x> a,~/x");
  expect(show("[/home/ann] </home/ann> file:///home/ann/x -I/home/ann/x in /home/ann.")).toBe(
    "[~] <~> file://~/x -I~/x in ~.",
  );
  expect(tilde("\\\\?\\C:\\Users\\ann\\x", "C:\\Users\\ann", "win32")).toBe("\\\\?\\~\\x");
});

test("Windows takes either separator and any case, and a Mac any case", () => {
  const show = (line: string) => tilde(line, "C:\\Users\\Ann", "win32");
  expect(show("C:\\Users\\Ann\\.mockingbird")).toBe("~\\.mockingbird");
  expect(show("c:/users/ann/m.bin")).toBe("~/m.bin");
  expect(show("C:\\Users\\Anna\\m.bin")).toBe("C:\\Users\\Anna\\m.bin");
  expect(tilde("/users/ann/a", "/Users/Ann", "darwin")).toBe("~/a");
});

test.skipIf(process.platform === "win32")(
  "a home folder reached through a link is found both ways",
  () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mb-tilde-")));
    mkdirSync(join(dir, "real"));
    symlinkSync(join(dir, "real"), join(dir, "link"));
    const home = join(dir, "link");
    expect(tilde(`${home}/a ${dir}/real/b`, home)).toBe("~/a ~/b");
  },
);

const home = join(tmpdir(), "mb-ann");
const model = join(home, "models", "ggml.bin");

test("status prints the home folder as ~", () => {
  const lines: string[] = [];
  printStatus(
    {
      transcriptionModel: model,
      transcriptionModelError: null,
      vadModel: true,
      ffmpeg: true,
      ffmpegMissing: [],
      ffmpegTooOld: null,
      whisperServer: false,
      whisperServerError: `can't open ${join(home, "lib")}`,
      whisperServerPending: null,
      chrome: true,
      chromeMissing: [],
      dictionaryWords: 0,
      oldPlugin: null,
    },
    (line) => lines.push(line),
    home,
  );
  expect(lines.join("\n")).toContain(join("~", "models", "ggml.bin"));
  expect(lines.join("\n")).not.toContain(home);
});

// What an older Linux says when whisper-server needs a newer glibc (#223): it
// opens a quote with a backtick and closes it with an apostrophe.
test.skipIf(process.platform === "win32")("glibc's quote hides no path", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-glibc-"));
  const server = join(dir, "whisper-server");
  const said = `version \\\`GLIBC_2.34' not found (required by ${server})`;
  writeFileSync(server, `#!/bin/sh\necho "${said}" >&2\nexit 1\n`, { mode: 0o755 });
  const env = { MOCKINGBIRD_WHISPER_SERVER: server, CLAUDE_CONFIG_DIR: dir };
  const status: string[] = [];
  const found = await installStatus(
    () => 0,
    dir,
    () => null,
    env,
  );
  printStatus(found, (line) => status.push(line), dir);
  const doctored: string[] = [];
  doctor([], { home: dir, mbHome: dir, env, which: () => null, log: (l) => doctored.push(l) });
  for (const out of [status.join("\n"), doctored.join("\n")]) {
    expect(out).toContain("(required by ~/whisper-server)");
    expect(out).not.toContain(`by ${dir}`);
  }
});

test("doctor prints the home folder as ~, and keeps it whole in --json", () => {
  const known = {
    checks: [
      { name: "speech model", ok: false, needed: true, detail: model, fix: `move ${model} aside` },
    ],
    agents: [],
  };
  const run = (args: string[]) => {
    const lines: string[] = [];
    doctor(args, { home, which: () => null, log: (line) => lines.push(line) }, known);
    return lines.join("\n");
  };
  expect(run([])).not.toContain(home);
  expect(run([])).toContain(`move ${join("~", "models", "ggml.bin")} aside`);
  expect(JSON.parse(run(["--json"])).checks[0].detail).toBe(model);
});
