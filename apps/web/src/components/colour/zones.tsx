import { GRADE_ABOUT, GRADE_RANGES, type Grade } from "@mockingbird/wire";
import { oklabRgb, WHEELS, ZONE_WHEELS, type ZoneWheel, zoneAt, zonePuck } from "@/lib/grade";
import { Numbers } from "./numbers";
import { Slider } from "./slider";
import { Puck, SIZE, Wheel } from "./wheel";

/** The zone wheels' keys and the balance, which the Wheels page's reset puts back. */
export const ZONES = [...ZONE_WHEELS.flatMap((w) => [w.a, w.b]), "zoneBalance"] as const;

/** A zone wheel, painted in the colours its puck pushes towards: Oklab a and b out to the rim, lightness fixed. */
function paint(canvas: HTMLCanvasElement) {
  const px = SIZE * devicePixelRatio;
  canvas.width = canvas.height = px;
  const c = canvas.getContext("2d");
  if (!c) return;
  const img = c.createImageData(px, px);
  const r0 = px / 2;
  const rim = GRADE_RANGES.shadowA.max;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const dx = (x - r0) / r0;
      const dy = (r0 - y) / r0;
      const d = Math.hypot(dx, dy);
      if (d > 1) continue;
      // The rim's colour is far past a grade's, so the disc is drawn in a quarter of its strength.
      const [r, g, b] = oklabRgb(0.66, dx * rim * 2.2, dy * rim * 2.2);
      const i = (y * px + x) * 4;
      img.data[i] = r * 255;
      img.data[i + 1] = g * 255;
      img.data[i + 2] = b * 255;
      img.data[i + 3] = Math.min(1, (1 - d) * r0) * 255;
    }
  }
  c.putImageData(img, 0, 0);
}

/** A zone wheel: its a and b numbers are under Numbers (`numbers.tsx`). */
export function Zone(props: {
  w: ZoneWheel;
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  const { w, g } = props;
  const [x, y] = zonePuck(g, w);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-center gap-1.5">
      <span
        className="text-(length:--text-label) font-medium text-muted-foreground"
        title={GRADE_ABOUT[w.a]}
      >
        {w.name}
      </span>
      <Puck
        label={`${w.name} colour wheel`}
        name={w.name.toLowerCase()}
        x={x}
        y={y}
        said={`a ${g[w.a]}, b ${g[w.b]}`}
        paint={paint}
        onMove={(a, b) => props.onLive(zoneAt(w, a, b))}
        onReset={() => props.onLive({ [w.a]: 0, [w.b]: 0 })}
        onCommit={props.onCommit}
        disabled={props.disabled}
      />
    </div>
  );
}

/**
 * The Wheels page: the four colour wheels, then one each for the shadows, midtones and
 * highlights, whose puck is the colour added there (Oklab a and b, so it's the same colour at
 * any brightness), how the zones cross, and every number of the page and the CDL under Numbers.
 */
export function WheelsPage(props: {
  g: Grade;
  onLive: (p: Partial<Grade>) => void;
  onCommit: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid min-w-0 flex-1 content-start gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-3">
        {WHEELS.map((w) => (
          <Wheel key={w} name={w} {...props} />
        ))}
        {ZONE_WHEELS.map((w) => (
          <Zone key={w.name} w={w} {...props} />
        ))}
      </div>
      <Slider
        label="Balance"
        name="Zone balance"
        about={GRADE_ABOUT.zoneBalance}
        range={GRADE_RANGES.zoneBalance}
        value={props.g.zoneBalance}
        disabled={props.disabled}
        track="linear-gradient(90deg,#3a3a46,#8a8a96 50%,#f0f0f8)"
        onLive={(v) => props.onLive({ zoneBalance: Math.round(v * 1000) / 1000 })}
        onCommit={props.onCommit}
      />
      <Numbers {...props} />
    </div>
  );
}
