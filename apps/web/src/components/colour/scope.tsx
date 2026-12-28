import { useEffect, useRef, useState } from "react";
import { drawScope, type Scope as Kind, RGB, SCOPES, targets } from "@/lib/scopes";
import { cn } from "@/lib/utils";

const NAMES: Record<Kind, string> = {
  waveform: "Wave",
  parade: "Parade",
  vectorscope: "Vector",
  levels: "Levels",
};
/** Each in full: a button's tooltip, and what a screen reader says of the picture. */
const LONG: Record<Kind, string> = {
  waveform: "Waveform",
  parade: "RGB parade",
  vectorscope: "Vectorscope",
  levels: "Levels",
};
const W = 248;
const H = 168;

/** The pixels of the picture at `src`, read at 256 px across: plenty for a scope, and quick. */
async function pixels(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = 256;
  const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext(
    "2d",
    { willReadFrequently: true },
  );
  if (!c) return;
  c.drawImage(img, 0, 0, w, h);
  return c.getImageData(0, 0, w, h);
}

/** The theme's red, green and blue, for the levels' shading; a theme without them gets pure ones. */
function shades(el: Element) {
  const css = getComputedStyle(el);
  const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext(
    "2d",
    { willReadFrequently: true },
  );
  return RGB.map((pure, i) => {
    const colour = css.getPropertyValue(["--ctp-red", "--ctp-green", "--ctp-blue"][i] ?? "").trim();
    if (!c || !colour) return pure;
    c.fillStyle = colour;
    c.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = c.getImageData(0, 0, 1, 1).data;
    return [r, g, b] as typeof pure;
  });
}

/** The lines a scope is read against: levels in tenths, or the vectorscope's targets and skin line. */
function graticule(c: CanvasRenderingContext2D, kind: Kind) {
  c.strokeStyle = "rgba(255,255,255,0.14)";
  c.fillStyle = "rgba(255,255,255,0.4)";
  c.font = "9px ui-monospace, monospace";
  c.lineWidth = 1;
  if (kind === "vectorscope") {
    const t = targets(W, H);
    c.beginPath();
    c.arc(W / 2, H / 2, t.r0, 0, Math.PI * 2);
    c.moveTo(W / 2 - t.r0, H / 2);
    c.lineTo(W / 2 + t.r0, H / 2);
    c.moveTo(W / 2, H / 2 - t.r0);
    c.lineTo(W / 2, H / 2 + t.r0);
    c.stroke();
    for (const a of t.at) {
      c.strokeRect(a.x - 4, a.y - 4, 8, 8);
      c.fillText(a.name, a.x + 6, a.y + 3);
    }
    c.strokeStyle = "rgba(255,190,140,0.55)";
    c.beginPath();
    c.moveTo(W / 2, H / 2);
    c.lineTo(t.skin.x, t.skin.y);
    c.stroke();
    return;
  }
  if (kind === "levels") return;
  for (const v of [0, 25, 50, 75, 100]) {
    const y = Math.round((1 - v / 100) * (H - 1)) + 0.5;
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(W, y);
    c.stroke();
    c.fillText(String(v), 2, Math.min(H - 2, Math.max(9, y - 2)));
  }
  if (kind === "parade") {
    for (const x of [W / 3, (2 * W) / 3]) {
      c.beginPath();
      c.moveTo(Math.round(x) + 0.5, 0);
      c.lineTo(Math.round(x) + 0.5, H);
      c.stroke();
    }
  }
}

/**
 * The scopes, drawn from the picture the player shows (`src`), with a picker for which. `one`
 * when the tab shows its own picture above them: one scope, so the column still fits the dock.
 */
export function Scopes(props: { src?: string; one?: boolean }) {
  const [kind, setKind] = useState<Kind>("waveform");
  const [more, setMore] = useState<Kind>("vectorscope");
  return (
    // Narrow, side by side as wide as there's room for; wide, a column of two beside the page.
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3 @4xl/colour:w-52 @4xl/colour:grid-cols-1">
      <ScopeView src={props.src} kind={kind} onKind={setKind} label="First scope" />
      {!props.one && (
        <ScopeView src={props.src} kind={more} onKind={setMore} label="Second scope" />
      )}
    </div>
  );
}

/** The page's theme, which changes while a picture is paused when System follows the computer. */
function useTheme() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    const html = document.documentElement;
    const seen = new MutationObserver(() => setTheme(html.dataset.theme));
    seen.observe(html, { attributes: true, attributeFilter: ["data-theme"] });
    setTheme(html.dataset.theme);
    return () => seen.disconnect();
  }, []);
  return theme;
}

function ScopeView(props: { src?: string; kind: Kind; onKind: (k: Kind) => void; label: string }) {
  const { src, kind } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new theme has new shades to draw with.
  useEffect(() => {
    let gone = false;
    const cv = canvas.current;
    const c = cv?.getContext("2d");
    if (!cv || !c) return;
    cv.width = W;
    cv.height = H;
    c.fillStyle = getComputedStyle(cv).getPropertyValue("--viewer").trim() || "#000";
    c.fillRect(0, 0, W, H);
    if (!src) return graticule(c, kind);
    void pixels(src)
      .then((px) => {
        if (gone || !px) return;
        const out = c.createImageData(W, H);
        drawScope(kind, px, out, shades(cv));
        c.putImageData(out, 0, 0);
        graticule(c, kind);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [src, kind, theme]);
  return (
    <figure className="grid min-w-0 gap-1">
      <div role="toolbar" aria-label={props.label} className="flex flex-wrap gap-0.5">
        {SCOPES.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            title={LONG[k]}
            onClick={() => props.onKind(k)}
            className={cn(
              "h-5 rounded-sm px-1 text-(length:--text-label) font-medium text-muted-foreground transition-colors duration-(--dur-1) hover:text-foreground",
              kind === k && "bg-accent text-foreground",
            )}
          >
            {NAMES[k]}
          </button>
        ))}
      </div>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`${LONG[kind]} of the picture in the player`}
        data-scope={kind}
        className="aspect-[248/168] w-full rounded-md bg-(--viewer) ring-1 ring-border"
      />
    </figure>
  );
}
