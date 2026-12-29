import type { Bar, CaptionWord, HandOp, Thread } from "@mockingbird/wire";
import { CircleAlert } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { captionLines, fixOf } from "@/lib/caption-words";
import { useWorkspace } from "@/lib/context";
import { onBar } from "@/lib/on-bar";
import { cn, composing } from "@/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/**
 * The captions, selected (#408): their words as lines, each one a button.
 * Pressing a word goes to it in the player and opens a field to fix it, and
 * the fix is one change by hand, a version of its own like any other.
 */
export function CaptionWords(props: {
  thread: Thread;
  video: string;
  clips: Bar[];
  /** The newest version: the words are read again when it changes. */
  version?: string;
  /** The words fixed so far: a fix can be in the video with no version saved of it (#454). */
  fixes?: string;
  /** Whether they're the engine's line, which can be moved; a page's can't (#1322). */
  movable: boolean;
  disabled: boolean;
  locked: boolean;
  onSeek: (seconds: number) => void;
  onOps: (ops: HandOp[]) => void;
}) {
  const { t } = useWorkspace();
  const alert = useId();
  const [words, setWords] = useState<CaptionWord[]>();
  const [error, setError] = useState<string>();
  const [picked, setPicked] = useState<CaptionWord>();
  const [typed, setTyped] = useState("");
  const [why, setWhy] = useState<string>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version may have new words.
  useEffect(() => {
    let alive = true;
    setError(undefined);
    // A word picked is of the words before: its clip and time may name another word now.
    // A fix saved closes it this way too, and one refused leaves it open to try again.
    setWords(undefined);
    setPicked(undefined);
    setWhy(undefined);
    t.captions(props.thread.id, props.video).then(
      (r) => alive && setWords(r.words),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [t, props.thread.id, props.video, props.version, props.fixes]);

  const pick = (w: CaptionWord) => {
    setPicked(w);
    setTyped(w.word);
    setWhy(undefined);
    const clip = props.clips.find((c) => c.id === w.clip);
    // One a J or L cut has said over the clip beside its own is shown there.
    const own = clip && w.at >= 0 && w.at <= clip.length;
    props.onSeek(onBar(own ? clip : undefined, w.t));
  };
  // The same function each time, so the lines aren't drawn again for it. A press runs the newest `pick`.
  const newest = useRef(pick);
  newest.current = pick;
  const onPick = useCallback((w: CaptionWord) => newest.current(w), []);
  const fix = () => {
    if (!picked || props.disabled) return;
    const asked = fixOf(picked, typed);
    if (typeof asked === "string") return setWhy(asked);
    if (asked) props.onOps([asked]);
    else setPicked(undefined);
  };

  return (
    <section
      aria-label="Captions"
      className="grid gap-2 rounded-lg border bg-card p-3 text-card-foreground in-[.dock]:rounded-none in-[.dock]:border-0 in-[.dock]:bg-transparent in-[.dock]:p-0"
    >
      <h3 className="flex text-sm font-medium">
        <span className="rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground in-[.dock]:bg-transparent in-[.dock]:p-0 in-[.dock]:text-sm in-[.dock]:font-semibold in-[.dock]:text-foreground">
          Captions
        </span>
      </h3>
      <p className="text-xs text-muted-foreground">
        The words on screen as they're spoken. Select a word that was heard wrong to fix it.
        {props.movable && " To move the captions, drag them up or down in the picture."}
      </p>
      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {error}
        </p>
      ) : !words ? (
        <p className="text-xs text-muted-foreground">Reading the words…</p>
      ) : words.length === 0 ? (
        <p className="text-xs text-muted-foreground">No words are said in this video.</p>
      ) : (
        <Lines words={words} picked={picked} locked={props.locked} onPick={onPick} />
      )}
      {picked && (
        <div className="flex items-center gap-2">
          <Input
            aria-label="Fixed word"
            data-hand="Fixed word"
            aria-invalid={!!why}
            aria-describedby={why ? alert : undefined}
            autoFocus
            maxLength={100}
            disabled={props.locked}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              // Enter that picks a word in an input method isn't the end of the word.
              if (e.key === "Enter" && !composing(e.nativeEvent)) fix();
              if (e.key === "Escape") setPicked(undefined);
            }}
          />
          <Button size="sm" data-hand="Fix word" disabled={props.disabled} onClick={fix}>
            Fix
          </Button>
        </div>
      )}
      {why && (
        <p id={alert} role="alert" className="text-sm">
          {why}
        </p>
      )}
    </section>
  );
}

const same = (a?: CaptionWord, b?: CaptionWord) => a?.clip === b?.clip && a?.at === b?.at;

/**
 * The words, drawn again only when one of them, the one picked or the lock changes. While the
 * video plays, all around them is drawn every frame, and an hour of speech is 9,000 words (#944).
 */
const Lines = memo(function Lines(props: {
  words: CaptionWord[];
  picked?: CaptionWord;
  locked: boolean;
  onPick: (w: CaptionWord) => void;
}) {
  return (
    <div className="grid max-h-56 gap-1 overflow-y-auto text-sm" data-captions>
      {captionLines(props.words).map((line) => (
        <p key={`${line[0]?.clip}@${line[0]?.at}`} className="leading-relaxed">
          {line.map((w, i) => (
            <Fragment key={`${w.clip}@${w.at}`}>
              {i > 0 && " "}
              <button
                type="button"
                data-word={w.word}
                aria-pressed={same(w, props.picked)}
                disabled={props.locked}
                className={cn(
                  "rounded px-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  same(w, props.picked) && "bg-primary text-primary-foreground hover:bg-primary",
                )}
                onClick={() => props.onPick(w)}
              >
                {w.word}
              </button>
            </Fragment>
          ))}
        </p>
      ))}
    </div>
  );
});
