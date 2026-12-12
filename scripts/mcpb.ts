// Packs mockingbird.mcpb, the Claude Desktop bundle (docs/MCPB.md): the
// manifest, the icon and the plugin's launchers, no engine.
// usage: bun scripts/mcpb.ts [version] [out]   (version: a tag, `v` optional)
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { packExtension } from "@anthropic-ai/mcpb";

const ROOT = join(import.meta.dir, "..");

/** Packs the bundle at `out` with `version` in its manifest; throws if it doesn't validate. */
export async function pack(version: string, out: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "mb-mcpb-"));
  try {
    const manifest = JSON.parse(readFileSync(join(ROOT, "mcpb", "manifest.json"), "utf8"));
    manifest.version = version.replace(/^v/, "");
    writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    copyFileSync(join(ROOT, "mcpb", "icon.png"), join(dir, "icon.png"));
    for (const f of ["launch", "launch.cmd", "launch.ps1"]) {
      copyFileSync(join(ROOT, "plugin", f), join(dir, f));
    }
    if (!(await packExtension({ extensionPath: dir, outputPath: out, silent: true }))) {
      throw new Error("the bundle didn't pack: `bunx mcpb validate mcpb/manifest.json` says why");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [version = "0.0.0", out = "mockingbird.mcpb"] = process.argv.slice(2);
  await pack(version, resolve(out));
  console.log(`${resolve(out)}: ${Bun.file(resolve(out)).size} bytes`);
}
