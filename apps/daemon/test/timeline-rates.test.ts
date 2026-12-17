import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "@mockingbird/timeline";
import type { Timeline } from "@mockingbird/wire";
import { rates, withRate } from "../src/workspace/timeline-view.ts";

const dir = mkdtempSync(join(tmpdir(), "mb-rates-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a footage file changed again keeps one frame rate entry, not one per version (#612)", async () => {
  const footage = join(dir, "take.mp4");
  const p = check({ version: 1, clips: [{ id: "c1", path: footage, from: 0, to: 1 }] });
  // Not a video: the probe finds no rate, and the page steps 1/30 s.
  for (const body of ["a", "bb", "ccc"]) {
    writeFileSync(footage, body);
    await withRate({} as Timeline, join(dir, "project.json"), p);
  }
  expect([...rates.keys()].filter((k) => k === footage)).toHaveLength(1);
});
