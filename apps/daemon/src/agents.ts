/**
 * The coding agents on this computer, and mockingbird's MCP server in each
 * one's config (#141). Only agents whose config folder or command exists
 * are listed. A config is edited, never replaced: one that can't be read
 * is left alone, with what to add by hand.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { renameOver } from "@mockingbird/timeline";
import { codexEntry, isTable, setCodex, setJson, type Table } from "./agent-configs.ts";

export type Agent = {
  name: string;
  /** The file mockingbird goes in, or the command that adds it. */
  where: string;
  registered: boolean;
  /** It has mockingbird, but stops a call before a long video is done, which `register` puts right. */
  stopsLongCalls?: boolean;
  /** Adds mockingbird, and gives anything the user should know about it; throws, saying what to add by hand, if it can't. */
  register: () => string | undefined;
};

export type AgentDeps = {
  home?: string;
  which?: (name: string) => string | null;
  run?: Run;
};
type Run = (argv: string[]) => { code: number; out: string };

/** Where a config is really kept: what a link points at, even when that isn't there yet. */
function targetOf(file: string): string {
  if (existsSync(file)) return realpathSync(file);
  let at = file;
  for (let n = 0; lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink(); n++) {
    if (n === 40) throw new Error(`${file} is a link that goes round in a circle.`);
    const dir = dirname(at);
    at = resolve(existsSync(dir) ? realpathSync(dir) : dir, readlinkSync(at));
  }
  return at;
}

/**
 * Written beside it and renamed over it, so a write cut short never leaves
 * half a config. A symlinked config (say, from a dotfiles folder) is written
 * where it points, and the file keeps its permissions: a private 0600 one
 * may hold the user's keys.
 */
function replace(file: string, text: string) {
  const target = targetOf(file);
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o644;
  mkdirSync(dirname(target), { recursive: true });
  // This process's own name: two setups at once can't trip on each other's file.
  const temp = `${target}.mockingbird-${process.pid}.tmp`;
  writeFileSync(temp, text, { mode });
  chmodSync(temp, mode);
  renameOver(temp, target);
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

/** A program named with a variable the agent fills in, as `${userHome}/…` or `%USERPROFILE%\…`. */
const hasVariable = (program: string) => /\$|%[^%]+%/.test(program);

/**
 * Whether a program is there. A path (either separator: Windows writes C:\...) must exist; a bare
 * name, be on the PATH. One with a variable in it can't be checked, so it isn't called gone.
 */
const programThere = (program: string, which: Which) =>
  hasVariable(program) || (/[\\/]/.test(program) ? existsSync(program) : !!which(program));

/** The program a config entry runs, and what it's given: through `cmd /c`, the ones after that. */
function runs(entry: unknown) {
  const { command, args } = (isTable(entry) ? entry : {}) as { command?: unknown; args?: unknown };
  const given: unknown[] = Array.isArray(args) ? args : args === undefined ? [] : [args];
  const viaCmd =
    typeof command === "string" &&
    /^cmd(\.exe)?$/i.test(command) &&
    String(given[0]).toLowerCase() === "/c";
  return viaCmd
    ? { viaCmd, program: given[1], args: given.slice(2) }
    : { viaCmd, program: command, args: given };
}

/**
 * Whether a config entry reaches a mockingbird that's there. One that runs a
 * .cmd directly doesn't count, so setup repairs it. A server the user reaches
 * by URL (`httpUrl` in Gemini CLI) runs no program here, so none can have gone.
 */
function works(entry: unknown, which: Which): boolean {
  if (isTable(entry) && [entry.url, entry.httpUrl].some((u) => typeof u === "string")) return true;
  const { viaCmd, program } = runs(entry);
  if (typeof program !== "string") return false;
  if (!viaCmd && /\.cmd$/i.test(program) && !hasVariable(program)) return false;
  return programThere(program, which);
}

/** The arguments setup writes, or none: a repair loses nothing of the user's. */
const plainArgs = (args: unknown[]) => !args.length || Bun.deepEquals(args, ["mcp"]);

/** Refuses to repair an entry with arguments of the user's own, saying what to change. */
function checkArgs(old: unknown, entry: Table, where: string) {
  const { program, args } = runs(old);
  if (plainArgs(args)) return;
  const want = JSON.stringify([...(entry.args as string[]).slice(0, -1), ...args]);
  throw new Error(
    `${where}: its mockingbird entry runs ${program}, which can't be started, with arguments of your own, ` +
      `so it was left alone. Make it run ${JSON.stringify(entry.command)} with args ${want}.`,
  );
}

/** Why a config couldn't be read: a byte order mark can't be seen in an editor, so it's named. */
const unread = (file: string, why: string) =>
  readFileSync(file).subarray(0, 3).toString("hex") === "efbbbf"
    ? "starts with a byte order mark (BOM)"
    : why;

/** A config's text, "" when there's none. One that isn't UTF-8 throws: writing it back would change it. */
const readText = (file: string) =>
  existsSync(file)
    ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(file))
    : "";

