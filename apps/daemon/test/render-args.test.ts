import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("a clip with no `from` or `to` says which", () => {
  expect(() => render.run({ path: "/a.mp4", clips: [{ from: 0, to: 1 }, { to: 2 }] })).toThrow(
    "clips[1] has no `from`: give it in seconds",
  );
  expect(() => render.run({ path: "/a.mp4", clips: [{ from: 0 }] })).toThrow(
    "clips[0] has no `to`: give it in seconds",
  );
});

test("an `out` named like a preview is refused unless it is one (#426)", async () => {
  const tools = mcpTools(
    async () => ({}),
    () => {},
  ) as unknown as { name: string; run: (a: Record<string, unknown>) => Promise<string> }[];
  const run = (name: string, a: Record<string, unknown>) =>
    (async () => tools.find((t) => t.name === name)?.run(a))();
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
