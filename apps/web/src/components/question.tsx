import type { Answer, Item, Output } from "@mockingbird/wire";
import { CircleHelp } from "lucide-react";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { storeDraft, storedDraft } from "@/lib/drafts";
import {
  ASIDE,
  answerChoices,
  answeredText,
  type Choice,
  choicesOf,
  summarize,
  withOther,
} from "@/lib/questions";
import { cn, composing } from "@/lib/utils";
import { Button } from "./ui/button";

type Question = Extract<Item, { kind: "question" }>;

/** Something only the user can answer: a choice the agent offers, or a tool it wants to run. */
export function QuestionCard(props: { item: Question; thread: string; board?: Output }) {
  const { item, thread, board } = props;
  const w = useWorkspace();
  const [sending, setSending] = useState(false);
  const choices = choicesOf(item.tool, item.input);
  // Stopped or put aside: nobody answered. Not allowing a tool is an answer. A
  // no to a choice is only ever Stop or "Put aside", so old threads read right too.
  const unanswered = item.unanswered || (choices && item.answer?.allow === false);
  const reply = async (answer: Answer) => {
    setSending(true);
    await w.run(() => w.t.answer(thread, { question: item.id, answer }));
    setSending(false);
  };

  return (
    <section
      aria-label="A question for you"
      className={cn(
        "rounded-xl border bg-card p-4 shadow-xs",
        !item.answer && "border-warning/60 ring-1 ring-warning/30",
      )}
    >
      <div className="mb-3 flex items-center gap-2 text-sm font-medium">
        <CircleHelp className="size-4 text-warning" aria-hidden />
        {unanswered ? "Not answered" : item.answer ? "You answered" : "The agent needs you"}
      </div>
      {board && (
        <figure className="mb-3 grid gap-1.5">
          <video
            src={board.url}
            controls
            loop
            muted
            playsInline
            preload="metadata"
            aria-label="Look board"
            className="max-h-64 w-full rounded-md bg-viewer object-contain"
          />
          <figcaption className="text-xs text-muted-foreground">
            The look board, also in the video panel.
          </figcaption>
        </figure>
      )}
      {choices ? (
        <Choices
          // Two threads can number their questions alike, so the thread is part of the key.
          key={`${thread}:${item.id}`}
          draft={`${thread}:question:${item.id}`}
          closed={!!(item.answer || item.unanswered)}
          input={item.input}
          choices={choices}
          answer={item.answer}
          disabled={sending}
          onAnswer={reply}
        />
      ) : (
        <Permission item={item} disabled={sending} onAnswer={reply} />
      )}
    </section>
  );
}

type Half = { picked?: Record<string, string[]>; typed?: Record<string, string> };

/** The picks and typed text kept for a question not yet answered. */
function kept(key: string): Half {
  try {
    return JSON.parse(storedDraft(key) || "{}") ?? {};
  } catch {
    return {};
  }
}

