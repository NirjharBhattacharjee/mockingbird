/**
 * One conversation in mockingbird's workspace, as its page would have it, and
 * what came out (#1025): starts a server, sends the words, answers what's
 * asked and collects the clip. It knows nothing of shots or judges.
 */
import { join } from "node:path";
import {
  type Answer,
  apply,
  type Item,
  type Output,
  type ServerMessage,
} from "../packages/wire/src/index.ts";

export type Ask = {
  /** Starts the server: `mockingbird workspace --json`, or a stand-in that prints the same line. */
  command: string[];
  /** Must set MOCKINGBIRD_HOME and MOCKINGBIRD_PROJECTS: the server never works in the user's own. */
  env: Record<string, string>;
  cwd: string;
  text: string;
  agent: string;
  model?: string;
  effort?: string;
  /** How long it may take, in minutes. */
  minutes: number;
};

export type Conversation = {
  items: Item[];
  /** The newest finished video, or the newest draft when that's all there is; never a look board. */
  clip?: Uint8Array;
  /** There's a video, and the server didn't give it. */
  unread?: true;
  minutes: number;
  /** Tools the agent asked to use, and questions for the user: each got a yes, or "You choose". */
  asked: { permissions: number; questions: number };
  end: "finished" | "failed" | "late";
  error?: string;
  costUsd?: number;
  /** The models it worked with, as the agent names them. */
  models: string[];
};

type Question = Extract<Item, { kind: "question" }>;
const CHOOSE = "You choose.";
const GONE = "The workspace stopped before the conversation ended.";
/** How often an agent that stops without a finished video is told to choose and go on. */
const NUDGES = 5;
/** What's taken from the server at most, and how long it may take: an agent's programs can stand in for it. */
const [MOST, WAIT_MS] = [500 << 20, 60_000];

/** An answer's bytes, up to `most`. */
export async function bytesOf(r: Response, most = MOST): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of r.body ?? []) {
    size += part.length;
    if (size > most) throw new Error("The workspace sent more than a video can be.");
    parts.push(part);
  }
  return new Uint8Array(Buffer.concat(parts));
}

/** Yes to a tool; "You choose" to each question for the user. */
export function answerTo(q: Pick<Question, "tool" | "input">): Answer {
  if (q.tool !== "AskUserQuestion") return { allow: true };
  const asked = (q.input.questions ?? []) as { question: string }[];
  const answers = Object.fromEntries(asked.map((a) => [a.question, CHOOSE]));
  return { allow: true, input: { ...q.input, answers } };
}

/** The first line the server prints, or why there's none. */
async function address(server: Bun.Subprocess<"pipe", "pipe", "pipe">, limitMs: number) {
  const late = setTimeout(() => server.kill("SIGKILL"), limitMs);
  let said = "";
  try {
    const text = new TextDecoder();
    for await (const bytes of server.stdout) {
      said += text.decode(bytes, { stream: true });
      if (said.includes("\n")) {
        const { port, token } = JSON.parse(said);
        return { port: Number(port), token: String(token) };
      }
    }
  } finally {
    clearTimeout(late);
  }
  const why = (await new Response(server.stderr).text()).trim().slice(-600);
  throw new Error(`The workspace didn't start. ${why}`.trim());
}

