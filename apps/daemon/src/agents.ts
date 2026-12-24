/**
 * The coding agents on this computer, and mockingbird's MCP server in each
 * one's config (#141). Only agents whose config folder or command exists
 * are listed. A config is edited, never replaced: one that can't be read
 * is left alone, with what to add by hand.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { codexEntry, isTable, setCodex, setJson, type Table } from "./agent-configs.ts";

export type Agent = {
  name: string;
  /** The file mockingbird goes in, or the command that adds it. */
  where: string;
  registered: boolean;
  /** Adds mockingbird; throws, saying what to add by hand, if it can't. */
  register: () => void;
};

export type AgentDeps = {
  home?: string;
  which?: (name: string) => string | null;
  run?: Run;
};
type Run = (argv: string[]) => { code: number; out: string };

/**
 * Written beside it and renamed over it, so a write cut short never leaves
 * half a config. A symlinked config (say, from a dotfiles folder) is written
 * where it points, and the file keeps its permissions: a private 0600 one
 * may hold the user's keys.
 */
function replace(file: string, text: string) {
  const target = existsSync(file) ? realpathSync(file) : file;
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o644;
  mkdirSync(dirname(target), { recursive: true });
  // This process's own name: two setups at once can't trip on each other's file.
  const temp = `${target}.mockingbird-${process.pid}.tmp`;
  writeFileSync(temp, text, { mode });
  chmodSync(temp, mode);
  renameSync(temp, target);
}

const runIt = (argv: string[]) => {
  const r = Bun.spawnSync(argv, { stderr: "pipe" });
  return { code: r.exitCode, out: `${r.stdout}${r.stderr}` };
};

/**
 * How an agent starts `command` with `mcp`. A `.cmd` (install.ps1's shim on
 * Windows) goes through `cmd /c`: Node's spawn, which many agents use,
 * refuses a .cmd without a shell.
 */
export function launch(command: string): { command: string; args: string[] } {
  return /\.cmd$/i.test(command)
    ? { command: "cmd", args: ["/c", command, "mcp"] }
    : { command, args: ["mcp"] };
}

type Which = (name: string) => string | null;

/** Whether a program is there. A path (either separator: Windows writes C:\...) must exist; a bare name, be on the PATH. */
const programThere = (program: string, which: Which) =>
  /[\\/]/.test(program) ? existsSync(program) : !!which(program);

/** Whether a config entry runs a mockingbird that's there. One that runs a .cmd directly doesn't count, so setup repairs it. */
function runsMockingbird(entry: unknown, which: Which): boolean {
  const { command, args } = (entry ?? {}) as { command?: unknown; args?: unknown };
  const viaCmd =
    typeof command === "string" &&
    /^cmd(\.exe)?$/i.test(command) &&
    Array.isArray(args) &&
    String(args[0]).toLowerCase() === "/c";
  const target = viaCmd ? (args as unknown[])[1] : command;
  if (typeof target !== "string" || (!viaCmd && /\.cmd$/i.test(target))) return false;
  return programThere(target, which);
}

/** A config's text, "" when there's none. One that isn't UTF-8 throws: writing it back would change it. */
const readText = (file: string) =>
  existsSync(file)
    ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(file))
    : "";

/** A JSON config with servers under `key`: Cursor's and Gemini CLI's `mcpServers`, VS Code's `servers`. */
function jsonConfig(name: string, file: string, key: string, entry: Table, which: Which): Agent {
  const read = (): { text: string; old: unknown } => {
    try {
      const text = readText(file);
      // Cursor can leave an empty mcp.json: that's no servers, not a broken file.
      if (!text.trim()) return { text: "{}\n", old: undefined };
      const config = JSON.parse(text);
      const servers = isTable(config) && (key in config ? config[key] : {});
      if (!isTable(servers)) throw new Error("not the shape it should be");
      return { text, old: servers.mockingbird };
    } catch {
      const by = JSON.stringify({ [key]: { mockingbird: entry } });
      throw new Error(`${file} isn't plain JSON, so it was left alone. Add this to it: ${by}`);
    }
  };
  // An entry whose command has gone (moved, or uninstalled) doesn't count, so setup repairs it.
  let registered = false;
  try {
    registered = runsMockingbird(read().old, which);
  } catch {}
  return {
    name,
    where: file,
    registered,
    register: () => {
      const { text, old } = read();
      if (runsMockingbird(old, which)) return;
      // The user's own settings in the entry (env, say) stay, unless it was another kind of server.
      const after =
        isTable(old) && !("url" in old)
          ? Object.entries(entry).reduce(
              (t, [k, v]) =>
                Bun.deepEquals(old[k], v) ? t : setJson(t, [key, "mockingbird", k], v),
              text,
            )
          : setJson(text, [key, "mockingbird"], entry);
      replace(file, after);
    },
  };
}

