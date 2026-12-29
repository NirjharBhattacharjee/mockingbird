/** How far a call has got: `done` out of `total`, in the tool's own units. */
export type Progress = (done: number, total: number, message?: string) => void;

/** What the user did with a question the engine asked them (MCP elicitation). */
export type Answer = "accept" | "decline" | "cancel";

/**
 * What a running tool can do besides return: report progress to the client,
 * and, when the client can show the user a question, `ask` them (#321).
 */
/** `look` is the file stem of a look the question is about, so a page can show its board; never shown as text. */
export type Call = {
  progress: Progress;
  ask?: (question: string, look?: string) => Promise<Answer>;
  /**
   * Puts a JPEG in the reply beside the tool's text, for a client that can't open the file (#969),
   * with `label` in words before it when there are several to tell apart. False when it would make
   * the reply bigger than clients take, and it was left out.
   */
  show?: (jpeg: string, label?: string) => boolean;
};

export type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  run: (args: Record<string, unknown>, call?: Call) => Promise<string>;
};

/**
 * A ready-made request the user can pick in their client, which tells the
 * client's model how to use the tools for one job.
 */
export type Prompt = {
  name: string;
  description: string;
  arguments: { name: string; description: string; required: boolean }[];
  text: (args: Record<string, unknown>) => string;
};

export type Message = {
  jsonrpc: "2.0";
  id?: number | string;
  method?: string;
  params?: {
    protocolVersion?: string;
    capabilities?: { elicitation?: object };
    name?: string;
    arguments?: Record<string, unknown>;
    _meta?: { progressToken?: string | number };
    /** `notifications/cancelled`: the request to stop. */
    requestId?: string | number;
  };
  /** A reply to a request the server sent. */
  result?: { action?: string };
  error?: object;
};
