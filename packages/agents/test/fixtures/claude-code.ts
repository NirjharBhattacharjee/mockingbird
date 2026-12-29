import { appendFileSync, writeFileSync } from "node:fs";

/**
 * Stands in for Claude Code, as far as the Agent SDK can tell: it answers the
 * SDK's opening request and a request to stop, and runs a program of its own.
 * What it does comes as JSON in FAKE_CLAUDE.
 */
const plan = JSON.parse(process.env.FAKE_CLAUDE ?? "{}") as {
  /** Where it writes its pid, its program's, what it was started with, and what it was asked. */
  file: string;
  /** Neither a request to stop, a closed input nor SIGTERM ends it. */
  deaf?: boolean;
  /** Logs this and fails, if it's asked to go on with a conversation. */
  lost?: string;
  /** Logs this and fails at once. */
  fails?: string;
};
const say = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
const note = (what: string) => appendFileSync(`${plan.file}-asked`, `${what}\n`);
const result = { type: "result", subtype: "success", is_error: false, result: "", modelUsage: {} };

writeFileSync(`${plan.file}-args`, JSON.stringify(process.argv.slice(2)));
const error = process.argv.some((a) => a.startsWith("--resume"))
  ? (plan.lost ?? plan.fails)
  : plan.fails;
if (error) {
  process.stderr.write(`${error}\n`);
  process.exit(1);
}

const program = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
  stdio: ["ignore", "ignore", "ignore"],
});
writeFileSync(`${plan.file}-program`, String(program.pid));
writeFileSync(`${plan.file}-claude`, String(process.pid));
if (plan.deaf) {
  process.on("SIGTERM", () => note("SIGTERM"));
  setInterval(() => {}, 1000);
}
for await (const line of console) {
  if (!line.trim()) continue;
  const m = JSON.parse(line);
  if (m.type === "control_request") {
    const { subtype } = m.request;
    note(subtype);
    if (subtype === "interrupt" && plan.deaf) continue;
    const answer = { commands: [], mcp_servers_applied: true };
    const response = { subtype: "success", request_id: m.request_id, response: answer };
    say({ type: "control_response", response });
    if (subtype === "interrupt") say({ ...result, session_id: "s-1" });
  } else if (m.type === "user") {
    say({ type: "system", subtype: "init", session_id: "s-1" });
    if (plan.lost) say({ ...result, session_id: "s-1" });
  }
}
note("closed");
if (!plan.deaf) process.exit(0);
