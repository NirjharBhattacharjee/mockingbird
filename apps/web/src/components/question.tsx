import type { Answer, Item } from "@mockingbird/wire";
import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "@/lib/context";
import { answerChoices, answeredText, type Choice, choicesOf, summarize } from "@/lib/questions";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

type Question = Extract<Item, { kind: "question" }>;

/** Something only the user can answer: a choice the agent offers, or a tool it wants to run. */
export function QuestionCard({ item, thread }: { item: Question; thread: string }) {
  const w = useWorkspace();
  const [sending, setSending] = useState(false);
  const choices = choicesOf(item.tool, item.input);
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
        {item.answer ? "You answered" : "The agent needs you"}
      </div>
      {choices ? (
        <Choices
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

function Choices(props: {
  input: Record<string, unknown>;
  choices: Choice[];
  answer?: Answer;
  disabled: boolean;
  onAnswer: (a: Answer) => void;
}) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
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
  };
  const complete = props.choices.every((c) => picked[c.question]?.length);

  return (
    <div className="grid gap-4">
      {props.choices.map((c) => (
        <fieldset key={c.question} className="grid gap-2">
          <legend className="mb-2 text-[15px] font-medium">{c.question}</legend>
          {props.answer ? (
            <p className="text-sm">
              <span className="rounded-md bg-secondary px-2 py-1">
                {answeredText(props.answer, c.question)}
              </span>
            </p>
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
                    onClick={() => pick(c, o.label)}
                    className={cn(
                      "grid gap-0.5 rounded-lg border bg-background px-3 py-2 text-left text-sm outline-none hover:border-primary/60 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                      on && "border-primary bg-primary/5",
                    )}
                  >
                    <span className="font-medium">{o.label}</span>
                    {o.description && (
                      <span className="text-xs text-muted-foreground">{o.description}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>
      ))}
      {!props.answer && !instant && (
        <div className="flex justify-end">
          <Button
            disabled={!complete || props.disabled}
            onClick={() => props.onAnswer(answerChoices(props.input, picked))}
          >
            Send answers
          </Button>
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
      {item.answer ? (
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
