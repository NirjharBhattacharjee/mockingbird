import { MATCH_RANGES, type Matched } from "@mockingbird/wire";
import { ImagePlus, LoaderCircle, Wand2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { useColour } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Section } from "./section";
import { Slider } from "./slider";

/**
 * What a match found, in a few words: how much closer the clip is, how sure that is (when it
 * estimated the reference's look at all), where the match lives, and what it left out and why.
 */
export function said(m: Matched): string[] {
  const { before, after } = m;
  const closer = before.sw > 0 ? Math.round((1 - after.sw / before.sw) * 100) : 0;
  const sure = Object.values(m.confidence);
  const mean = sure.reduce((a, b) => a + b, 0) / Math.max(1, sure.length);
  return [
    closer > 0 ? `${closer}% closer to the reference` : "No closer to the reference",
    ...(sure.length ? [`${mean >= 0.7 ? "High" : mean >= 0.4 ? "Medium" : "Low"} confidence`] : []),
    m.grade.lut ? "Part of it is in a LUT" : "All of it is in the settings",
    ...m.notes,
  ];
}

/** A card in the row of pictures: five across, and no narrower than a picture can be told apart at. */
const CARD = "grid w-[max(7.5rem,calc((100cqw-3rem)/5))] shrink-0 content-start gap-[5px]";
const PICTURE = "grid h-23 overflow-hidden rounded-md";
const NAME = "text-(length:--text-label) leading-4";

/** What the match found, on one line: the short of it, then what it left out, opened to read in full. */
function Found(props: { m: Matched }) {
  const { notes } = props.m;
  const facts = said(props.m).slice(0, -notes.length || undefined);
  return (
    <ul
      aria-label="What the match found"
      className="relative flex flex-wrap gap-x-1.5 text-foreground @4xl/colour:flex-nowrap"
    >
      {facts.map((line) => (
        <li key={line} className="shrink-0 not-first:before:mr-1.5 not-first:before:content-['·']">
          {line}
        </li>
      ))}
      {notes.length > 0 && (
        <li className="min-w-0 basis-full text-muted-foreground @4xl/colour:flex-1 @4xl/colour:basis-0">
          <details>
            <summary className="cursor-pointer truncate rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {notes.join(" ")}
            </summary>
            {/* Wide, over the pictures: the page is no taller for it. */}
            <p className="rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-md @4xl/colour:absolute @4xl/colour:inset-x-0 @4xl/colour:bottom-full @4xl/colour:z-10">
              {notes.join(" ")}
            </p>
          </details>
        </li>
      )}
    </ul>
  );
}

/**
 * Match: give the clip the look of a picture or a video. Drop one on the tab or choose one
 * (or pick from what's already in the project), press Match, and the grade it found shows in
 * the player at once. The strength is how much of it, and a new one matches again.
 */
export function Match(props: {
  c: ReturnType<typeof useColour>;
  onMatch: (strength: number) => void;
  disabled?: boolean;
}) {
  const { c } = props;
  const [strength, setStrength] = useState<number>(MATCH_RANGES.strength.default);
  const off = props.disabled || c.busy !== undefined;
  const row = useRef<HTMLDivElement>(null);
  // The one picked is in sight, such as a dropped file that sorts after the fifth.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new pick or list moves what's picked.
  useEffect(() => {
    const on = row.current?.querySelector('[aria-pressed="true"]');
    if (!row.current || !on) return;
    const [box, at] = [row.current.getBoundingClientRect(), on.getBoundingClientRect()];
    // The row's own scroll: scrollIntoView would move the page under a narrow window too.
    row.current.scrollLeft +=
      Math.max(0, at.right - box.right + 2) + Math.min(0, at.left - box.left - 2);
  }, [c.picked, c.references.length]);
  const waiting =
    c.busy === "match"
      ? "Matching…"
      : c.busy === "drop"
        ? "Adding the reference…"
        : props.disabled
          ? "Wait for the agent to finish before matching colour."
          : !c.picked && !c.error && "Pick a reference first.";
  return (
    <div className="min-w-0 flex-1">
      <Section name="Make this clip look like">
        <div className="grid gap-3 @4xl/colour:grid-rows-[148px_44px] @4xl/colour:gap-0">
          {/* Wide, the pictures sit a little down, as mid-way in their 148 px as a line under them allows. */}
          <div className="min-w-0 @4xl/colour:pt-3.5">
            <div ref={row} className="@container -m-0.5 flex gap-3 overflow-x-auto p-0.5">
              <label
                className={cn(
                  CARD,
                  "group cursor-pointer text-muted-foreground hover:text-foreground",
                  off && "pointer-events-none opacity-50",
                )}
              >
                <span
                  className={cn(
                    PICTURE,
                    "place-items-center border border-dashed border-input transition-colors duration-(--dur-1) group-hover:border-ring group-focus-within:ring-2 group-focus-within:ring-ring",
                  )}
                >
                  <ImagePlus className="size-5" aria-hidden />
                </span>
                <span className={NAME}>Add a picture or video</span>
                <input
                  type="file"
                  accept="image/*,video/*"
                  aria-label="Choose a reference picture or video"
                  className="sr-only"
                  disabled={off}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void c.drop(file);
                  }}
                />
              </label>
              {c.references.length > 0 && (
                <ul aria-label="References" className="flex gap-3">
                  {c.references.map((r) => {
                    const on = c.picked === r.path;
                    return (
                      <li key={r.path} className={CARD}>
                        <button
                          type="button"
                          aria-pressed={on}
                          aria-label={`Reference ${r.name}`}
                          title={r.name}
                          disabled={off}
                          onClick={() => c.pick(r.path)}
                          className="group grid min-w-0 gap-[5px] text-left outline-none disabled:opacity-50"
                        >
                          <span
                            className={cn(
                              PICTURE,
                              "bg-(--viewer) ring-1 ring-border group-focus-visible:ring-2 group-focus-visible:ring-ring",
                              on && "ring-2 ring-primary",
                            )}
                          >
                            <img src={r.still} alt="" className="size-full min-h-0 object-cover" />
                          </span>
                          <span
                            className={cn(
                              NAME,
                              "truncate",
                              on ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {r.name}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="mt-[5px] text-(length:--text-label) leading-4 text-muted-foreground">
              <p role="status">{waiting}</p>
              {!waiting &&
                (c.error ? (
                  <p role="alert" className="text-destructive">
                    {c.error}
                  </p>
                ) : (
                  c.result && <Found m={c.result} />
                ))}
            </div>
          </div>
          <section
            aria-label="Match"
            className="grid min-w-0 items-end gap-x-6 gap-y-2 @sm:grid-cols-[minmax(0,1fr)_auto]"
          >
            <Slider
              label="Strength"
              range={MATCH_RANGES.strength}
              value={strength}
              disabled={off || !c.picked}
              onLive={setStrength}
              onCommit={(v) => c.picked && props.onMatch(v)}
            />
            <Button
              variant="secondary"
              size="sm"
              className="h-8 justify-self-end px-4 pointer-coarse:h-11"
              disabled={off || !c.picked}
              onClick={() => props.onMatch(strength)}
            >
              {c.busy === "match" ? <LoaderCircle className="animate-spin" /> : <Wand2 />} Match
            </Button>
          </section>
        </div>
      </Section>
    </div>
  );
}
