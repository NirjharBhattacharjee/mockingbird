/**
 * JavaScript for a page: how many pixels of light the picture has put on the scope `canvas`, 0
 * with only the resting field drawn. The field, its lines and its figures are all fainter than
 * this counts. The vectorscope's targets and skin line aren't, so there it's only the half disc
 * under the middle, which has none of them.
 */
export const lightOn = (canvas: string) => `(() => {
  const c = ${canvas};
  if (!c) return 0;
  const { width: w, height: h } = c;
  const d = c.getContext("2d").getImageData(0, 0, w, h).data;
  const vector = c.dataset.scope === "vectorscope";
  let n = 0;
  for (let i = 3; i < d.length; i += 4) {
    if (d[i] <= 170) continue;
    const at = (i - 3) / 4;
    const [x, y] = [(at % w) - w / 2, Math.floor(at / w) - h / 2];
    if (!vector || (y > h * 0.02 && Math.hypot(x, y) < h * 0.23)) n++;
  }
  return n;
})()`;
