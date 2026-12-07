import { expect, test } from "bun:test";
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

test("a clip with no `from` or `to` says which", () => {
  expect(() => render.run({ path: "/a.mp4", clips: [{ from: 0, to: 1 }, { to: 2 }] })).toThrow(
    "clips[1] has no `from`: give it in seconds",
  );
  expect(() => render.run({ path: "/a.mp4", clips: [{ from: 0 }] })).toThrow(
    "clips[0] has no `to`: give it in seconds",
  );
});
