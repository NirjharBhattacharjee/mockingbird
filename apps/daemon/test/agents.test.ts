import { describe, expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agents } from "../src/agents.ts";

/** A home with Cursor, Gemini CLI, VS Code and Codex folders, `mockingbird` in .local/bin, and no `claude` command. */
function home() {
  const dir = mkdtempSync(join(tmpdir(), "mb-setup-"));
  for (const d of [
    ".cursor",
    ".gemini",
    ".codex",
    "Library/Application Support/Code/User",
    ".local/bin",
  ]) {
    mkdirSync(join(dir, d), { recursive: true });
  }
  writeFileSync(join(dir, ".local/bin/mockingbird"), "");
  return dir;
}
const mbAt = (h: string) => join(h, ".local/bin/mockingbird");
const none = () => null;

/** A home with Codex, and mockingbird's path in it. */
function codexHome() {
  const h = home();
  const mb = mbAt(h);
  const codex = () => agents(mb, { home: h, which: none }).find((a) => a.name === "Codex");
  return { file: join(h, ".codex", "config.toml"), codex, mb };
}

const SCOPES = {
  local: "Local config (private to you in this project)",
  project: "Project config (shared via .mcp.json)",
  user: "User config (available in all your projects)",
};
type Servers = { [scope in keyof typeof SCOPES]?: string[] };

/** A stand-in for `claude mcp`, which never runs: its mockingbird entries by scope, none of which connects. */
function claudeCode(h: string, servers: Servers, has: { plugin?: boolean; env?: boolean } = {}) {
  const empty = mkdtempSync(join(tmpdir(), "mb-agents-"));
  const run = (argv: string[]) => {
    expect(argv.slice(0, 2)).toEqual(["claude", "mcp"]);
    const scope = (["local", "project", "user"] as const).find((s) => servers[s]);
    const entry = scope && servers[scope];
    const asked = argv[4] as keyof Servers;
    if (argv[2] === "list") {
      const own = entry ? `mockingbird: ${entry.join(" ")} - ✘ Failed to connect\n` : "";
      const plugin = "plugin:mockingbird:mockingbird: /p/launch - ✘ Failed to connect\n";
      return { code: 0, out: `${has.plugin ? plugin : ""}${own}` };
    }
    if (argv[2] === "get") {
      if (!entry) return { code: 1, out: 'No MCP server found with name: "mockingbird".' };
      const env = has.env ? "  Environment:\n    KEY=[REDACTED]\n" : "";
      const out = `mockingbird:\n  Scope: ${SCOPES[scope]}\n  Status: ✘ Failed to connect\n  Type: stdio\n  Command: ${entry[0]}\n  Args: ${entry.slice(1).join(" ")}\n${env}`;
      return { code: 0, out };
    }
    if (argv[2] === "remove") {
      delete servers[asked];
      return { code: 0, out: "" };
    }
    if (servers[asked]) return { code: 1, out: "already exists in user config" };
    servers[asked] = argv.slice(argv.indexOf("--") + 1);
    return { code: 0, out: "" };
  };
  const which = (n: string) => (n === "claude" ? "/bin/claude" : null);
  const agent = () => {
    const [found] = agents(mbAt(h), { home: empty, which, run });
    if (!found) throw new Error("Claude Code wasn't listed");
    return found;
  };
  return { agent, servers };
}

