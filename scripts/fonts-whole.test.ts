import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FONT_FILES, FONT_LICENCES } from "../apps/daemon/src/install/fonts.ts";

test("the fonts' cache is saved only with every font and licence there", () => {
  const home = mkdtempSync(join(tmpdir(), "fonts-whole-"));
  const licences = join(home, "fonts", "licences");
  mkdirSync(licences, { recursive: true });
  for (const f of FONT_FILES) writeFileSync(join(home, "fonts", f.file), "");
  for (const f of FONT_LICENCES) writeFileSync(join(licences, f.file), "");
  const check = () =>
    Bun.spawnSync([process.execPath, join(import.meta.dir, "fonts-whole.ts")], {
      env: { ...process.env, MOCKINGBIRD_HOME: home },
    });
  try {
    expect(check().exitCode).toBe(0);
    const gone = FONT_LICENCES[0]?.file as string;
    rmSync(join(licences, gone));
    const { exitCode, stderr } = check();
    expect([exitCode, stderr.toString().includes(gone)]).toEqual([1, true]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