export async function converse(o: Ask): Promise<Conversation> {
  const { command, env, cwd } = o;
  const pipes = { stdin: "pipe", stdout: "pipe", stderr: "pipe" } as const;
  const server = Bun.spawn(command, { env, cwd, ...pipes });
  let socket: WebSocket | undefined;
  try {
    const { port, token } = await address(server, 60_000);
    // Read, so a full pipe can't hold it up, and not kept.
    server.stderr.pipeTo(new WritableStream()).catch(() => {});
    const at = `127.0.0.1:${port}`;
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const call = async (path: string, body?: object) => {
      const url = new URL(path, `http://${at}`);
      if (url.host !== at) throw new Error("The workspace named an address that isn't its own.");
      const r = await fetch(url, {
        ...{ headers, redirect: "error", signal: AbortSignal.timeout(WAIT_MS) },
        ...(body && { method: "POST", body: JSON.stringify(body) }),
      }).catch(() => {
        throw new Error(GONE);
      });
      if (!r.ok) throw new Error(`${path} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return r;
    };
    const post = async (path: string, body: object) =>
      (await (await call(path, body)).json()) as Record<string, string>;

    const { project } = await post("/api/projects", { name: "eval" });
    const { agent, model, effort } = o;
    const { thread = "" } = await post(`/api/projects/${project}/threads`, {
      agent,
      model,
      effort,
    });
    const thr = `/api/threads/${thread}`;

    let items: Item[] = [];
    let running = false;
    let failed: Error | undefined;
    let wake = () => {};
    const answered = new Set<string>();
    const asked = { permissions: 0, questions: 0 };
    const fail = (e: unknown) => {
      failed ??= e as Error;
      wake();
    };
    const answer = (list: Item[]) => {
      for (const q of list) {
        if (q.kind !== "question" || q.answer || answered.has(q.id)) continue;
        answered.add(q.id);
        asked[q.tool && q.tool !== "AskUserQuestion" ? "permissions" : "questions"]++;
        // One that was taken back meanwhile is refused, and the turn goes on without it.
        post(`${thr}/answer`, { question: q.id, answer: answerTo(q) }).catch(() => {});
      }
    };
    // Bun's WebSocket takes headers, which the DOM's type doesn't know.
    socket = new WebSocket(`ws://${at}/api/ws`, { headers } as unknown as string[]);
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(String(data)) as ServerMessage;
      items = apply(items, thread, m);
      if (m.type === "state") {
        const all = m.state.projects.flatMap((p) => p.threads);
        running = all.find((t) => t.id === thread)?.running ?? false;
      }
      answer(items);
      wake();
    };
    socket.onclose = () => fail(new Error(GONE));
    await new Promise<void>((open) => {
      if (socket) socket.onopen = () => open();
      wake = open;
    });
    socket.send(JSON.stringify({ type: "watch", thread }));

    const [start, limit] = [performance.now(), o.minutes * 60_000];
    const left = () => limit - (performance.now() - start);
    /** Sends `text` and waits for the turn's end, which this gives, or nothing when time is up. */
    const turn = async (text: string) => {
      const before = items.filter((i) => i.kind === "end").length;
      await post(`${thr}/send`, { text });
      for (;;) {
        if (failed) throw failed;
        const ends = items.filter((i) => i.kind === "end");
        if (ends.length > before && !running) return ends.at(-1);
        if (left() <= 0) return;
        await new Promise<void>((next) => {
          const timer = setTimeout(next, left());
          wake = () => {
            clearTimeout(timer);
            next();
          };
        });
      }
    };
    const newest = async () => {
      const { outputs = [] } = (await (await call(`${thr}/video`)).json()) as {
        outputs?: Pick<Output, "url" | "board" | "draft">[];
      };
      const videos = outputs.filter((out) => !out.board);
      return videos.find((out) => !out.draft) ?? videos[0];
    };

    let end = await turn(o.text);
    let out = await newest();
    // Whatever it said: a question can stand anywhere in a message, and a draft isn't the shot.
    const more = () => end?.reason === "finished" && (!out || out.draft);
    for (let n = 0; n < NUDGES && more(); n++) {
      asked.questions++;
      end = await turn(CHOOSE);
      out = await newest();
    }
    const minutes = (performance.now() - start) / 60_000;
    const good = end?.reason === "finished";
    const clip =
      good && out
        ? await call(out.url)
            .then(bytesOf)
            .catch(() => null)
        : undefined;
    const usage = await call("/api/agents")
      .then(
        (r) => r.json() as Promise<{ usage?: { models?: { model: string; costUsd?: number }[] } }>,
      )
      .catch(() => undefined);
    const used = usage?.usage?.models ?? [];
    const costs = used.flatMap((m) => m.costUsd ?? []);
    return {
      items,
      clip: clip ?? undefined,
      ...(clip === null && { unread: true as const }),
      minutes,
      asked,
      models: used.map((m) => m.model),
      end: good ? "finished" : end ? "failed" : "late",
      ...(end && !good && { error: end.error ?? `The turn was ${end.reason}.` }),
      ...(costs.length && { costUsd: costs.reduce((a, b) => a + b, 0) }),
    };
  } finally {
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    // It stops when its input closes. One with a turn that hangs doesn't, and is ended.
    server.stdin.end();
    const late = setTimeout(() => server.kill("SIGKILL"), 2000);
    await server.exited;
    clearTimeout(late);
  }
}

/** The workspace's command in the checkout at `engine`. */
export const workspaceCommand = (engine: string): string[] => {
  if (process.env.CI || process.env.NODE_ENV === "test") {
    throw new Error("A real agent is never started in CI or by a test.");
  }
  return [process.execPath, join(engine, "apps/daemon/src/cli.ts"), "workspace", "--json"];
};
