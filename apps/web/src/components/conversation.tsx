import type { Item, Output, Thread } from "@mockingbird/wire";
import { LoaderCircle } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { doing, elapsed, steps } from "@/lib/questions";
import { clearSent, takeSent } from "@/lib/sent";
import { cn } from "@/lib/utils";
import { boardFor } from "@/lib/video";
import { ItemView } from "./items";

/**
 * A thread's conversation, scrolled to its newest words: the open thread's
 * and the side chat's. `className` sets the column's width and padding.
 */
export function Conversation(props: {
  thread: Thread;
  items: Item[];
  /** The thread's renders, newest first: a look board goes on the question about it. */
  outputs?: Output[];
  children?: ReactNode;
  className?: string;
  /** What a screen reader calls it: the side chat's is told from the open thread's. */
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  /** Where it was last scrolled to, by the user or from here, so a scroll up can be told. */
  const top = useRef(0);
  /** The box's size at the last look: a new one makes the browser move the scroll by itself. */
  const size = useRef("");
  /** The person's latest message as of the last look, so a new one can be told from one that was there. */
  const sent = useRef(props.items.findLast((i) => i.kind === "user")?.id);
  // A message sent before this opened is either shown already or comes into view as it arrives,
  // since a conversation opens at its newest words. Left owed, it would pull a reader down later.
  useEffect(() => clearSent(props.thread.id), [props.thread.id]);
  const last = props.items.length - 1;
  const rows = useMemo(() => steps(props.items), [props.items]);
  const ticking = props.thread.running && !props.thread.waiting;
  // Keep the newest words in view, unless the user has scrolled up to read. What they've just
  // sent comes into view whatever they were reading (#416).
  useLayoutEffect(() => {
    const el = box.current;
    const mine = props.items.findLast((i) => i.kind === "user")?.id;
    if (mine && mine !== sent.current && takeSent(props.thread.id)) following.current = true;
    sent.current = mine;
    if (el && following.current) {
      top.current = toEnd(el);
      size.current = `${el.clientWidth} ${el.clientHeight}`;
    }
  });
  // A smaller window keeps them in view too, or the question the agent waits on slides out (#951).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const sized = new ResizeObserver(() => {
      if (following.current) top.current = toEnd(el);
      size.current = `${el.clientWidth} ${el.clientHeight}`;
    });
    sized.observe(el);
    return () => sized.disconnect();
  }, []);

  return (
    <div
      ref={box}
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(e) => {
        const el = e.currentTarget;
        const now = `${el.clientWidth} ${el.clientHeight}`;
        // A scroll up is the user leaving, even while the window changes size. One down, into a
        // step they opened, is too, but only in a box of the same size: a narrower one makes the
        // text taller, and the browser moves the scroll down by itself to hold its place. One that
        // didn't move is a shorter window putting the end out of reach.
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) following.current = true;
        else if (el.scrollTop < top.current || (el.scrollTop > top.current && now === size.current))
          following.current = false;
        top.current = el.scrollTop;
        size.current = now;
      }}
    >
      <div
        role="log"
        aria-live="polite"
        aria-label={props.label ?? "Conversation"}
        className={cn(
          "mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 py-6 md:px-6",
          props.className,
        )}
      >
        {props.items.map((item, n) => (
          <ItemView
            key={item.id}
            item={item}
            thread={props.thread.id}
            streaming={props.thread.running && n === last && item.kind === "text"}
            step={rows.get(item.id)}
            board={boardFor(item, props.outputs)}
          />
        ))}
        {ticking && (
          // Until the turn ends: a model thinking or a render running can be quiet for minutes.
          // The log around it already reads changes aloud, so no role="status" of its own, and
          // the seconds are hidden from it: they'd be read out one after another (#914).
          <p data-progress className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
            <span>
              {doing(props.items)}… <Elapsed items={props.items} />
            </span>
          </p>
        )}
        {props.children}
      </div>
    </div>
  );
}

/** Scrolls `el` to its end, and returns where that is. */
const toEnd = (el: Element) => {
  el.scrollTop = el.scrollHeight;
  return el.scrollTop;
};

/** The turn's time so far. It ticks here, so the conversation doesn't re-render every second (#422). */
function Elapsed(props: { items: Item[] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const every = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(every);
  }, []);
  return (
    <span aria-hidden className="tabular-nums">
      {elapsed(props.items, now)}
    </span>
  );
}

export function Empty(props: {
  icon: ReactNode;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center transition-[opacity,translate] duration-(--dur-4) ease-(--ease-out) starting:translate-y-1 starting:opacity-0">
      <div className="mb-1 flex size-14 items-center justify-center rounded-2xl bg-primary/12 text-primary ring-1 ring-primary/20 [&_svg]:size-6">
        {props.icon}
      </div>
      <h2 className="text-(length:--text-welcome) font-semibold tracking-[-0.01em]">
        {props.title}
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">{props.text}</p>
      {props.children}
    </div>
  );
}
