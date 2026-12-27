import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";

// Checked, and thrown, before any file is read, so no source or project has to exist (#360).
const render = mcpTools(
  async () => ({}),
  () => {},
).find((t) => t.name === "render") as { run: (a: Record<string, unknown>) => Promise<string> };

test("a project render names the arguments it would ignore", () => {
  expect(() =>
    render.run({ project: "/p.json", clips: [{ from: 0, to: 1 }], vertical: true, out: "/o.mp4" }),
  ).toThrow("drop `clips`, `vertical`.");
});

test("a project render takes `captions`, drawn in place of its own (#635)", async () => {
  // Past the argument check: it's the missing project that stops it.
  await expect(render.run({ project: "/nowhere/p.json", captions: "" })).rejects.toThrow(
    "No project at",
  );
});

test("a `captions` that isn't SRT text is refused, not drawn as its name", () => {
  expect(() => render.run({ project: "/p.json", captions: true })).toThrow(
    "`captions` must be SRT text; got true",
  );
  expect(() => render.run({ path: "/a.mp4", clips: [], captions: {} })).toThrow(
    "`captions` must be SRT text; got {}",
  );
});

// The sound alone has no picture to draw them on, so they mustn't end up beside it either.
test.skipIf(!Bun.which("ffmpeg"))("a sound-only project render ignores `captions`", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-sound-"));
  try {
    const clip = join(dir, "a.mp4");
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi"],
      ...["-i", "testsrc=size=128x96:duration=1", "-f", "lavfi", "-i", "sine=duration=1"],
      ...["-pix_fmt", "yuv420p", clip],
    ]);
    expect(made.exitCode).toBe(0);
    const project = join(dir, "project.json");
    edit(project, [{ op: "add", type: "clip", path: "a.mp4", from: 0, to: 1 }]);
    const said = await render.run({
      project,
      soundOnly: true,
      captions: "1\n00:00:00,000 --> 00:00:01,000\nhello",
    });
    expect(said).not.toContain("captions");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a clip with no `from` or `to` says which", () => {
  expect(() => render.run({ path: "/a.mp4", clips: [{ from: 0, to: 1 }, { to: 2 }] })).toThrow(
    "clips[1] has no `from`: give it in seconds",
  );
  expect(() => render.run({ path: "/a.mp4", clips: [{ from: 0 }] })).toThrow(
    "clips[0] has no `to`: give it in seconds",
  );
});

const run = (name: string, a: Record<string, unknown>) => {
  const tools = mcpTools(
    async () => ({}),
    () => {},
  ) as unknown as { name: string; run: (a: Record<string, unknown>) => Promise<string> }[];
  return (async () => tools.find((t) => t.name === name)?.run(a))();
};

test("an `out` named like a preview is refused unless it is one (#426)", async () => {
  const why = "is named like a preview (-draft-N)";
  await expect(run("render", { project: "/p.json", out: "/v/launch-draft-2.mp4" })).rejects.toThrow(
    why,
  );
  await expect(
    run("render", { path: "/a.mp4", clips: [], out: "/v/a-DRAFT-1.mov" }),
  ).rejects.toThrow(why);
  // A draft may be named so: it's one.
  await expect(
    run("render", { project: "/p.json", out: "/v/launch-draft-2.mp4", draft: true }),
  ).rejects.not.toThrow(why);
  await expect(
    run("screen_normalize", { path: "/a.mov", out: "/v/a-draft-3.mp4" }),
  ).rejects.toThrow(why);
  const page = join(mkdtempSync(join(tmpdir(), "mb-out-")), "page.html");
  writeFileSync(page, "<html></html>");
  await expect(
    run("motion", { script: page, duration: 1, out: "/v/x-draft-1.mp4" }),
  ).rejects.toThrow(why);
});

test("a video named like a matte is refused, a draft too: a thread wouldn't show it (#976)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-out-"));
  const page = join(dir, "page.html");
  writeFileSync(page, "<html></html>");
  const why = "is named like a matte (-matte.mp4)";
  const out = "/v/yoga-matte/yoga-matte.mp4";
  try {
    for (const [name, args] of [
      ["render", { project: "/p.json" }],
      ["render", { project: "/p.json", draft: true }],
      ["render", { path: "/a.mp4", clips: [] }],
      ["screen_normalize", { path: "/a.mov" }],
      ["motion", { script: page, duration: 1 }],
    ] as const) {
      await expect(run(name, { ...args, out })).rejects.toThrow(why);
    }
    // Only the file's own name counts, not its folder's.
    await expect(
      run("render", { project: "/nowhere/p.json", out: "/v/yoga-matte/yoga.mp4" }),
    ).rejects.toThrow("No project at");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
