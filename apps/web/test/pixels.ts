/** Picture maths the colour page tests share: ffmpeg, a mean difference, the player's overlay crop, and the page's pictures read as bytes. */

import type { Page } from "./browser.ts";

/** Runs ffmpeg and returns what it wrote to stdout. */
export const ffmpeg = (...args: string[]) => {
  const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  return made.stdout;
};

/** The mean absolute difference of two equal-sized RGB byte buffers, in 255. */
export const meanDiff = (a: Buffer, b: Buffer) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] as number) - (b[i] as number));
  return sum / a.length;
};

/**
 * What the player draws over its picture: the "Ungraded · 0:01.0" badge at the top, Chrome's
 * native controls and their shadow along the bottom, and the rounded corners. Their look
 * changes from run to run on a loaded runner (CI read 12.98 or 15.08 on Windows, 13.23 or
 * 15.46 on Linux, from the same code), so a page screenshot is cropped, with the render's frame,
 * to what's under none of them.
 */
export const inside = "crop=iw*0.9:ih*0.68:iw*0.05:ih*0.1";

/** The live view's canvas and the engine's still, as page selectors. */
export const LIVE = "canvas[data-live]";
export const STILL = 'img[data-graded="after"]';

/** A picture read off the page: its RGB bytes, the live view's `data-at`, and what it was when read. */
export type Read = { at: number; rgb: Buffer; state: string };

/**
 * The still or the live view drawn at `w`×`h`, once it has a picture: a still that's decoded, a
 * canvas with a pixel that isn't black (it keeps its buffer) and the file's tags applied. `state`
 * is for `compared`.
 */
export async function read(page: Page, selector: string, w: number, h: number): Promise<Read> {
  if (selector === LIVE) {
    await page.until(
      `(() => {
        const c = document.querySelector(${JSON.stringify(LIVE)});
        if (c?.dataset.fixed === undefined) return false;
        const gl = c.getContext("webgl2");
        const p = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, p);
        return p.some((v, i) => i % 4 < 3 && v > 0);
      })()`,
      20_000,
    );
  }
  const [at, state, b64] = await page.eval<[string, string, string]>(`(async () => {
    const el = document.querySelector(${JSON.stringify(selector)});
    await el.decode?.();
    const c = document.createElement("canvas");
    c.width = ${w};
    c.height = ${h};
    const x = c.getContext("2d");
    x.drawImage(el, 0, 0, ${w}, ${h});
    const d = x.getImageData(0, 0, ${w}, ${h}).data;
    let s = "";
    for (let i = 0; i < d.length; i += 4) s += String.fromCharCode(d[i], d[i + 1], d[i + 2]);
    const state = el.decode
      ? "complete " + el.complete + ", " + el.naturalWidth + " wide, on the page " + el.isConnected
      : "at " + el.dataset.at + ", tags " + (el.dataset.fixed !== undefined);
    return [el.dataset.at ?? "", state, btoa(s)];
  })()`);
  return { at: Number(at), rgb: Buffer.from(b64, "base64"), state };
}

/** Waits for the still of `t` seconds, the player sought there: the badge is its own moment. */
export async function stillOf(page: Page, t: number) {
  await page.until(`document.querySelector("video").readyState >= 2`, 60_000);
  await page.eval(`document.querySelector("video").currentTime = ${t}`);
  await page.until(
    `document.querySelector("[data-graded-at]")?.textContent === " · 0:0${t.toFixed(1)}" && document.querySelector(${JSON.stringify(STILL)})`,
    20_000,
  );
}

/** The mean level of a picture, in 255: 0 is black. */
const level = (b: Buffer) => meanDiff(b, Buffer.alloc(b.length)).toFixed(2);

/** The scale to read a render with: ffmpeg's usual rounding makes it up to 2 levels dark (#1213). */
export const exactly = (w: number, h: number) =>
  `scale=${w}:${h}:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp`;

/** The mean difference of two pictures, logged with each side's own level, so a big one says which was black. */
export function compared(name: string, a: Buffer | Read, b: Buffer | Read) {
  const [x, y] = [a, b].map((p) => (Buffer.isBuffer(p) ? { rgb: p, state: "" } : p)) as [
    Read,
    Read,
  ];
  const diff = meanDiff(x.rgb, y.rgb);
  const side = (r: Read) => level(r.rgb) + (r.state && ` (${r.state})`);
  console.log(
    `${name}: mean difference ${diff.toFixed(2)} in 255 (levels ${side(x)} and ${side(y)})`,
  );
  return diff;
}
