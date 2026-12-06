/** How far a call has got: `done` out of `total`, in the tool's own units. */
export type Progress = (done: number, total: number, message?: string) => void;

/** What a running tool can do besides return: report progress to the client. */
export type Call = { progress: Progress };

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
    name?: string;
    arguments?: Record<string, unknown>;
    _meta?: { progressToken?: string | number };
  };
};
