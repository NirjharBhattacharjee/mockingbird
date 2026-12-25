import type { Answer, Message } from "./types.ts";

/**
 * The client on the other end of the pipe (#321): what it said it can do at
 * initialize, and the requests the server sends it, each with an id of its
 * own, waiting for their replies.
 */
export class Client {
  private elicits = false;
  private closed = false;
  private next = 0;
  private waiting = new Map<string, (reply: Message) => void>();
  /** The client's tool calls still running, by request id, so it can cancel one. */
  private running = new Map<string, AbortController>();

  constructor(private send: (message: object) => void) {}

  /** What `initialize` said: elicitation needs the capability and MCP 2025-06-18 or later. */
  started(params: Message["params"], version: string) {
    this.elicits = !!params?.capabilities?.elicitation && version >= "2025-06-18";
  }

  /** A reply to one of the server's requests: hands it to whoever is waiting. */
  receive(reply: Message) {
    const resolve = this.waiting.get(String(reply.id));
    this.waiting.delete(String(reply.id));
    resolve?.(reply);
  }

  /** A tool call starts: its signal aborts if the client cancels it. */
  begin(id: string | number): AbortSignal {
    const controller = new AbortController();
    this.running.set(String(id), controller);
    return controller.signal;
  }

  end(id: string | number) {
    this.running.delete(String(id));
  }

  /** `notifications/cancelled`: an id that isn't running (done, or never sent) is ignored. */
  cancel(id: unknown) {
    if (typeof id === "string" || typeof id === "number") this.running.get(String(id))?.abort();
  }

  /**
   * SIGTERM, as the workspace stops an engine (#729), or Ctrl-C or a closed
   * terminal, cancels every call and every open question, so the programs
   * each call started in a process group of its own die too. Exits once
   * `calls` have cleaned up, or after three seconds for a call that started
   * a program some other way. A client that only closes stdin still gets its
   * answers. Gives what stops listening.
   */
  cancelOnTerm(calls: Set<Promise<void>>): () => void {
    // SIGKILL can't be caught: `killOnAbort` has what ends the programs then (#827).
    const term = () => {
      for (const controller of this.running.values()) controller.abort();
      this.close();
      void Promise.race([Promise.all(calls), Bun.sleep(3000)]).finally(() => process.exit(143));
    };
    const signals = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
    // A closed terminal hangs up twice, the system and its shell (zsh): the second mustn't
    // end the server while it's still cleaning up (#1272).
    for (const signal of signals) {
      process[signal === "SIGHUP" ? "on" : "once"](signal, term);
    }
    return () => {
      for (const signal of signals) process.off(signal, term);
    };
  }

  /** The client went away: every question still open counts as cancelled. */
  close() {
    this.closed = true;
    for (const [id, resolve] of this.waiting) resolve({ jsonrpc: "2.0", id, error: {} });
    this.waiting.clear();
  }

  /**
   * Asks the user, through the client and not the model, a yes-or-no
   * question; undefined when the client can't. An error back, or no client
   * any more, is a cancel.
   */
  get ask(): ((question: string, look?: string) => Promise<Answer>) | undefined {
    if (!this.elicits) return undefined;
    return (question, look) =>
      new Promise((resolve) => {
        if (this.closed) return resolve("cancel");
        const id = `mockingbird-${++this.next}`;
        this.waiting.set(id, (reply) => {
          const action = reply.result?.action;
          resolve(action === "accept" || action === "decline" ? action : "cancel");
        });
        // No fields: the client shows the question with its accept and decline buttons.
        // The look's stem rides along unshown, so the workspace can put its board on the card (#420).
        // Codex keeps `_meta` and drops schema fields it doesn't know, so it goes in both (#701).
        const stem = look ? { "x-mockingbird-look": look } : undefined;
        const requestedSchema = { type: "object", properties: {}, ...stem };
        const params = { message: question, requestedSchema, ...(stem && { _meta: stem }) };
        this.send({ jsonrpc: "2.0", id, method: "elicitation/create", params });
      });
  }
}
