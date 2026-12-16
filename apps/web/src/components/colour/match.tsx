import { MATCH_RANGES, type Matched } from "@mockingbird/wire";
import { ImagePlus, LoaderCircle, Wand2 } from "lucide-react";
import { useState } from "react";
import type { useColour } from "@/lib/use-grade";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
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
  return (
    <div className="flex min-w-0 flex-1 flex-wrap content-start gap-x-6 gap-y-3">
      <section className="grid w-[19rem] max-w-full content-start gap-2" aria-label="Reference">
        <label
          className={cn(
            "flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-input px-3 py-3 text-(length:--text-panel) text-muted-foreground transition-colors duration-(--dur-1) hover:border-ring hover:text-foreground focus-within:ring-2 focus-within:ring-ring",
            off && "pointer-events-none opacity-50",
          )}
        >
          <ImagePlus className="size-4 shrink-0" aria-hidden />
          <span>Drop a picture or a video here, or choose one</span>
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
          <ul aria-label="References" className="grid grid-cols-3 gap-1.5">
            {c.references.map((r) => {
              const on = c.picked === r.path;
              return (
                <li key={r.path}>
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`Reference ${r.name}`}
                    disabled={off}
                    onClick={() => c.pick(r.path)}
                    className="group grid w-full gap-0.5 text-left outline-none disabled:opacity-50"
                  >
                    <span
                      className={cn(
                        "block aspect-video overflow-hidden rounded-md bg-(--viewer) ring-1 ring-border group-focus-visible:ring-2 group-focus-visible:ring-ring",
                        on && "ring-2 ring-primary",
                      )}
                    >
                      <img src={r.still} alt="" className="size-full object-cover" />
                    </span>
                    <span
                      className={cn(
                        "truncate text-(length:--text-label)",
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
      </section>
      <section className="grid w-[19rem] max-w-full content-start gap-2" aria-label="Match">
        <Slider
          label="Strength"
          range={MATCH_RANGES.strength}
          value={strength}
          disabled={off || !c.picked}
          onLive={setStrength}
          onCommit={(v) => c.picked && props.onMatch(v)}
        />
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={off || !c.picked} onClick={() => props.onMatch(strength)}>
            {c.busy === "match" ? <LoaderCircle className="animate-spin" /> : <Wand2 />} Match
          </Button>
          {(c.busy || !c.picked) && (
            <span role="status" className="text-(length:--text-secondary) text-muted-foreground">
              {c.busy === "match"
                ? "Matching…"
                : c.busy === "drop"
                  ? "Adding the reference…"
                  : "Pick a reference first."}
            </span>
          )}
        </div>
        {c.error && (
          <p role="alert" className="text-(length:--text-secondary) text-destructive">
            {c.error}
          </p>
        )}
        {c.result && (
          <ul aria-label="What the match found" className="grid gap-0.5 text-(length:--text-panel)">
            {said(c.result).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
