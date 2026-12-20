import { list, type Obj, obj, str } from "./jsonrpc.ts";
import type { AgentEvent, Answer } from "./types.ts";

type Question = Omit<Extract<AgentEvent, { type: "question" }>, "type" | "id">;

/** A request from Codex that only the user can answer, and the answers it takes. */
export type Ask = {
  /** What the user is asked, given the name of the tool each item is; nothing when there's nothing they could answer, which is a no. */
  ask(p: Obj, tool: (item: string) => string | undefined): Question | undefined;
  /** A line for the conversation when `ask` gives nothing because it can't be put to the user. */
  aside?(p: Obj): string | undefined;
  yes(p: Obj, a: Extract<Answer, { allow: true }>): unknown;
  /** The user's no, with the words they put aside the question with, if any. */
  no(p: Obj, message?: string): unknown;
  stop: unknown;
};

/** `base`, or `base (2)`, `base (3)`... when `seen` has it: so two that read the same stay apart. */
const unique = (seen: Set<string>, base: string): string => {
  let key = base;
  for (let n = 2; seen.has(key); n++) key = `${base} (${n})`;
  seen.add(key);
  return key;
};

/**
 * Codex's questions, each with the words the card shows (the answer is picked by them) and the
 * id Codex takes the answer by. Both are made unique, since a card can repeat a question's words
 * and Codex can leave out an id.
 */
const questionsOf = (p: Obj) => {
  const texts = new Set<string>();
  const ids = new Set<string>();
  return list(p.questions)
    .map(obj)
    .map((q, i) => ({
      q,
      text: unique(texts, str(q.question) || `Question ${i + 1}`),
      id: unique(ids, str(q.id) || `question${i + 1}`),
    }));
};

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
  no: () => ({ decision: "decline" }),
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
    no: () => ({ permissions: {}, scope: "turn" }),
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
    no: () => ({ action: "decline", content: null, _meta: null }),
    stop: { action: "cancel", content: null, _meta: null },
  },
  // Codex's own questions, as the choices card the conversation already draws: each answer is
  // the label picked, or the words typed, keyed by the question's words.
  // ponytail: a secret's answer would be kept in the conversation, so one with a secret isn't asked.
  "item/tool/requestUserInput": {
    ask: (p) => {
      const qs = questionsOf(p);
      if (!qs.length || qs.some(({ q }) => q.isSecret)) return undefined;
      const questions = qs.map(({ q, text }) => ({
        question: text,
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
    aside: (p) =>
      questionsOf(p).some(({ q }) => q.isSecret)
        ? "Codex asked for a secret, such as a password or a key. It isn't asked here, since this conversation would keep the answer. Answer it in a terminal."
        : undefined,
    yes: (p, a) => {
      const picked = obj(a.input?.answers);
      const answers: Obj = {};
      for (const { text, id } of questionsOf(p)) {
        const said = picked[text];
        answers[id] = { answers: said == null ? [] : [String(said)] };
      }
      return { answers };
    },
    // Said for every question, so Codex can tell a card put aside from one answered with nothing.
    no: (p, message) => {
      const answers: Obj = {};
      if (message) for (const { id } of questionsOf(p)) answers[id] = { answers: [message] };
      return { answers };
    },
    stop: { answers: {} },
  },
};
