import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("edit through the tool makes the project's folders (#318)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-edit-folder-"));
  dirs.push(dir);
  const project = join(dir, "a", "b", "project.json");
  expect(await edit({ project, ops: [] })).toContain(`Made ${project}.`);
  expect(existsSync(project)).toBe(true);
});

test("edit through the tool names the project when its folder can't be made (#318)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-edit-folder-"));
  dirs.push(dir);
  writeFileSync(join(dir, "afile"), "x");
  const project = join(dir, "afile", "project.json");
  const error = await edit({ project, ops: [] }).then(
    () => "",
    (e: Error) => e.message,
  );
  expect(error).toContain(`Can't save the project to ${project}`);
  expect(error).not.toContain(".tmp");
});
