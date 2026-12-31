import { describe, expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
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
function claudeCode(
  h: string,
  servers: Servers,
  has: { plugin?: boolean; env?: boolean; status?: string; full?: boolean } = {},
) {
  const empty = mkdtempSync(join(tmpdir(), "mb-agents-"));
  const run = (argv: string[]) => {
    expect(argv.slice(0, 2)).toEqual(["claude", "mcp"]);
    const scope = (["local", "project", "user"] as const).find((s) => servers[s]);
    const entry = scope && servers[scope];
    const asked = argv[4] as keyof Servers;
    if (argv[2] === "list") {
      const status = has.status ?? "✘ Failed to connect";
      const own = entry ? `mockingbird: ${entry.join(" ")} - ${status}\n` : "";
      const plugin = "plugin:mockingbird:mockingbird: /p/launch - ✘ Failed to connect\n";
      return { code: 0, out: `${has.plugin ? plugin : ""}${own}` };
    }
    if (argv[2] === "get") {
      if (!entry) return { code: 1, out: 'No MCP server found with name: "mockingbird".' };
      // The heading and the last line are always there, as Claude Code prints them.
      const env = `  Environment:\n${has.env ? "    KEY=[REDACTED]\n" : ""}`;
      const end = `\nTo remove this server, run: claude mcp remove "mockingbird" -s ${scope}\n`;
      const out = `mockingbird:\n  Scope: ${SCOPES[scope]}\n  Status: ✘ Failed to connect\n  Type: stdio\n  Command: ${entry[0]}\n  Args: ${entry.slice(1).join(" ")}\n${env}${end}`;
      return { code: 0, out };
    }
    if (argv[2] === "remove") {
      delete servers[asked];
      return { code: 0, out: "" };
    }
    if (servers[asked]) return { code: 1, out: "already exists in user config" };
    if (has.full) return { code: 1, out: "disk full" };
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
      `model = "o4"\n\n[mcp_servers.mockingbird]\ncommand = ${JSON.stringify(mbAt(h))}\nargs = ["mcp"]\ntool_timeout_sec = 86400\n`,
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
      `[mcp_servers."mockingbird"]\ntool_timeout_sec = 90\n${runs}\n`,
      `[mcp_servers]\nmockingbird = { ${runs}, tool_timeout_sec = 90 }\n`,
      `mcp_servers.mockingbird.${runs}\nmcp_servers.mockingbird.tool_timeout_sec = 90\n`,
    ]) {
      writeFileSync(file, toml);
      expect([toml, codex()?.registered, codex()?.stopsLongCalls]).toEqual([toml, true, false]);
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

  test("Codex's own limit for a call, too short for a long video, becomes a day, once (#1391)", () => {
    const { file, codex, mb } = codexHome();
    for (const [header, rest] of [
      ["[mcp_servers.mockingbird]\n", `command = ${JSON.stringify(mb)} # mine\n[tui]\n`],
      [`[ "mcp_servers" . 'mockingbird' ]\r\n`, `command = ${JSON.stringify(mb)}\r\n`],
      ["[mcp_servers.mockingbird] # by hand\n", 'url = "http://127.0.0.1:1/mcp"'],
    ] as const) {
      writeFileSync(file, header + rest);
      expect(codex()).toMatchObject({ registered: true, stopsLongCalls: true });
      const want = `${header}tool_timeout_sec = 86400${header.endsWith("\r\n") ? "\r\n" : "\n"}${rest}`;
      for (let n = 0; n < 2; n++) {
        codex()?.register();
        expect(readFileSync(file, "utf8")).toBe(want);
        expect(codex()).toMatchObject({ registered: true, stopsLongCalls: false });
      }
    }
    // Where it can't be put in, the file is left alone and the user told what to add.
    const runs = `command = ${JSON.stringify(mb)}`;
    const table = `[mcp_servers.mockingbird]\n${runs}\n`;
    const inline = `[mcp_servers]\nmockingbird = { ${runs} }\n`;
    for (const [toml, why] of [
      [inline, "in a form this can't change"],
      [`mcp_servers.mockingbird.${runs}\n`, "in a form this can't change"],
      [table, "can't be written"],
    ] as const) {
      writeFileSync(file, toml);
      // Something else is where the new file would be made.
      if (toml === table) mkdirSync(`${file}.mockingbird-${process.pid}.tmp`);
      expect(codex()).toMatchObject({ registered: true, stopsLongCalls: true });
      expect(() => codex()?.register()).toThrow(why);
      expect(() => codex()?.register()).toThrow(
        "Add `tool_timeout_sec = 86400` to its mockingbird",
      );
      expect(readFileSync(file, "utf8")).toBe(toml);
    }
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
        "tool_timeout_sec = 90",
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
        const args = '[\n  "mcp", # a ] here\n]';
        writeFileSync(file, eol(config(old, args)));
        expect(codex()?.registered).toBe(false);
        const first = codex();
        first?.register();
        const want = eol(config(JSON.stringify(mb), args));
        expect(readFileSync(file, "utf8")).toBe(want);
        expect(codex()?.registered).toBe(true);
        first?.register();
        expect(readFileSync(file, "utf8")).toBe(want);
      }
    }
    // Arguments over several lines, when they do change.
    const shim = `${mb}.cmd`;
    writeFileSync(shim, "");
    writeFileSync(file, config('"/gone/mb"', '[\n  "mcp", # a ] here\n]'));
    const h = join(file, "../..");
    for (const a of agents(shim, { home: h, which: none })) if (a.name === "Codex") a.register();
    expect(readFileSync(file, "utf8")).toBe(config('"cmd"', JSON.stringify(["/c", shim, "mcp"])));
    // Its own arguments: left alone, with what to change.
    writeFileSync(file, config('"/gone/mb"', '["x", "y"]'));
    expect(() => codex()?.register()).toThrow(
      `Make it run ${JSON.stringify(mb)} with args ["x","y"].`,
    );
    expect(readFileSync(file, "utf8")).toBe(config('"/gone/mb"', '["x", "y"]'));
    // A table with no command yet, and nothing after its name.
    writeFileSync(file, "[mcp_servers.mockingbird]");
    codex()?.register();
    expect(readFileSync(file, "utf8")).toBe(
      `[mcp_servers.mockingbird]\ncommand = ${JSON.stringify(mb)}\nargs = ["mcp"]\ntool_timeout_sec = 86400\n`,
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

  test("a program that has gone is noticed in a folder Claude Code doesn't trust", () => {
    const h = home();
    for (const status of [
      "⏸ Not checked (folder not trusted; run `claude` here)",
      "⏸ Pending approval (run `claude` to approve)",
    ]) {
      const at = (path: string) => claudeCode(h, { user: [path, "mcp"] }, { status }).agent();
      expect([status, at("/gone/mockingbird").registered]).toEqual([status, false]);
      expect([status, at(mbAt(h)).registered]).toEqual([status, true]);
    }
  });

  test("a server reached by URL is the user's own: it counts, and stays as it is", () => {
    const h = home();
    const vscode = "Library/Application Support/Code/User/mcp.json";
    const headers = { Authorization: "Bearer made-up" };
    for (const [name, file, key, entry] of [
      ["Cursor", ".cursor/mcp.json", "mcpServers", { url: "http://box:1/mcp", headers }],
      ["VS Code", vscode, "servers", { type: "http", url: "http://box:1/mcp", headers }],
      [
        "Gemini CLI",
        ".gemini/settings.json",
        "mcpServers",
        { httpUrl: "http://box:1/mcp", timeout: 90 },
      ],
    ] as const) {
      const text = JSON.stringify({ [key]: { mockingbird: entry } });
      writeFileSync(join(h, file), text);
      const agent = agents(mbAt(h), { home: h, which: none }).find((a) => a.name === name);
      expect([name, agent?.registered]).toEqual([name, true]);
      agent?.register();
      expect(readFileSync(join(h, file), "utf8")).toBe(text);
    }
  });

  test("an entry with arguments of the user's own is left alone, with what to change", () => {
    const h = home();
    const shim = join(h, "mockingbird.cmd");
    const file = join(h, ".cursor", "mcp.json");
    const cases = [
      [mbAt(h), { command: "/gone/mb", args: ["mcp", "--verbose"] }, ["mcp", "--verbose"]],
      [shim, { command: shim, args: ["mcp", "--verbose"] }, ["/c", shim, "mcp", "--verbose"]],
      [mbAt(h), { command: "cmd", args: ["/c", "C:\\gone.cmd", "mcp", "-v"] }, ["mcp", "-v"]],
    ] as const;
    for (const [mb, entry, args] of cases) {
      const text = JSON.stringify({ mcpServers: { mockingbird: entry } });
      writeFileSync(file, text);
      const cursor = agents(mb, { home: h, which: none }).find((a) => a.name === "Cursor");
      expect(cursor?.registered).toBe(false);
      expect(() => cursor?.register()).toThrow(`with args ${JSON.stringify(args)}.`);
      expect(readFileSync(file, "utf8")).toBe(text);
    }
    for (const user of [
      ["/gone/mockingbird", "mcp", "--verbose"],
      ["cmd", "/c", "C:\\gone away\\mockingbird.cmd", "mcp", "--verbose"],
    ]) {
      const claude = claudeCode(h, { user });
      expect(claude.agent().registered).toBe(false);
      expect(() => claude.agent().register()).toThrow("arguments of your own (mcp --verbose)");
      expect(claude.servers).toEqual({ user });
    }
  });

  test("when Claude Code's old entry is gone and the new one fails, it says what to run", () => {
    const h = home();
    const claude = claudeCode(h, { user: ["/gone/mockingbird", "mcp"] }, { full: true });
    expect(() => claude.agent().register()).toThrow(
      "disk full. To add it yourself, run: claude mcp add --scope user mockingbird -- ",
    );
  });

  test("a config that links to a file that isn't there yet stays a link", () => {
    const h = home();
    mkdirSync(join(h, "dotfiles"));
    const link = join(h, ".cursor", "mcp.json");
    symlinkSync("../dotfiles/step.json", link);
    symlinkSync("cursor.json", join(h, "dotfiles", "step.json"));
    const to = readlinkSync(link); // Windows gives it back with backslashes
    const cursor = agents("mb", { home: h, which: none }).find((a) => a.name === "Cursor");
    cursor?.register();
    expect(readlinkSync(link)).toBe(to);
    const real = readFileSync(join(h, "dotfiles", "cursor.json"), "utf8");
    expect(JSON.parse(real).mcpServers.mockingbird.command).toBe("mb");
  });

  test("a byte order mark is named as why a config was left alone", () => {
    const h = home();
    const file = join(h, ".cursor", "mcp.json");
    writeFileSync(file, '\uFEFF{"mcpServers":{}}');
    const cursor = agents("mb", { home: h, which: none }).find((a) => a.name === "Cursor");
    expect(() => cursor?.register()).toThrow("starts with a byte order mark (BOM), so it was left");
    expect(readFileSync(file, "utf8")).toBe('\uFEFF{"mcpServers":{}}');
  });

  test("a Windows entry in Claude Code is only called gone when its path can be read", () => {
    const h = home();
    const spaced = join(h, "my tools");
    mkdirSync(spaced);
    const [there, away] = [join(h, "mockingbird.cmd"), join(spaced, "mockingbird.cmd")];
    for (const file of [there, away]) writeFileSync(file, "");
    for (const args of [
      ["/c", there, "mcp"],
      ["/c", away, "mcp"],
      ["/c", `"${away}"`, "mcp"],
      ["/c", there, "mcp", "--helper", "C:\\t\\h.exe"],
      ["/c", `"${away}"`, "mcp", "--helper", "C:\\t\\h.exe"],
      ["/d", "/c", there, "mcp"],
      ["/c", "mockingbird", "mcp"],
    ]) {
      const user = ["cmd", ...args];
      const claude = claudeCode(h, { user });
      expect([args, claude.agent().registered]).toEqual([args, true]);
      claude.agent().register();
      expect(claude.servers).toEqual({ user });
    }
    for (const path of ["C:\\gone away\\mockingbird.cmd", '"C:\\gone away\\mockingbird.cmd"']) {
      const claude = claudeCode(h, { user: ["cmd", "/c", path, "mcp"] });
      expect([path, claude.agent().registered]).toEqual([path, false]);
      claude.agent().register();
      expect(claude.servers).toEqual({ user: [mbAt(h), "mcp"] });
    }
  });

  test("a command with a variable in it is left alone everywhere", () => {
    const h = home();
    const vscode = "Library/Application Support/Code/User/mcp.json";
    for (const command of [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the agent fills it in
      "${userHome}/bin/mockingbird",
      "$HOME/bin/mockingbird",
      "%USERPROFILE%\\mockingbird.cmd",
    ]) {
      const entry = { command, args: ["mcp"] };
      const texts = {
        ".cursor/mcp.json": JSON.stringify({ mcpServers: { mockingbird: entry } }),
        ".gemini/settings.json": JSON.stringify({
          mcpServers: { mockingbird: { ...entry, timeout: 90 } },
        }),
        [vscode]: JSON.stringify({ servers: { mockingbird: entry } }),
        ".codex/config.toml": `[mcp_servers.mockingbird]\ncommand = ${JSON.stringify(command)}\nargs = ["mcp"]\ntool_timeout_sec = 90\n`,
      };
      for (const [file, text] of Object.entries(texts)) writeFileSync(join(h, file), text);
      const found = agents(mbAt(h), { home: h, which: none });
      expect(found.map((a) => a.registered)).toEqual([true, true, true, true]);
      for (const a of found) a.register();
      for (const [file, text] of Object.entries(texts))
        expect(readFileSync(join(h, file), "utf8")).toBe(text);
      expect(claudeCode(h, { user: [command, "mcp"] }).agent().registered).toBe(true);
    }
  });

  test("setup says when one folder's entry becomes one for every project", () => {
    const h = home();
    const gone = ["/gone/mockingbird", "mcp"];
    expect(claudeCode(h, { local: gone }).agent().register()).toContain("for all your projects");
    expect(claudeCode(h, { user: gone }).agent().register()).toBeUndefined();
  });

  test("the command to type keeps a Windows path as it is", () => {
    const run = (argv: string[]) => ({ code: argv[2] === "add" ? 1 : 0, out: "" });
    const which = (n: string) => (n === "claude" ? "/bin/claude" : null);
    const empty = mkdtempSync(join(tmpdir(), "mb-agents-"));
    const typed = (command: string) => () =>
      agents(command, { home: empty, which, run })[0]?.register();
    expect(typed("C:\\My Tools\\mockingbird.cmd")).toThrow(
      '-- cmd /c "C:\\My Tools\\mockingbird.cmd" mcp',
    );
    expect(typed("/a b/it's/mockingbird")).toThrow("-- '/a b/it'\\''s/mockingbird' mcp");
  });
});