describe("agents", () => {
  test("adds mockingbird to each config, keeping what's there", () => {
    const h = home();
    writeFileSync(join(h, ".cursor", "mcp.json"), '{"mcpServers":{"other":{"command":"x"}}}');
    writeFileSync(join(h, ".codex", "config.toml"), 'model = "o4"\n');
    const found = agents(mbAt(h), { home: h, which: none });
    expect(found.map((a) => [a.name, a.registered])).toEqual([
      ["Cursor", false],
      ["Gemini CLI", false],
      ["VS Code", false],
      ["Codex", false],
    ]);
    for (const a of found) a.register();
    const cursor = JSON.parse(readFileSync(join(h, ".cursor", "mcp.json"), "utf8"));
    expect(cursor.mcpServers).toEqual({
      other: { command: "x" },
      mockingbird: { command: mbAt(h), args: ["mcp"] },
    });
    const vscode = join(h, "Library/Application Support/Code/User/mcp.json");
    expect(JSON.parse(readFileSync(vscode, "utf8")).servers.mockingbird.type).toBe("stdio");
    expect(readFileSync(join(h, ".codex", "config.toml"), "utf8")).toBe(
      `model = "o4"\n\n[mcp_servers.mockingbird]\ncommand = ${JSON.stringify(mbAt(h))}\nargs = ["mcp"]\n`,
    );
    // Run again: each one now has it, and nothing is added twice.
    expect(agents(mbAt(h), { home: h, which: none }).every((a) => a.registered)).toBe(true);
  });

  test("a command written as a Windows path is a path, not a name to look up", () => {
    const h = home();
    writeFileSync(
      join(h, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { mockingbird: { command: "C:\\gone\\mockingbird.exe" } } }),
    );
    // `which` finds it, as the old check looked it up by name; but the path it
    // names doesn't exist, so it isn't registered. Nothing else is found, so no
    // agent's own command (claude) is run.
    const which = (name: string) => (name.includes("\\") ? "/usr/bin/x" : null);
    const cursor = agents("mb", { home: h, which }).find((a) => a.name === "Cursor");
    expect(cursor?.registered).toBe(false);
  });

  test("a symlinked, private config is written where it points, still private", () => {
    const h = home();
    const real = join(h, "dotfiles-gemini.json");
    writeFileSync(real, '{"mcpServers":{}}', { mode: 0o600 });
    symlinkSync(real, join(h, ".gemini", "settings.json"));
    agents("mb", { home: h, which: none })
      .find((a) => a.name === "Gemini CLI")
      ?.register();
    expect(lstatSync(join(h, ".gemini", "settings.json")).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(real, "utf8")).mcpServers.mockingbird.command).toBe("mb");
    // Windows has no POSIX modes: every file reads as 0o666 there.
    if (process.platform !== "win32") expect(statSync(real).mode & 0o777).toBe(0o600);
  });

  test("an empty config file counts as no servers yet", () => {
    const h = home();
    writeFileSync(join(h, ".cursor", "mcp.json"), "");
    const cursor = agents("mb", { home: h, which: none }).find((a) => a.name === "Cursor");
    cursor?.register();
    expect(
      JSON.parse(readFileSync(join(h, ".cursor", "mcp.json"), "utf8")).mcpServers.mockingbird
        .command,
    ).toBe("mb");
  });

  test("a config that isn't plain JSON is left alone, with what to add", () => {
    const h = home();
    const file = join(h, ".cursor", "mcp.json");
    writeFileSync(file, "{ // mine\n}");
    const cursor = agents("mb", { home: h, which: none }).find((a) => a.name === "Cursor");
    expect(() => cursor?.register()).toThrow(
      'isn\'t plain JSON, so it was left alone. Add this to it: {"mcpServers"',
    );
    expect(readFileSync(file, "utf8")).toBe("{ // mine\n}");
  });

  test("Codex's table counts however TOML names it, and a form this can't change is left alone", () => {
    const { file, codex, mb } = codexHome();
    const runs = `command = ${JSON.stringify(mb)}`;
    for (const toml of [
      `[mcp_servers."mockingbird"]\n${runs}\n`,
      `[ "mcp_servers" . 'mockingbird' ]\n${runs}\n`,
      `[mcp_servers]\nmockingbird = { ${runs} }\n`,
      `mcp_servers.mockingbird.${runs}\n`,
      '[mcp_servers.mockingbird]\nurl = "http://127.0.0.1:1/mcp"\n',
    ]) {
      writeFileSync(file, toml);
      expect([toml, codex()?.registered]).toEqual([toml, true]);
      codex()?.register();
      expect(readFileSync(file, "utf8")).toBe(toml);
    }
    for (const toml of [
      '[mcp_servers]\nmockingbird = { command = "/gone/mb" }\n',
      '["mcp_servers"]\nmockingbird = { command = "/gone/mb" }\n',
      'mcp_servers.mockingbird.command = "/gone/mb"\n',
      'mcp_servers = { other = { command = "x" } }\n',
    ]) {
      writeFileSync(file, toml);
      expect([toml, codex()?.registered]).toEqual([toml, false]);
      expect(() => codex()?.register()).toThrow("in a form this can't change");
      expect(readFileSync(file, "utf8")).toBe(toml);
    }
    writeFileSync(file, "model = = 1\n");
    expect(() => codex()?.register()).toThrow(`${file} can't be read as TOML`);
    expect(readFileSync(file, "utf8")).toBe("model = = 1\n");
  });

  test("a name elsewhere in Codex's config doesn't stop its table being added", () => {
    const { file, codex } = codexHome();
    const before =
      '# mockingbird was here\n[projects."/Users/me/mockingbird"]\ntrust_level = "trusted"\n[mcp_servers.other]\ncommand = "mockingbird"\n';
    writeFileSync(file, before);
    expect(codex()?.registered).toBe(false);
    codex()?.register();
    expect(readFileSync(file, "utf8")).toStartWith(`${before}\n[mcp_servers.mockingbird]\n`);
    expect(codex()?.registered).toBe(true);
  });

  test("a Codex table whose program has gone is repaired in place, twice over (#934)", () => {
    const { file, codex, mb } = codexHome();
    const config = (command: string, args: string) =>
      [
        "# mine",
        'notes = """',
        "[mcp_servers.mockingbird]",
        '"""',
        "",
        '[ mcp_servers."mockingbird" ] # the editor',
        "startup_timeout_sec = 20",
        `  command = ${command}   # was moved`,
        `args = ${args} # how`,
        "",
        "[mcp_servers.mockingbird.env]",
        'KEY = "kept"',
        "[mcp_servers.other]",
        'command = "/gone/mockingbird"',
      ].join("\n");
    const crlf = (s: string) => s.replaceAll("\n", "\r\n");
    for (const eol of [(s: string) => s, crlf]) {
      for (const old of ["'/gone/mockingbird'", '"/gone/a \\"b\\" mockingbird"']) {
        writeFileSync(file, eol(config(old, '[\n  "x", # a ] here\n  "y",\n]')));
        expect(codex()?.registered).toBe(false);
        const first = codex();
        first?.register();
        const want = eol(config(JSON.stringify(mb), '["mcp"]'));
        expect(readFileSync(file, "utf8")).toBe(want);
        expect(codex()?.registered).toBe(true);
        first?.register();
        expect(readFileSync(file, "utf8")).toBe(want);
      }
    }
    // A table with no command yet, and nothing after its name.
    writeFileSync(file, "[mcp_servers.mockingbird]");
    codex()?.register();
    expect(readFileSync(file, "utf8")).toBe(
      `[mcp_servers.mockingbird]\ncommand = ${JSON.stringify(mb)}\nargs = ["mcp"]\n`,
    );
  });

  test("a JSON config keeps every other byte, and the entry's own settings (#934)", () => {
    const h = home();
    const file = join(h, ".cursor", "mcp.json");
    const cursor = () => agents(mbAt(h), { home: h, which: none }).find((a) => a.name === "Cursor");
    const mb = JSON.stringify(mbAt(h));
    const cases: [string, string][] = [
      [
        '{ "n": 1.0,\n\t"mcpServers": {"mockingbird": {"command": "/gone/}\\"mb", "env": {"K":"v"}, "args":["mcp"]}, "o" : [ 1,2 ]} }\n\n',
        `{ "n": 1.0,\n\t"mcpServers": {"mockingbird": {"command": ${mb}, "env": {"K":"v"}, "args":["mcp"]}, "o" : [ 1,2 ]} }\n\n`,
      ],
      [
        '{\n    "mcpServers": {\n        "x": {}\n    },\n    "z": "\\u00e9"\n}',
        `{\n    "mcpServers": {\n        "x": {},\n        "mockingbird": {\n          "command": ${mb},\n          "args": [\n            "mcp"\n          ]\n        }\n    },\n    "z": "\\u00e9"\n}`,
      ],
      ['{"mcpServers":{}}', `{"mcpServers":{"mockingbird": {"command":${mb},"args":["mcp"]}}}`],
      ['{"a":[]}', `{"a":[],"mcpServers": {"mockingbird":{"command":${mb},"args":["mcp"]}}}`],
    ];
    for (const [before, after] of cases) {
      writeFileSync(file, before);
      const agent = cursor();
      expect(agent?.registered).toBe(false);
      agent?.register();
      expect(readFileSync(file, "utf8")).toBe(after);
      expect(cursor()?.registered).toBe(true);
      agent?.register();
      expect(readFileSync(file, "utf8")).toBe(after);
    }
    for (const odd of ["[]", '{"mcpServers":null}', '{"mcpServers":[1]}']) {
      writeFileSync(file, odd);
      expect(() => cursor()?.register()).toThrow("left alone");
      expect(readFileSync(file, "utf8")).toBe(odd);
    }
  });

  test("VS Code is found where Linux and Windows keep its settings too (#934)", () => {
    for (const dir of ["Library/Application Support", ".config", "AppData/Roaming"]) {
      const h = mkdtempSync(join(tmpdir(), "mb-agents-"));
      mkdirSync(join(h, dir, "Code/User"), { recursive: true });
      const [found] = agents("/x/mockingbird", { home: h, which: none });
      expect(found).toMatchObject({ name: "VS Code", where: join(h, dir, "Code/User/mcp.json") });
      found?.register();
      expect(JSON.parse(readFileSync(found?.where ?? "", "utf8")).servers.mockingbird).toEqual({
        type: "stdio",
        command: "/x/mockingbird",
        args: ["mcp"],
      });
    }
  });

  test("a Windows .cmd shim is registered through cmd /c, and one run directly is repaired", () => {
    const h = home();
    const shim = join(h, "mockingbird.cmd");
    writeFileSync(shim, "");
    // Written the old way: Node's spawn can't start a .cmd, so it doesn't count.
    writeFileSync(
      join(h, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { mockingbird: { command: shim, args: ["mcp"] } } }),
    );
    let argv: string[] = [];
    const which = (n: string) => (n === "claude" ? "/bin/claude" : null);
    const run = (a: string[]) => {
      if (a[2] === "add") argv = a;
      return { code: 0, out: "" };
    };
    const found = agents(shim, { home: h, which, run });
    expect(found.find((a) => a.name === "Cursor")?.registered).toBe(false);
    for (const a of found) a.register();
    expect(argv.slice(argv.indexOf("--") + 1)).toEqual(["cmd", "/c", shim, "mcp"]);
    const cursor = JSON.parse(readFileSync(join(h, ".cursor", "mcp.json"), "utf8"));
    expect(cursor.mcpServers.mockingbird).toEqual({ command: "cmd", args: ["/c", shim, "mcp"] });
    expect(readFileSync(join(h, ".codex", "config.toml"), "utf8")).toContain(
      `command = "cmd"\nargs = ${JSON.stringify(["/c", shim, "mcp"])}\n`,
    );
    const again = agents(shim, { home: h, which: none });
    expect(again.find((a) => a.name === "Cursor")?.registered).toBe(true);
  });

  test("Claude Code counts as having it through `claude mcp add` or the plugin", () => {
    const empty = mkdtempSync(join(tmpdir(), "mb-setup-"));
    const claude = (out: string) =>
      agents("mb", {
        home: empty,
        which: (n) => (n === "claude" ? "/bin/claude" : null),
        run: () => ({ code: 0, out }),
      })[0];
    expect(claude("other: x - ✔ Connected\n")?.registered).toBe(false);
    expect(claude("mockingbird: mockingbird mcp - ✔ Connected\n")?.registered).toBe(true);
    expect(claude("plugin:mockingbird:mockingbird: /p/launch - ✔ Connected\n")?.registered).toBe(
      true,
    );
  });

  test("a Claude Code entry counts against it only when its program has gone (#934)", () => {
    const h = home();
    const there = claudeCode(h, { user: [mbAt(h), "mcp"] });
    expect(there.agent().registered).toBe(true);
    expect(claudeCode(h, { user: ["/gone/mockingbird", "mcp"] }).agent().registered).toBe(false);
    const viaCmd = (path: string) => claudeCode(h, { user: ["cmd", "/c", path, "mcp"] }).agent();
    expect(viaCmd(mbAt(h)).registered).toBe(true);
    expect(viaCmd("C:\\gone away\\mockingbird.cmd").registered).toBe(false);
    // The plugin's entry is never touched, whatever became of the other.
    const plugin = claudeCode(h, { user: ["/gone/mockingbird", "mcp"] }, { plugin: true });
    expect(plugin.agent().registered).toBe(true);
  });

  test("a broken Claude Code entry is replaced, not added to, and twice is safe (#934)", () => {
    const h = home();
    const gone = ["/gone/mockingbird", "mcp"];
    const claude = claudeCode(h, { local: gone, user: gone });
    const agent = claude.agent();
    agent.register();
    expect(claude.servers).toEqual({ user: [mbAt(h), "mcp"] });
    agent.register();
    expect(claude.servers).toEqual({ user: [mbAt(h), "mcp"] });
    expect(claude.agent().registered).toBe(true);
    // Shared with others, or with settings `claude mcp get` may not show in full: left as it is.
    const shared = claudeCode(h, { project: gone });
    expect(() => shared.agent().register()).toThrow(".mcp.json");
    expect(shared.servers).toEqual({ project: gone });
    const env = claudeCode(h, { user: gone }, { env: true });
    expect(() => env.agent().register()).toThrow("environment settings");
    expect(env.servers).toEqual({ user: gone });
  });
});