function Choices(props: {
  /** Where a half-filled answer is kept, so it's there after another thread or a reload. */
  draft: string;
  /** Answered or put aside: nothing is left to keep. */
  closed: boolean;
  input: Record<string, unknown>;
  choices: Choice[];
  answer?: Answer;
  disabled: boolean;
  onAnswer: (a: Answer) => void;
}) {
  const [was] = useState(() => kept(props.draft));
  const [picked, setPicked] = useState(was.picked ?? {});
  /** What's typed under each question's Other (#419). */
  const [typed, setTyped] = useState(was.typed ?? {});
  useEffect(() => {
    const empty = !Object.keys(picked).length && !Object.keys(typed).length;
    storeDraft(props.draft, props.closed || empty ? "" : JSON.stringify({ picked, typed }));
  }, [props.draft, props.closed, picked, typed]);
  // One question with one answer goes the moment it's picked; anything more waits for "Send answers".
  const instant = props.choices.length === 1 && !props.choices[0]?.multiSelect;
  const pick = (c: Choice, label: string) => {
    if (instant) return props.onAnswer(answerChoices(props.input, { [c.question]: [label] }));
    const now = picked[c.question] ?? [];
    const next = c.multiSelect
      ? now.includes(label)
        ? now.filter((l) => l !== label)
        : [...now, label]
      : [label];
    setPicked({ ...picked, [c.question]: next });
    // A single choice picked replaces what was typed for it.
    if (!c.multiSelect) setTyped({ ...typed, [c.question]: "" });
  };
  const answers = withOther(props.choices, picked, typed);
  const complete = props.choices.every((c) => answers[c.question]?.length);
  const anyTyped = Object.values(typed).some((t) => t.trim());

  return (
    <div className="grid gap-4">
      {props.choices.map((c) => (
        <fieldset key={c.question} className="grid gap-2">
          <legend className="mb-2 text-[15px] font-medium">{c.question}</legend>
          {props.answer ? (
            props.answer.allow && (
              <p className="text-sm">
                <span className="rounded-md bg-secondary px-2 py-1">
                  {answeredText(props.answer, c.question)}
                </span>
              </p>
            )
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {c.options.map((o) => {
                const on = picked[c.question]?.includes(o.label);
                return (
                  <button
                    key={o.label}
                    type="button"
                    disabled={props.disabled}
                    aria-pressed={instant ? undefined : on}
                    data-picked={on}
                    onClick={() => pick(c, o.label)}
                    className={cn(
                      "tile grid gap-0.5 px-3 py-2 text-left text-sm disabled:pointer-events-none disabled:opacity-50",
                    )}
                  >
                    <span className="font-medium">{o.label}</span>
                    {o.description && (
                      <span className="text-xs text-muted-foreground">{o.description}</span>
                    )}
                  </button>
                );
              })}
              <label className="grid gap-1 text-sm sm:col-span-2">
                <span className="text-xs font-medium text-muted-foreground">Other</span>
                <input
                  type="text"
                  disabled={props.disabled}
                  value={typed[c.question] ?? ""}
                  placeholder="Type your own answer"
                  onChange={(e) => {
                    setTyped({ ...typed, [c.question]: e.target.value });
                    if (!c.multiSelect) setPicked({ ...picked, [c.question]: [] });
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || !complete || composing(e.nativeEvent)) return;
                    e.preventDefault();
                    props.onAnswer(answerChoices(props.input, answers));
                  }}
                  className="rounded-lg border bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
            </div>
          )}
        </fieldset>
      ))}
      {!props.answer && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={props.disabled} onClick={() => props.onAnswer(ASIDE)}>
            Put aside
          </Button>
          {(!instant || anyTyped) && (
            <Button
              disabled={!complete || props.disabled}
              onClick={() => props.onAnswer(answerChoices(props.input, answers))}
            >
              Send answers
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function Permission(props: { item: Question; disabled: boolean; onAnswer: (a: Answer) => void }) {
  const { item } = props;
  const lines = summarize(item.input);
  // No tool: the title is a yes-or-no question, not something asking to run.
  const [yes, no] = item.tool ? ["Allow", "Don't allow"] : ["Yes", "No"];
  return (
    <div className="grid gap-3">
      <p className="text-[15px] font-medium [overflow-wrap:anywhere]">{item.title}</p>
      {lines.length > 0 && (
        <ul className="grid gap-0.5 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {item.unanswered ? null : item.answer ? (
        <p className="text-sm">
          <span className="rounded-md bg-secondary px-2 py-1">
            {item.tool ? answeredText(item.answer) : item.answer.allow ? "Yes" : "No"}
          </span>
        </p>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            disabled={props.disabled}
            onClick={() => props.onAnswer({ allow: false })}
          >
            {no}
          </Button>
          <Button disabled={props.disabled} onClick={() => props.onAnswer({ allow: true })}>
            {yes}
          </Button>
        </div>
      )}
    </div>
  );
}
