// Pixel lettering: text with no soft edges, for the styles drawn on a small canvas.

/** `s` in a bold font `px` pixels high, its alpha cut to on or off, on a canvas of its own. Kept in `cache`. */
export function crisp(cache: Map<string, any>, s: string, px: number, color: string) {
  const key = `${s}|${px}|${color}`;
  const had = cache.get(key);
  if (had) return had;
  if (cache.size > 600) cache.clear();
  const font = `bold ${px}px "Inter", "Noto Color Emoji", sans-serif`;
  const probe = new OffscreenCanvas(4, 4).getContext("2d") as any;
  probe.font = font;
  const img = new OffscreenCanvas(Math.ceil(probe.measureText(s).width) + 2, Math.ceil(px * 1.5));
  const x = img.getContext("2d", { willReadFrequently: true }) as any;
  x.font = font;
  x.fillStyle = color;
  x.textBaseline = "middle";
  x.fillText(s, 1, img.height / 2);
  const d = x.getImageData(0, 0, img.width, img.height);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 100 ? 255 : 0;
  x.putImageData(d, 0, 0);
  // Drawn again once its font has loaded, so the fallback isn't kept.
  if ((globalThis as any).document?.fonts.status !== "loading") cache.set(key, img);
  return img;
}
