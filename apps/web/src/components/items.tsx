import type { Item, Output } from "@mockingbird/wire";
import {
  Check,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  CircleStop,
  LoaderCircle,
  Paperclip,
  RotateCcw,
} from "lucide-react";
import { type ComponentProps, memo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type Step, toolLabel } from "@/lib/questions";
import { cn, fileName } from "@/lib/utils";
import { QuestionCard } from "./question";

type Of<K extends Item["kind"]> = Extract<Item, { kind: K }>;

type ItemProps = {
  item: Item;
  thread: string;
  streaming: boolean;
  step?: Step;
  /** The look board a question asks about (#420). */
  board?: Output;
};

/**
 * One item of a conversation. `streaming` marks the reply that's still arriving, `step` how a tool's row reads.
 * Drawn again only when something in it changed: a long conversation has thousands, and each
 * piece of a reply and each key typed asks for them all (#893).
 */
export const ItemView = memo(function ItemView({
  item,
  thread,
  streaming,
  step,
  board,
}: ItemProps) {
  switch (item.kind) {
    case "user":
      return <UserMessage item={item} />;
    case "text":
      return <AgentText text={item.text} streaming={streaming} />;
    case "tool":
      return <ToolRow item={item} step={step ?? { state: item.state }} />;
    case "question":
      return <QuestionCard item={item} thread={thread} board={board} />;
    case "end":
      return <TurnEnd item={item} done={step?.done ?? []} />;
  }
}, same);

/** An item that didn't change stays the same object, but `steps` makes every step anew, so steps go by value. */
function same(a: ItemProps, b: ItemProps): boolean {
  return (
    a.item === b.item &&
    a.thread === b.thread &&
    a.streaming === b.streaming &&
    a.board === b.board &&
    a.step?.state === b.step?.state &&
    a.step?.why === b.step?.why &&
    a.step?.done?.join("\n") === b.step?.done?.join("\n")
  );
}

function UserMessage({ item }: { item: Of<"user"> }) {
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 whitespace-pre-wrap text-primary-foreground [overflow-wrap:anywhere]">
        {item.text}
      </div>
      {item.files?.length ? (
        <ul className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {item.files.map((f) => (
            <li
              key={f}
              className="flex min-w-0 items-center gap-1 rounded-md border bg-card px-2 py-1 text-xs text-muted-foreground"
            >
              <Paperclip className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{fileName(f)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A web or mail link in a reply opens in a tab of its own, so the workspace stays where it was
 * (#416). The page it opens gets no hold on this one, and isn't told where it came from. Any other
 * link (a path in a project, a script) goes nowhere the browser can show, and would open the
 * workspace again in a new tab: its words stay as plain text.
 */
function Link({ node: _, ...props }: ComponentProps<"a"> & { node?: unknown }) {
  if (!/^(https?:|mailto:)/i.test(props.href ?? "")) return <span>{props.children}</span>;
  return <a {...props} target="_blank" rel="noopener noreferrer" />;
}

// Markdown parsing is the costly part of a long conversation, so a reply that didn't change isn't parsed again.
const AgentText = memo(function AgentText({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  return (
    <div className="md text-[15px]">
      <Markdown remarkPlugins={[remarkGfm]} components={{ a: Link }}>
        {text}
      </Markdown>
      {streaming && (
        <span
          className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-primary align-text-bottom"
          aria-hidden
        />
      )}
    </div>
  );
});

const STEP: Record<Step["state"], string> = {
  running: "Working",
  waiting: "Waiting for you",
  done: "Done",
  retried: "Tried again",
  stopped: "Stopped",
  failed: "Didn't work",
};

function ToolRow({ item, step }: { item: Of<"tool">; step: Step }) {
  const [open, setOpen] = useState(false);
  const detail = item.input !== undefined || item.output;
  const status = {
    running: (
      <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-label="Running" />
    ),
    waiting: <CircleHelp className="size-4 text-warning" aria-label="Waiting" />,
    done: <Check className="size-4 text-success" aria-label="Done" />,
    retried: <RotateCcw className="size-4 text-muted-foreground" aria-label="Tried again" />,
    stopped: <CircleStop className="size-4 text-muted-foreground" aria-label="Stopped" />,
    failed: <CircleAlert className="size-4 text-destructive" aria-label="Failed" />,
  }[step.state];
  return (
    <div
      className={cn(
        "rounded-lg border bg-card text-sm",
        step.state === "failed" && "border-destructive/40",
      )}
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        aria-expanded={detail ? open : undefined}
        disabled={!detail}
        onClick={() => setOpen((o) => !o)}
      >
        {status}
        <span className="min-w-0 flex-1 truncate font-medium">{toolLabel(item.name)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{STEP[step.state]}</span>
        {detail && (
          <ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
            aria-hidden
          />
        )}
      </button>
      {step.why && !open && (
        <p className="-mt-1 px-3 pb-2 pl-9 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {step.why}
        </p>
      )}
      {open && (
        <div className="grid gap-2 border-t px-3 py-2">
          {item.input !== undefined && (
            <Detail label="What it was given" text={pretty(item.input)} />
          )}
          {item.output && <Detail label="What came back" text={item.output} />}
        </div>
      )}
    </div>
  );
}

function Detail({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
        {text}
      </pre>
    </div>
  );
}

const pretty = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

function TurnEnd({ item, done }: { item: Of<"end">; done: string[] }) {
  if (item.reason === "finished") return null;
  if (item.reason === "stopped") {
    return (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <CircleStop className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          Stopped.{done.length > 0 && ` Done before the stop: ${done.join(", ")}.`} Send a message
          to carry on.
        </span>
      </p>
    );
  }
  return (
    <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div>
        <p className="font-medium">Something went wrong, so the agent stopped.</p>
        {item.error && <p className="text-muted-foreground">{item.error}</p>}
      </div>
    </div>
  );
}
