import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Call } from "../src/mcp/types.ts";

/** `render` says how far it is (#567), and a long clip renders in pieces an edit can reuse. */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("render progress (integration)", () => {
  let dir = "";
  let src = "";
  const saved = process.env.MOCKINGBIRD_HOME;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-progress-"));
    // A home of its own, so the segment cache starts empty and no real one is touched.
    process.env.MOCKINGBIRD_HOME = join(dir, "home");
    src = join(dir, "long.mp4");
    const made = Bun.spawnSync([
      ...["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi"],
      ...["-i", "testsrc2=size=640x360:rate=25:duration=30", "-f", "lavfi"],
      ...["-i", "sine=duration=30", "-pix_fmt", "yuv420p", "-shortest", src],
    ]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
    else process.env.MOCKINGBIRD_HOME = saved;
    rmSync(dir, { recursive: true, force: true });
  });

  const render = () =>
    mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "render") as {
      run: (a: Record<string, unknown>, call?: Call) => Promise<string>;
    };
  const heard = () => {
    const seen: [number, number][] = [];
    return { seen, call: { progress: (done: number, total: number) => seen.push([done, total]) } };
  };

  test("a cut out of a video reports its encoding as it goes", async () => {
    const { seen, call } = heard();
    // A draft, so it's encoded: a plain cut would be copied.
    await render().run({ path: src, clips: [{ from: 0, to: 20 }], draft: true }, call);
    // ffmpeg reports twice a second, and at its end.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(([d, t]) => t === 1 && d >= 0 && d <= 0.9)).toBe(true);
    expect(seen.at(-1)?.[0]).toBeGreaterThan(0.6);
  });

  test("a project's draft reports progress, and a trim re-renders one 10 s piece", async () => {
    const file = join(dir, "v", "project.json");
    edit(file, [{ op: "add", type: "clip", id: "c1", path: src, from: 0, to: 30 }]);
    const { seen, call } = heard();
    const first = await render().run({ project: file, draft: true }, call);
    expect(first).toContain("0 of 3 segments reused");
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)?.[0]).toBeGreaterThan(0.6);
    edit(file, [{ op: "trim", id: "c1", to: 28 }]);
    const again = await render().run({ project: file, draft: true });
    expect(again).toContain("2 of 3 segments reused");
  });
});
