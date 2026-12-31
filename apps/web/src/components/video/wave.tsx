import { type Bar, type Timeline, WAVE_RATE } from "@mockingbird/wire";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { type Heard, loudest, stretchOf, tall, waveAt } from "@/lib/wave";

/** Half the least height, in px: silence, and a sound that hasn't come, is a line this thick each way. */
const LINE = 0.5;

/** What scrolls `el` sideways: the nearest that can. */
function scrollerOf(el: Element): Element | null {
  let up = el.parentElement;
  while (up && !/auto|scroll/.test(getComputedStyle(up).overflowX)) up = up.parentElement;
  return up;
}

/**
 * The sound of a clip (`voice`) or of music (`sound`), drawn about its middle in the CSS `color`.
 * It fills its parent, which has to be placed where the bar is heard (`stretchOf`). Only what's in
 * view is drawn, and half a view to each side: a bar can be sixty thousand px wide. A sound that
 * hasn't come, can't be read or isn't there is a line.
 *
 * For tests, `data-wave` is the bar's id, `data-state` one of "loading", "drawn" and "none", and
 * once it has been in view `data-start` and `data-end` are the seconds of the finished video it's
 * drawn between, and `data-from` and `data-to` those of the file.
 */
export function Wave({ bar, tl, kind }: { bar: Bar; tl: Timeline; kind: "voice" | "sound" }) {
  const { t } = useWorkspace();
  const svg = useRef<SVGSVGElement>(null);
  const line = useRef<SVGPathElement>(null);
  const [came, setCame] = useState<Heard>();
  const heard = came?.address === bar.wave ? came : undefined;
  const { start, length, from, speed } = stretchOf(bar, kind, tl);
  const volume = kind === "sound" ? (bar.volume ?? 1) : 1;
  const loop = kind === "sound" && !!bar.loop;

  // Every new timeline asks again, which costs nothing unless the last one failed a while ago.
  useEffect(() => {
    if (!bar.wave) return;
    const gone = new AbortController();
    waveAt(t, bar.wave, gone.signal).then((h) => gone.signal.aborted || setCame(h));
    return () => gone.abort();
  }, [t, bar]);

  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    const scroller = scrollerOf(el);
    let drawn = { width: 0, height: 0, left: 0, right: 0 };
    const draw = () => {
      const { left: x, width, height } = el.getBoundingClientRect();
      const view = scroller?.getBoundingClientRect() ?? { left: 0, width: innerWidth };
      const margin = view.width / 2;
      const seen = [view.left - x, view.left - x + view.width] as const;
      if (!width || seen[1] < -margin || seen[0] > width + margin) return;
      const same = drawn.width === width && drawn.height === height;
      if (same && drawn.left <= Math.max(0, seen[0]) && drawn.right >= Math.min(width, seen[1]))
        return;

      // On whole px from the bar's start, so a peak doesn't flicker as the view goes along.
      const left = Math.max(0, Math.floor(seen[0] - margin));
      const right = Math.min(width, Math.ceil(seen[1] + margin));
      drawn = { width, height, left, right };
      const second = length / width;
      const top: string[] = [];
      const under: string[] = [];
      for (let px = left; px < right; px++) {
        const at = (from + px * second * speed) * WAVE_RATE;
        const level = heard ? loudest(heard.wave, at, at + second * speed * WAVE_RATE, loop) : 0;
        const up = Math.max(LINE, (tall(level, heard?.gain ?? 1, volume) * height) / 2);
        top.push(`${px + 0.5} ${(height / 2 - up).toFixed(1)}`);
        under.push(`${px + 0.5} ${(height / 2 + up).toFixed(1)}`);
      }
      const middle = `${height / 2}`;
      line.current?.setAttribute(
        "d",
        `M${left} ${middle}L${top.join(" ")} ${right} ${middle} ${under.reverse().join(" ")}Z`,
      );
      const said = (s: number) => s.toFixed(3);
      el.dataset.start = said(start + left * second);
      el.dataset.end = said(start + right * second);
      el.dataset.from = said(from + left * second * speed);
      el.dataset.to = said(from + right * second * speed);
    };
    // It's called before the first paint too, and on a zoom before the frame that shows it.
    const sized = new ResizeObserver(draw);
    sized.observe(el);
    if (scroller) sized.observe(scroller);
    scroller?.addEventListener("scroll", draw, { passive: true });
    return () => {
      sized.disconnect();
      scroller?.removeEventListener("scroll", draw);
    };
  }, [heard, start, length, from, speed, volume, loop]);

  return (
    <svg
      ref={svg}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full"
      data-wave={bar.id}
      data-state={!bar.wave || heard?.wave.length === 0 ? "none" : heard ? "drawn" : "loading"}
    >
      <path ref={line} fill="currentColor" />
    </svg>
  );
}
