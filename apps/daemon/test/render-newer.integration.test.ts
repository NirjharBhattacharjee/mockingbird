import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkEffects } from "../src/effects/filters.ts";
import { renderProject } from "../src/render/project.ts";

const effects = [
  { name: "color", soon: 1 },
  { name: "blur", mask: { shape: "rect", soon: 1 } },
];

test("an effect's or a mask's unknown field alone doesn't speak of a newer mockingbird (#1160)", () => {
  for (const e of effects) {
    expect(() => checkEffects([e], "fx")).toThrow("has no soon");
    expect(() => checkEffects([e], "fx")).not.toThrow("newer");
  }
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a newer project (integration)", () => {
  test("rendering it says so for an effect's or a mask's unknown field (#1160)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mockingbird-newer-"));
    try {
      const src = ["-f", "lavfi", "-i", "color=size=64x64:d=1", join(dir, "a.mp4")];
      expect(Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...src]).exitCode).toBe(0);
      const project = join(dir, "p.json");
      for (const e of effects) {
        const clip = { id: "c1", path: "a.mp4", from: 0, to: 1, effects: [e] };
        writeFileSync(project, JSON.stringify({ version: 1, clips: [clip] }));
        await expect(renderProject(project, () => {})).rejects.toThrow(
          /has no soon; .+\. If a newer mockingbird made this project/,
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
