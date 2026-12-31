import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agents } from "../src/agents.ts";

/** A home with Gemini CLI's folder and a `mockingbird` to run. */
function geminiHome() {
  const home = mkdtempSync(join(tmpdir(), "mb-gemini-"));
  mkdirSync(join(home, ".gemini"));
  const mb = join(home, "mockingbird");
  writeFileSync(mb, "");
  const gemini = () => agents(mb, { home, which: () => null }).find((a) => a.name === "Gemini CLI");
  return { file: join(home, ".gemini", "settings.json"), gemini, mb };
}

const read = (file: string) => JSON.parse(readFileSync(file, "utf8")).mcpServers.mockingbird;

describe("Gemini CLI's limit for a call (#1407)", () => {
  test("a new entry gets a day", () => {
    const { file, gemini, mb } = geminiHome();
    gemini()?.register();
    expect(read(file)).toEqual({ command: mb, args: ["mcp"], timeout: 86_400_000 });
    expect(gemini()).toMatchObject({ registered: true, stopsLongCalls: false });
  });

  test("an entry from before is given a day, once, and keeps what else it has", () => {
    const { file, gemini, mb } = geminiHome();
    for (const old of [
      { command: mb, args: ["mcp"], env: { A: "1" } },
      { httpUrl: "http://box:1/mcp" },
    ]) {
      writeFileSync(file, JSON.stringify({ theme: "x", mcpServers: { mockingbird: old } }));
      expect(gemini()).toMatchObject({ registered: true, stopsLongCalls: true });
      gemini()?.register();
      const once = readFileSync(file, "utf8");
      expect(JSON.parse(once).theme).toBe("x");
      expect(read(file)).toEqual({ ...old, timeout: 86_400_000 });
      expect(gemini()).toMatchObject({ registered: true, stopsLongCalls: false });
      gemini()?.register();
      expect(readFileSync(file, "utf8")).toBe(once);
    }
  });

  test("a limit of the person's own stays, in an entry that works or one that's repaired", () => {
    const { file, gemini, mb } = geminiHome();
    for (const command of [mb, "/gone/mockingbird"]) {
      const old = { command, args: ["mcp"], timeout: 5000 };
      writeFileSync(file, JSON.stringify({ mcpServers: { mockingbird: old } }));
      expect(gemini()?.stopsLongCalls).toBe(false);
      gemini()?.register();
      expect(read(file)).toEqual({ ...old, command: mb });
    }
  });

  test("one that can't be written is left alone, with what to add", () => {
    const { file, gemini, mb } = geminiHome();
    const text = JSON.stringify({ mcpServers: { mockingbird: { command: mb, args: ["mcp"] } } });
    writeFileSync(file, text);
    // Something else is where the new file would be made.
    mkdirSync(`${file}.mockingbird-${process.pid}.tmp`);
    expect(() => gemini()?.register()).toThrow(
      'Add {"timeout":86400000} to its mockingbird entry.',
    );
    expect(readFileSync(file, "utf8")).toBe(text);
  });
});
