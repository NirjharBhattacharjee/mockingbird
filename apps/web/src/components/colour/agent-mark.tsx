import { CELL } from "@/lib/pixels";
import { cn } from "@/lib/utils";

/** The mark's five pixels, by column and row: a small plus. */
const PLUS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 1],
  [1, 2],
] as const;
/** Three pixels, less the last one's gap, and the outline round them. */
const SIDE = 3 * CELL + 1;

/** On a clip whose grade the agent changed: a plus of the page's own pixels, outlined so it reads on any frame. */
export const AgentMark = (props: { className?: string }) => (
  <svg
    data-agent-mark
    width={SIDE}
    height={SIDE}
    viewBox={`0 0 ${SIDE} ${SIDE}`}
    shapeRendering="crispEdges"
    className={cn("shrink-0", props.className)}
    aria-hidden="true"
  >
    {/* Every outline first, so none covers the pixel beside it. */}
    {[1, 0].map((out) =>
      PLUS.map(([c, r]) => (
        <rect
          key={`${out} ${c} ${r}`}
          x={c * CELL + 1 - out}
          y={r * CELL + 1 - out}
          width={CELL - 1 + 2 * out}
          height={CELL - 1 + 2 * out}
          className={out ? "fill-(--viewer)" : "fill-primary"}
        />
      )),
    )}
  </svg>
);
