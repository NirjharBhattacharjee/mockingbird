import { type Obj, obj, str } from "./jsonrpc.ts";
import type { AgentEvent, Answer } from "./types.ts";

type Question = Omit<Extract<AgentEvent, { type: "question" }>, "type" | "id">;

/** A request from Codex that only the user can answer, and the answers it takes. */
export type Ask = {
  /** What the user is asked, given the name of the tool each item is; nothing when there's nothing they could answer, which is a no. */
  ask(p: Obj, tool: (item: string) => string | undefined): Question | undefined;
  yes(p: Obj, a: Extract<Answer, { allow: true }>): unknown;
  no: unknown;
  stop: unknown;
};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Asks before something runs: the tool that wants to, and what it would do. */
const before =
  (kind: string): Ask["ask"] =>
  (p, tool) => {
    const name = tool(str(p.itemId) ?? "") ?? kind;
    const input: Obj = {};
    for (const k of ["command", "cwd", "reason", "grantRoot", "permissions"]) {
      if (p[k] != null) input[k] = p[k];
    }
    return { title: `Codex wants to use ${name}`, tool: name, input };
  };

const decision = (kind: string): Ask => ({
  ask: before(kind),
  yes: () => ({ decision: "accept" }),
  no: { decision: "decline" },
  stop: { decision: "cancel" },
});

/** Each request Codex 0.179 sends that the user answers, by method. Any other gets a no. */
export const ASKS: Record<string, Ask> = {
  "item/commandExecution/requestApproval": decision("command"),
  "item/fileChange/requestApproval": decision("edit"),
  // ponytail: the narrowest grant there is lasts the turn; a yes asks again next turn.
  "item/permissions/requestApproval": {
    ask: before("permissions"),
    yes: (p) => ({ permissions: obj(p.permissions), scope: "turn" }),
    no: { permissions: {}, scope: "turn" },
    stop: { permissions: {}, scope: "turn" },
  },
  // A tool server's own yes-or-no question, such as mockingbird's "is this look approved?".
  // Codex drops schema fields it doesn't know and keeps `_meta`, so the look's stem comes there.
  // A question that sends the user to a web page is declined, as the Claude driver does.
  "mcpServer/elicitation/request": {
    ask: (p) => {
      if (p.mode === "url") return undefined;
      const look =
        obj(p._meta)["x-mockingbird-look"] ?? obj(p.requestedSchema)["x-mockingbird-look"];
      return {
        title: str(p.message) ?? "",
        tool: "",
        input: typeof look === "string" ? { look } : {},
      };
    },
    yes: () => ({ action: "accept", content: {}, _meta: null }),
    no: { action: "decline", content: null, _meta: null },
    stop: { action: "cancel", content: null, _meta: null },
  },
  // Codex's own questions, as the choices card the conversation already draws: each answer is
  // the label picked, or the words typed, keyed by the question's words.
  // ponytail: a secret's answer would be kept in the conversation, so one with a secret isn't asked.
  "item/tool/requestUserInput": {
    ask: (p) => {
      const qs = list(p.questions).map(obj);
      if (!qs.length || qs.some((q) => q.isSecret)) return undefined;
      const questions = qs.map((q) => ({
        question: str(q.question) ?? "",
        header: str(q.header),
        options: list(q.options).map((o) => ({
          label: str(obj(o).label) ?? "",
          description: str(obj(o).description),
        })),
        multiSelect: false,
      }));
      return {
        title: "Codex has a question for you",
        tool: "AskUserQuestion",
        input: { questions },
      };
    },
    yes: (p, a) => {
      const picked = obj(a.input?.answers);
      const answers: Obj = {};
      for (const q of list(p.questions).map(obj)) {
        const said = picked[str(q.question) ?? ""];
        answers[str(q.id) ?? ""] = { answers: said == null ? [] : [String(said)] };
      }
      return { answers };
    },
    no: { answers: {} },
    stop: { answers: {} },
  },
};
