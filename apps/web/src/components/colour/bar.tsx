import type { Bar } from "@mockingbird/wire";
import { SplitSquareHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";

/** A clip's frame; nothing at all when it has none, rather than a broken-image icon. */
function Frame(props: { src: string }) {
  const [bad, setBad] = useState<string>();
  if (bad === props.src) return null;
  return (
    <img
      src={props.src}
      alt=""
      className="size-full object-cover"
      onError={() => setBad(props.src)}
    />
  );
}

/** The video's clips as frames, a dot on each graded one. Picking one moves the playhead to it. */
export function Clips(props: { clips: Bar[]; picked: string; onPick: (c: Bar) => void }) {
  return (
    <ol
      aria-label="Clips"
      className="grid w-24 shrink-0 content-start gap-1.5 overflow-y-auto pr-1"
    >
      {props.clips.map((c, n) => {
        const on = c.id === props.picked;
        return (
          <li key={c.id}>
            <button
              type="button"
              aria-current={on}
              aria-label={`Clip ${n + 1}, ${c.label}${c.grade ? ", graded" : ""}`}
              onClick={() => props.onPick(c)}
              className="group grid w-full gap-0.5 text-left outline-none"
            >
              <span
                className={cn(
                  "relative block aspect-video overflow-hidden rounded-md bg-(--viewer) ring-1 ring-border transition-shadow duration-(--dur-1) group-hover:ring-input group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  on && "ring-2 ring-primary group-hover:ring-primary",
                )}
              >
                {c.still && <Frame src={c.still} />}
                {c.grade && (
                  <span
                    className="absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-(--viewer)"
                    aria-hidden
                  />
                )}
              </span>
              <span
                className={cn(
                  "truncate text-(length:--text-label)",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {c.label}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Hold to see the frame as shot: the button, or the \ key anywhere outside a text field. */
export function Compare(props: { on: boolean; set: (on: boolean) => void; disabled?: boolean }) {
  const { set } = props;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "\\" && !e.repeat && !typing(e.target)) set(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "\\") set(false);
    };
    const away = () => set(false);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", away);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", away);
    };
  }, [set]);
  return (
    <Button
      variant={props.on ? "secondary" : "ghost"}
      size="sm"
      className="h-7 select-none"
      aria-pressed={props.on}
      aria-label="Hold to compare"
      disabled={props.disabled}
      title="Hold to see it as shot (or hold \)"
      onPointerDown={() => set(true)}
      onPointerUp={() => set(false)}
      onPointerLeave={() => set(false)}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          set(true);
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") set(false);
      }}
    >
      <SplitSquareHorizontal /> Compare
    </Button>
  );
}