/**
 * A day for each call, in milliseconds. Left alone, Gemini CLI stops one after ten minutes, too soon
 * for a long video (#1407).
 */
const GEMINI_PATIENCE = { timeout: 86_400_000 };

/**
 * A JSON config with servers under `key`: Cursor's and Gemini CLI's `mcpServers`, VS Code's
 * `servers`. `patience` is what lets a call run long, for an agent that has such a setting.
 */
function jsonConfig(
  name: string,
  file: string,
  key: string,
  entry: Table,
  which: Which,
  patience?: Table,
): Agent {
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
      const by = JSON.stringify({ [key]: { mockingbird: { ...entry, ...patience } } });
      throw new Error(
        `${file} ${unread(file, "isn't plain JSON")}, so it was left alone. Add this to it: ${by}`,
      );
    }
  };
  // A limit of the user's own stays.
  const limited = (old: unknown) =>
    isTable(old) && Object.keys(patience ?? {}).every((k) => k in old);
  // An entry whose command has gone (moved, or uninstalled) doesn't count, so setup repairs it.
  let registered = false;
  let stopsLongCalls = false;
  try {
    const { old } = read();
    registered = works(old, which);
    stopsLongCalls = !!patience && registered && !limited(old);
  } catch {}
  return {
    name,
    where: file,
    registered,
    stopsLongCalls,
    register: () => {
      const { text, old } = read();
      const there = works(old, which);
      if (there && (!patience || limited(old))) return;
      if (!there) checkArgs(old, entry, file);
      const added = { ...(!there && entry), ...(!limited(old) && patience) };
      // The user's own settings in the entry (env, say) stay.
      const after = isTable(old)
        ? Object.entries(added).reduce(
            (t, [k, v]) => (Bun.deepEquals(old[k], v) ? t : setJson(t, [key, "mockingbird", k], v)),
            text,
          )
        : setJson(text, [key, "mockingbird"], added);
      try {
        replace(file, after);
      } catch (error) {
        const why = error instanceof Error ? error.message : error;
        const hand = there
          ? `Add ${JSON.stringify(patience)} to its mockingbird entry.`
          : `Add this to it: ${JSON.stringify({ [key]: { mockingbird: added } })}`;
        throw new Error(`${file} can't be written, so it was left alone (${why}). ${hand}`);
      }
    },
  };
}

/**
 * A day for each call. Left alone, Codex stops one after a minute, or five in its newest, and a long
 * video, or one that waits its turn (#1360), takes more (#1391).
 */
const PATIENCE = { tool_timeout_sec: 86_400 };

/** Codex's config.toml. */
function codexConfig(file: string, entry: Table, which: Which): Agent {
  const by = `Check that its [mcp_servers.mockingbird] runs ${JSON.stringify(entry.command)} with args ${JSON.stringify(entry.args)}.`;
  const read = () => {
    try {
      const text = readText(file);
      return { text, old: codexEntry(text) };
    } catch {
      throw new Error(
        `${file} ${unread(file, "can't be read as TOML")}, so it was left alone. ${by}`,
      );
    }
  };
  // A limit of the user's own stays.
  const limited = (old: unknown) => isTable(old) && "tool_timeout_sec" in old;
  // An unreadable config shows as not having mockingbird; register() then says why.
  let registered = false;
  let stopsLongCalls = false;
  try {
    const { old } = read();
    registered = works(old, which);
    stopsLongCalls = registered && !limited(old);
  } catch {}
  return {
    name: "Codex",
    where: file,
    registered,
    stopsLongCalls,
    register: () => {
      const { text, old } = read();
      const there = works(old, which);
      if (there && limited(old)) return;
      if (!there) checkArgs(old, entry, file);
      const after = setCodex(text, { ...(!there && entry), ...(!limited(old) && PATIENCE) });
      const hand = there ? "Add `tool_timeout_sec = 86400` to its mockingbird entry." : by;
      if (after === undefined) {
        throw new Error(
          `${file} has its MCP servers in a form this can't change, so it was left alone. ${hand}`,
        );
      }
      try {
        replace(file, after);
      } catch (error) {
        const why = error instanceof Error ? error.message : error;
        throw new Error(`${file} can't be written, so it was left alone (${why}). ${hand}`);
      }
    },
  };
}

