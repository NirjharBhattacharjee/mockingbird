import type { AgentInfo } from "./index.ts";

/**
 * The agents view (#394): which of the user's agents are ready, and what
 * they used. Every number is one the agent itself reported while it worked
 * on this computer. mockingbird shows them and limits nothing by them.
 */
export type AgentsReport = { agents: AgentStatus[]; usage: UsageReport };

/**
 * Tokens: what the agent read (`inputTokens`), what it wrote
 * (`outputTokens`) and what it read again from its cache (`cachedTokens`).
 * `costUsd` is there only when the agent reported a cost.
 */
export type Used = {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd?: number;
};

export type AgentStatus = AgentInfo & {
  /** What its program says its version is, when it's installed and says. */
  version?: string;
  /** What it last said about the user's plan while it worked, since mockingbird was opened. */
  limit?: AgentLimit;
  /** A sentence on what the agent doesn't report and where the user can look instead. */
  pointer: string;
};

/**
 * What an agent passed on from its provider about the user's plan. `window`
 * names the limit in plain words, such as "5-hour limit". `used` is how much
 * of it is gone, from 0 to 1. `resetsAt` and `at`, when the agent said it,
 * are ms since the epoch.
 */
export type AgentLimit = {
  state: "ok" | "near" | "reached";
  window: string;
  used?: number;
  resetsAt?: number;
  at: number;
};

export type UsageReport = {
  /** The last 14 days on this computer's calendar, oldest first, as YYYY-MM-DD. A day with nothing used is there too. */
  days: (Used & { day: string })[];
  /** Everything recorded, by model, the most used first. `agent` is the agent's name. */
  models: (Used & { agent: string; model: string })[];
  /** Everything recorded, by project and its threads, the most used first. */
  projects: (Used & {
    id: string;
    name: string;
    threads: (Used & { id: string; title: string })[];
  })[];
};