/** Codex's config.toml. */
function codexConfig(file: string, entry: Table, which: Which): Agent {
  const by = `Check that its [mcp_servers.mockingbird] runs ${JSON.stringify(entry.command)} with args ${JSON.stringify(entry.args)}.`;
  const read = () => {
    try {
      const text = readText(file);
      return { text, old: codexEntry(text) };
    } catch {
      throw new Error(`${file} can't be read as TOML, so it was left alone. ${by}`);
    }
  };
  // A server the user reaches by URL runs no program here, so there's nothing to have gone.
  const works = (old: unknown) =>
    (isTable(old) && typeof old.url === "string") || runsMockingbird(old, which);
  // An unreadable config shows as not having mockingbird; register() then says why.
  let registered = false;
  try {
    registered = works(read().old);
  } catch {}
  return {
    name: "Codex",
    where: file,
    registered,
    register: () => {
      const { text, old } = read();
      if (works(old)) return;
      const after = setCodex(text, entry);
      if (after === undefined) {
        throw new Error(
          `${file} has its MCP servers in a form this can't change, so it was left alone. ${by}`,
        );
      }
      replace(file, after);
    },
  };
}

/** Claude Code, through its own `claude mcp`: its config holds much more than servers. */
function claudeCode(stdio: { command: string; args: string[] }, which: Which, run: Run): Agent {
  /** The entry Claude Code uses for mockingbird, or undefined when there's none. */
  const get = () => {
    const { out } = run(["claude", "mcp", "get", "mockingbird"]);
    const field = (name: string) =>
      out.match(new RegExp(`^ *${name}: *(.*?)\\s*$`, "m"))?.[1] ?? "";
    const command = field("Command");
    if (!command) return;
    // `cmd /c <path> mcp` on Windows; the path can hold spaces.
    const program = /^cmd(\.exe)?$/i.test(command)
      ? field("Args")
          .replace(/^\/c\s+/i, "")
          .replace(/\s+mcp$/, "")
          .replace(/^"(.*)"$/, "$1")
      : command;
    return {
      command,
      there: programThere(program, which),
      scope: field("Scope").split(" ")[0]?.toLowerCase(),
      env: /^ *Environment:/m.test(out),
    };
  };
  // `mcp list` shows servers from `claude mcp add` and from plugins alike.
  const { out } = run(["claude", "mcp", "list"]);
  const own = out.match(/^mockingbird:.*$/m)?.[0];
  let registered = !!own || /^plugin:[^\s:]+:mockingbird:/m.test(out);
  // A failed connection can pass, so it only counts against an entry whose program has gone. A
  // plugin's entry is the plugin's to fix.
  if (own?.includes("Failed to connect") && !/^plugin:[^\s:]+:mockingbird:/m.test(out)) {
    const entry = get();
    if (entry && own.startsWith(`mockingbird: ${entry.command}`)) registered = entry.there;
  }
  const add = ["claude", "mcp", "add", "--scope", "user", "mockingbird", "--"];
  add.push(stdio.command, ...stdio.args);
  return {
    name: "Claude Code",
    where: "claude mcp add",
    registered,
    register: () => {
      // `add` refuses a name that's taken. One of the user's and one of this folder's can both be there.
      for (let entry = get(), n = 0; entry && n < 2; entry = get(), n++) {
        if (entry.there) return;
        const { scope } = entry;
        // Removing it would lose settings `get` may not show in full, and .mcp.json is shared.
        if (entry.env || (scope !== "user" && scope !== "local")) {
          const why = entry.env
            ? "It has environment settings"
            : scope === "project"
              ? "It's in this folder's .mcp.json, which others may share"
              : "It isn't one of your own";
          throw new Error(
            `its mockingbird entry runs ${entry.command}, which is gone. ${why}, so it was left alone. ` +
              `Make it run ${JSON.stringify(stdio.command)} with args ${JSON.stringify(stdio.args)}.`,
          );
        }
        const r = run(["claude", "mcp", "remove", "--scope", scope, "mockingbird"]);
        if (r.code !== 0) throw new Error(`claude mcp remove failed: ${r.out.trim()}`);
      }
      const r = run(add);
      if (r.code !== 0) throw new Error(`claude mcp add failed: ${r.out.trim()}`);
    },
  };
}

/** Every agent found, with whether mockingbird is in its config. `command` is the full path to run. */
export function agents(command: string, deps: AgentDeps = {}): Agent[] {
  const home = deps.home ?? homedir();
  const which = deps.which ?? ((name: string) => Bun.which(name));
  const run = deps.run ?? runIt;
  const found: Agent[] = [];
  const stdio = launch(command);

  if (which("claude")) found.push(claudeCode(stdio, which, run));
  if (existsSync(join(home, ".cursor"))) {
    found.push(jsonConfig("Cursor", join(home, ".cursor", "mcp.json"), "mcpServers", stdio, which));
  }
  if (existsSync(join(home, ".gemini"))) {
    found.push(
      jsonConfig("Gemini CLI", join(home, ".gemini", "settings.json"), "mcpServers", stdio, which),
    );
  }
  // Where VS Code keeps the user's settings on a Mac, Linux and Windows.
  const vscode = ["Library/Application Support", ".config", "AppData/Roaming"]
    .map((dir) => join(home, dir, "Code", "User"))
    .find((dir) => existsSync(dir));
  if (vscode) {
    const entry = { type: "stdio", ...stdio };
    found.push(jsonConfig("VS Code", join(vscode, "mcp.json"), "servers", entry, which));
  }
  if (existsSync(join(home, ".codex"))) {
    found.push(codexConfig(join(home, ".codex", "config.toml"), stdio, which));
  }
  return found;
}
