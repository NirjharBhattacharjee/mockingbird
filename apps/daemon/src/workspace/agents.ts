import { statSync } from "node:fs";
import type { Agent, AgentEvent } from "@mockingbird/agents";
import type { Workspace } from "@mockingbird/store";
import type { AgentInfo, AgentLimit, AgentsReport, Effort } from "@mockingbird/wire";
import { report } from "./usage.ts";

/**
 * What mockingbird knows about each agent, and the agents view (#394):
 * which are installed, their versions, what each said about the user's plan
 * while it worked, and what they used. Nothing here calls out. The only
 * program it starts is the agent's own, to ask its version.
 */

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

type Known = {
  /** The program the user installs, which is also asked for its version. */
  command: string;
  /** What the program is called, in the sentence that says it's missing. */
  program: string;
  models?: string[];
  efforts?: Effort[];
  /** What it doesn't report, and where the user can look instead. Each place was checked in the program itself. */
  pointer: string;
};

/** The agents mockingbird knows. One it doesn't know has no choices to offer and is ready. */
const KNOWN: Record<string, Known> = {
  claude: {
    command: "claude",
    program: "Claude Code",
    models: ["sonnet", "opus", "haiku"],
    efforts: EFFORTS,
    pointer:
      "Claude tells mockingbird about your plan's limits only when something about them changes. See them any time with /usage in Claude Code.",
  },
  gemini: {
    command: "gemini",
    program: "Gemini CLI",
    pointer:
      "Gemini CLI needs a paid Gemini API key or Code Assist Standard or Enterprise: Google stopped serving it to personal accounts on 18 June 2026. mockingbird doesn't record what Gemini CLI used yet, or know what your plan allows. See a session's numbers with /stats in Gemini CLI.",
  },
  opencode: {
    command: "opencode",
    program: "OpenCode",
    pointer:
      "OpenCode doesn't tell mockingbird what it used in a way that adds up, or what your plan allows. See its numbers by running opencode stats in a terminal.",
  },
};

/** Where a program is on the PATH as it is now, not as it was when mockingbird started. */
const find = (command: string) => Bun.which(command, { PATH: process.env.PATH });

export function describe(a: Agent): AgentInfo {
  const k = KNOWN[a.id];
  const ready = !k || find(k.command) !== null;
  return {
    id: a.id,
    name: a.name,
    models: k?.models ?? [],
    efforts: k?.efforts ?? [],
    ready,
    ...(!ready && { why: `${k.program} isn't installed on this computer.` }),
  };
}

/**
 * What a program prints for `--version`, cut down to the version itself.
 * It's given `ms` to answer and then ended. A program that can't be started,
 * says nothing or takes too long has no version, and that's never an error.
 */
export async function readVersion(
  program: string,
  ms = 5000,
  args = ["--version"],
): Promise<string | undefined> {
  try {
    const p = Bun.spawn([program, ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: ms,
    });
    const said = await new Response(p.stdout).text();
    return said.match(/\d+(?:\.\d+)+[\w.+-]*/)?.[0].slice(0, 40);
  } catch {
    return undefined;
  }
}

/** A limit's name in plain words, from Claude's own word for it. */
const WINDOWS: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "weekly limit",
  seven_day_opus: "weekly limit for Opus",
  seven_day_sonnet: "weekly limit for Sonnet",
};

type LimitEvent = Extract<AgentEvent, { type: "limit" }>;
const STATES = ["ok", "near", "reached"];

/** How long the view waits for versions, in ms. One that comes later shows the next time. */
const WAIT = 1500;

export function agentsView(ws: Workspace, agents: Agent[]) {
  // ponytail: what an agent said about the plan is kept in memory, so it's gone when
  // mockingbird closes. A row in workspace.db would keep it, if that's missed.
  const limits = new Map<string, AgentLimit>();
  /** Each program's version, read once for the file it is now. */
  const versions = new Map<string, Promise<string | undefined>>();

  const version = (command: string): Promise<string | undefined> => {
    const program = find(command);
    if (!program) return Promise.resolve(undefined);
    // An update replaces the file, which is when it's asked again.
    const key = `${program}:${statSync(program, { throwIfNoEntry: false })?.mtimeMs}`;
    const known = versions.get(key) ?? readVersion(program);
    versions.set(key, known);
    return Promise.race([known, Bun.sleep(WAIT).then(() => undefined)]);
  };

  return {
    /**
     * Asks each installed agent its version now, so the agents view needn't wait for it the
     * first time it's opened (#570): some take a second to answer.
     */
    warm(): void {
      for (const a of agents) {
        const k = KNOWN[a.id];
        // One that can't be looked at now is asked again when the view opens; startup goes on.
        try {
          if (k && describe(a).ready) version(k.command).catch(() => {});
        } catch {}
      }
    },

    /** Keeps what an agent passed on about the user's plan, for showing. Nothing acts on it. */
    heard(agent: string, e: LimitEvent, at = Date.now()): void {
      if (!STATES.includes(e.state)) return;
      const window = typeof e.window === "string" ? WINDOWS[e.window] : undefined;
      const share = typeof e.used === "number" && e.used >= 0 && e.used <= 1;
      const resets =
        typeof e.resetsAt === "number" && Number.isFinite(e.resetsAt) && e.resetsAt > 0;
      limits.set(agent, {
        state: e.state,
        window: window ?? "plan limit",
        ...(share && { used: e.used }),
        ...(resets && { resetsAt: e.resetsAt }),
        at,
      });
    },

    async report(at = Date.now()): Promise<AgentsReport> {
      const projects = new Map(ws.projects(true).map((p) => [p.id, p.name]));
      const threads = new Map(ws.threads().map((t) => [t.id, t.title]));
      return {
        agents: await Promise.all(
          agents.map(async (a) => {
            const info = describe(a);
            const k = KNOWN[a.id];
            const v = k && info.ready ? await version(k.command) : undefined;
            const limit = limits.get(a.id);
            return {
              ...info,
              ...(v && { version: v }),
              ...(limit && { limit }),
              pointer:
                k?.pointer ?? `${a.name} doesn't tell mockingbird about a plan or its limits.`,
            };
          }),
        ),
        usage: report(
          ws.usage(),
          {
            agent: (id) => agents.find((a) => a.id === id)?.name ?? id,
            project: (id) => projects.get(id) ?? "A project that's gone",
            thread: (id) => threads.get(id) ?? "A deleted thread",
          },
          at,
        ),
      };
    },
  };
}

export type AgentsView = ReturnType<typeof agentsView>;