/** An argument as it's typed in a shell. A Windows path has its backslashes as they are. */
const quoted = (arg: string) => {
  if (/^[\w./:-]+$/.test(arg)) return arg;
  return /^[A-Za-z]:\\/.test(arg) ? `"${arg}"` : `'${arg.replaceAll("'", "'\\''")}'`;
};

/** Claude Code, through its own `claude mcp`: its config holds much more than servers. */
function claudeCode(stdio: { command: string; args: string[] }, which: Which, run: Run): Agent {
  /** The entry Claude Code uses for mockingbird, or undefined when there's none. */
  const get = () => {
    const { out } = run(["claude", "mcp", "get", "mockingbird"]);
    const field = (name: string) =>
      out.match(new RegExp(`^ *${name}: *(.*?)\\s*$`, "m"))?.[1] ?? "";
    const command = field("Command");
    if (!command) return;
    // `cmd /c <path> mcp` on Windows. The path can hold spaces, so it ends at the first .cmd that
    // ends a word. Written another way, it can't be told from here, so it isn't called gone.
    const viaCmd = /^cmd(\.exe)?$/i.test(command);
    const [, program, args = ""] = viaCmd
      ? (field("Args").match(/^\/c\s+"?(.*?\.(?:cmd|bat|exe))"?(?:\s+(.*))?$/i) ?? [])
      : ["", command, field("Args")];
    return {
      command,
      program,
      args,
      there: !program || programThere(program, which),
      scope: field("Scope").split(" ")[0]?.toLowerCase(),
      // The heading is there for an entry with none too: `mcp add` saves an empty `env`.
      env: /^ *Environment:\s*[^\s=]+=/m.test(out),
    };
  };
  // `mcp list` shows servers from `claude mcp add` and from plugins alike.
  const { out } = run(["claude", "mcp", "list"]);
  const own = out.match(/^mockingbird:.*$/m)?.[0];
  let registered = !!own || /^plugin:[^\s:]+:mockingbird:/m.test(out);
  // Not connected can be a failure that passes, a folder that isn't trusted, or a server waiting
  // for approval, so it only counts against an entry whose program has gone. A plugin's entry is
  // the plugin's to fix.
  if (
    own &&
    !/\bConnected\b/.test(own.split(" - ").at(-1) ?? "") &&
    !/^plugin:[^\s:]+:mockingbird:/m.test(out)
  ) {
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
      let folders = false;
      for (let entry = get(), n = 0; entry && n < 2; entry = get(), n++) {
        if (entry.there) return;
        const { scope } = entry;
        // Removing it would lose settings `get` may not show in full, and .mcp.json is shared.
        const own = entry.args && entry.args !== "mcp" ? entry.args : undefined;
        if (own || entry.env || (scope !== "user" && scope !== "local")) {
          const why = own
            ? `It has arguments of your own (${own})`
            : entry.env
              ? "It has environment settings"
              : scope === "project"
                ? "It's in this folder's .mcp.json, which others may share"
                : "It isn't one of your own";
          throw new Error(
            `its mockingbird entry runs ${entry.program}, which is gone. ${why}, so it was left alone. ` +
              `Make it run ${JSON.stringify(stdio.command)} with args ${JSON.stringify(stdio.args)}${own ? ", and yours" : ""}.`,
          );
        }
        const r = run(["claude", "mcp", "remove", "--scope", scope, "mockingbird"]);
        if (r.code !== 0) throw new Error(`claude mcp remove failed: ${r.out.trim()}`);
        folders ||= scope === "local";
      }
      const r = run(add);
      if (r.code !== 0) {
        // An old entry may be gone by now, so say how to put the new one in.
        const typed = add.map(quoted).join(" ");
        throw new Error(
          `claude mcp add failed: ${r.out.trim()}. To add it yourself, run: ${typed}`,
        );
      }
      return folders
        ? "its old entry was for this folder only, and the new one is for all your projects"
        : undefined;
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
    const file = join(home, ".gemini", "settings.json");
    found.push(jsonConfig("Gemini CLI", file, "mcpServers", stdio, which, GEMINI_PATIENCE));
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
