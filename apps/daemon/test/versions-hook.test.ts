import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, versions } from "@mockingbird/versions";
import { mcpTools } from "../src/mcp/tools.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const edit = (args: Record<string, unknown>) => {
  const tool = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "edit");
  if (!tool) throw new Error("no edit tool");
  return tool.run(args) as Promise<string>;
};
const clip = { op: "add", type: "clip", path: "a.mp4", from: 0, to: 4 };

test("edit saves a version in a versioned project, one per call that changes it (#370)", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "mb-hook-")), "Video");
  dirs.push(join(dir, ".."));
  mkdirSync(dir);
  initProject(dir);
  const project = join(dir, "videos", "intro", "project.json");
  await edit({ project, ops: [clip] });
  await edit({ project, ops: [] }); // reading the outline isn't a version
  await edit({ project, ops: [{ op: "trim", id: "c1", to: 3 }] });
  expect(versions(dir).map((v) => v.title)).toEqual([
    "Clip 1 (a.mp4) trimmed 1s shorter: ends 1s earlier",
    "Clip 1 added at 0:00.0 (a.mp4, 0s to 4s)",
  ]);
});

test("edit doesn't start versioning a folder nobody made a project (#370)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-hook-"));
  dirs.push(dir);
  await edit({ project: join(dir, "project.json"), ops: [clip] });
  expect(existsSync(join(dir, "project.json"))).toBe(true);
  expect(existsSync(join(dir, ".git"))).toBe(false);
});
