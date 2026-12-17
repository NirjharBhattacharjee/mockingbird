import { useId, useState } from "react";

export type ChartPoint = { key: string; label: string; value: number; said: string };

const W = 560;
const H = 148;
const TOP = 10;
/** Room under the zero line, so the marker on a quiet day isn't cut off. */
const BASE = H - 8;

/**
 * A line with the area under it shaded, in the theme's accent colour (#668). One SVG, no library.
 * The pointer or the arrow keys put a marker on a day, and `onMark` says what it's on so the page
 * can show it (the readout is the caller's; a screen reader gets the day from the slider).
 *
 * ponytail: points are spread evenly, as days are. Uneven x values would need a scale.
 */
export function LineChart({
  points,
  label,
  onMark,
}: {
  points: ChartPoint[];
  label: string;
  onMark: (at: number | undefined) => void;
}) {
  const id = useId();
  const [at, setAt] = useState<number>();
  const n = points.length;
  if (n === 0) return null;
  const most = Math.max(1, ...points.map((p) => p.value));
  const x = (i: number) => ((i + 0.5) * W) / n;
  const y = (v: number) => BASE - (v / most) * (BASE - TOP);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`);
  const area = `${line.join(" ")} L${x(n - 1).toFixed(1)} ${BASE} L${x(0).toFixed(1)} ${BASE} Z`;
  const mark = (i: number | undefined) => {
    setAt(i);
    onMark(i);
  };
  const nearest = (clientX: number, box: DOMRect) =>
    Math.min(n - 1, Math.max(0, Math.floor(((clientX - box.left) / box.width) * n)));
  const here = at === undefined ? undefined : points[at];
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={n - 1}
      aria-valuenow={at ?? n - 1}
      aria-valuetext={here?.said ?? points[n - 1]?.said}
      data-chart
      className="relative touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onFocus={() => at === undefined && mark(n - 1)}
      onBlur={() => mark(undefined)}
      onPointerMove={(e) => mark(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
      onPointerDown={(e) => mark(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
      // A marker the keyboard put there stays when the pointer goes.
      onPointerLeave={(e) => document.activeElement !== e.currentTarget && mark(undefined)}
      onKeyDown={(e) => {
        const to =
          e.key === "ArrowLeft"
            ? Math.max(0, (at ?? n) - 1)
            : e.key === "ArrowRight"
              ? Math.min(n - 1, (at ?? -1) + 1)
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? n - 1
                  : undefined;
        if (to === undefined) return;
        e.preventDefault();
        mark(to);
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full text-primary" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.32" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={BASE} y2={BASE} stroke="var(--border)" strokeWidth="1" />
        <path d={area} fill={`url(#${id})`} data-area />
        <path
          d={line.join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          data-line
        />
        {at !== undefined && (
          <g data-marker={points[at]?.key}>
            <line x1={x(at)} x2={x(at)} y1="0" y2={H} stroke="currentColor" strokeOpacity="0.4" />
            <circle
              cx={x(at)}
              cy={y(points[at]?.value ?? 0)}
              r="5"
              fill="var(--background)"
              stroke="currentColor"
              strokeWidth="2.5"
            />
          </g>
        )}
      </svg>
      <div className="flex pt-1 text-[11px] text-muted-foreground tabular-nums" aria-hidden>
        {points.map((p) => (
          <span key={p.key} className="min-w-0 flex-1 text-center">
            {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}
