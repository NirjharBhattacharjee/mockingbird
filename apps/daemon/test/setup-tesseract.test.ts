import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG_NEEDS } from "../src/install/probes.ts";
import { screenPrivacy } from "../src/screen/inspection/privacy.ts";
import { doctor, setup } from "../src/setup.ts";
import type { SetupDeps } from "../src/setup-checks.ts";

const dirs: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-tesseract-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ffmpegLists = [...FFMPEG_NEEDS.encoders, ...FFMPEG_NEEDS.filters]
  .map((n) => ` V..... ${n}  something`)
  .join("\n");
const mac = { platform: "darwin", arch: "arm64" };
// A folder no host has, so whether this machine has Homebrew can't leak in.
const bin = "/mb-test-nowhere/bin";

/** A home with the `mockingbird` command in place, ffmpeg and whisper-server found, and `tools` besides. */
function scenario(tools: string[], over: Partial<SetupDeps> = {}) {
  const home = temp();
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  writeFileSync(join(home, ".local/bin/mockingbird"), "");
  const have = new Set(["ffmpeg", "whisper-server", ...tools]);
  const logs: string[] = [];
  const ran: string[] = [];
  const asked: string[] = [];
  const deps: SetupDeps = {
    ...mac,
    home,
    mbHome: join(home, ".mockingbird"),
    env: {},
    // Resolves a bare name or a full path in `bin`, as the real `which` does.
    which: (n) => {
      const name = n.startsWith(`${bin}/`) ? n.slice(bin.length + 1) : n;
      return have.has(name) ? `${bin}/${name}` : null;
    },
    run: (argv) => {
      ran.push(argv.join(" "));
      return { code: 0, out: argv[0] === "ffmpeg" ? ffmpegLists : "" };
    },
    // No to everything but the tesseract question, which `answer` decides.
    ask: (q) => {
      asked.push(q);
      return q.includes("tesseract") ? answer.current : false;
    },
    pull: async () => 0,
    pullChrome: async () => 0,
    log: (l) => logs.push(l),
    ...over,
  };
  const answer = { current: false };
  return { deps, logs, ran, asked, answer };
}

describe("doctor and tesseract (#319)", () => {
  test("a missing tesseract is optional: a `!` with the fix, and the exit code is the same", () => {
    const missing = scenario(["brew"]);
    const present = scenario(["brew", "tesseract"]);
    const out: string[] = [];
    const codeMissing = doctor([], { ...missing.deps, log: (l) => out.push(l) });
    const codePresent = doctor([], present.deps);
    expect(codeMissing).toBe(codePresent);
    const line = out.findIndex((l) => l.startsWith("! tesseract"));
    expect(line).toBeGreaterThan(-1);
    expect(out[line]).toContain("screen_privacy can't read text on screen");
    expect(out[line + 1]).toContain("fix: `brew install tesseract`");
    expect(out.some((l) => l.startsWith("✗ tesseract"))).toBe(false);
  });

  test("--json carries it as not needed", () => {
    const s = scenario(["brew"]);
    const out: string[] = [];
    doctor(["--json"], { ...s.deps, log: (l) => out.push(l) });
    const found = JSON.parse(out.join("\n")).checks.find(
      (c: { name: string }) => c.name === "tesseract",
    );
    expect(found).toMatchObject({ needed: false, ok: false });
    expect(found.fix).toContain("brew install tesseract");
  });

  test("without Homebrew the fix names the system's package manager", () => {
    const s = scenario([]);
    const out: string[] = [];
    doctor([], { ...s.deps, log: (l) => out.push(l) });
    expect(out.join("\n")).toContain("install tesseract with your system's package manager");
  });
});

describe("setup and tesseract (#319)", () => {
  test("asks its own question, and a no installs nothing", async () => {
    const s = scenario(["brew"]);
    await setup([], s.deps);
    expect(s.asked.filter((q) => q.includes("tesseract"))).toEqual([
      "Install tesseract with Homebrew, so screen_privacy can read text on screen? [y/N]",
    ]);
    expect(s.ran).not.toContain("brew install tesseract");
    expect(s.logs.join("\n")).toContain("Skipped tesseract");
  });

  test("a yes runs `brew install tesseract` once", async () => {
    const s = scenario(["brew"]);
    s.answer.current = true;
    await setup([], s.deps);
    expect(s.ran.filter((c) => c === "brew install tesseract")).toHaveLength(1);
  });

  test("--yes installs it without asking", async () => {
    const s = scenario(["brew"]);
    const asked: string[] = [];
    await setup(["--yes"], {
      ...s.deps,
      ask: (q) => {
        asked.push(q);
        return false;
      },
    });
    expect(s.ran.filter((c) => c === "brew install tesseract")).toHaveLength(1);
    expect(asked).toEqual([]);
  });

  test("a failed install is logged and the exit code is the same as a no", async () => {
    const declined = scenario(["brew"]);
    const failed = scenario(["brew"]);
    failed.answer.current = true;
    const run = failed.deps.run;
    failed.deps.run = (argv) =>
      argv.join(" ") === "brew install tesseract"
        ? { code: 1, out: "Error: no bottle" }
        : (run?.(argv) ?? { code: 0, out: "" });
    const codeDeclined = await setup([], declined.deps);
    const codeFailed = await setup([], failed.deps);
    expect(codeFailed).toBe(codeDeclined);
    expect(failed.logs.join("\n")).toContain("brew install tesseract failed: Error: no bottle");
  });

  test("without Homebrew it runs nothing and says how once", async () => {
    const s = scenario([]);
    s.answer.current = true;
    await setup([], s.deps);
    expect(s.ran.some((c) => c.includes("tesseract"))).toBe(false);
    expect(s.logs.filter((l) => l.startsWith("tesseract (optional"))).toHaveLength(1);
    expect(s.asked.some((q) => q.includes("tesseract"))).toBe(false);
  });

  test("an installed tesseract isn't asked about", async () => {
    const s = scenario(["brew", "tesseract"]);
    await setup([], s.deps);
    expect(s.asked.some((q) => q.includes("tesseract"))).toBe(false);
  });
});

test("screen_privacy's error names the install command and `mockingbird setup` (#319)", async () => {
  const path = process.env.PATH;
  process.env.PATH = temp();
  try {
    const error = await screenPrivacy({ path: join(temp(), "x.mp4") }).then(
      () => "",
      (e: Error) => e.message,
    );
    expect(error).toContain("locally installed tesseract");
    expect(error).toContain("`brew install tesseract`");
    expect(error).toContain("`mockingbird setup`");
  } finally {
    process.env.PATH = path;
  }
});
