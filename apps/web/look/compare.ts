/** What's different between two pictures of the same screen. */

export type Box = { x: number; y: number; w: number; h: number };
export type Picture = { width: number; height: number; rgb: Uint8Array };

/** A video's frame is compressed anew each time: a pixel differs from itself by up to 6 levels. */
const VIDEO = 12;
/**
 * But not all one way: a square of it shifts by up to 1.9 levels on average, over six runs. A 3%
 * tint shifts one by 3, and 2% more light by 5.
 */
const SHIFT = 2.5;
/** Differences are gathered in squares this many pixels a side. */
const CELL = 32;

/** Reads a PNG's pixels with ffmpeg. */
export async function decode(path: string): Promise<Picture> {
  const run = Bun.spawn(
    [
      ...["ffmpeg", "-nostdin", "-v", "error", "-i", path],
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [out, said] = await Promise.all([
    new Response(run.stdout).arrayBuffer(),
    new Response(run.stderr).text(),
  ]);
  if ((await run.exited) !== 0) throw new Error(`${path} can't be read: ${said.trim()}`);
  // A PNG says its size at bytes 16 to 24.
  const head = new DataView(await Bun.file(path).slice(16, 24).arrayBuffer());
  return { width: head.getUint32(0), height: head.getUint32(4), rgb: new Uint8Array(out) };
}

/**
 * The parts of `b` that aren't as in `a`, in pixels; none when they look the same. Any difference
 * counts, but inside `videos`, where a small one that isn't all one way is the video's own.
 */
export function changes(a: Picture, b: Picture, videos: Box[] = []): Box[] {
  if (a.width !== b.width || a.height !== b.height)
    return [{ x: 0, y: 0, w: b.width, h: b.height }];
  const across = Math.ceil(a.width / CELL);
  const down = Math.ceil(a.height / CELL);
  const cells = new Set<number>();
  // In videos: how far each square's red, green and blue move in all.
  const shifts = new Map<number, [number, number, number]>();
  for (let i = 0; i < a.rgb.length; i++) {
    const by = (b.rgb[i] as number) - (a.rgb[i] as number);
    if (!by) continue;
    const at = Math.floor(i / 3);
    const x = at % a.width;
    const y = Math.floor(at / a.width);
    const filmed = videos.some((v) => x >= v.x && x < v.x + v.w && y >= v.y && y < v.y + v.h);
    const cell = Math.floor(y / CELL) * across + Math.floor(x / CELL);
    if (filmed && Math.abs(by) <= VIDEO) {
      const shift = shifts.get(cell) ?? [0, 0, 0];
      shift[i % 3] = (shift[i % 3] as number) + by;
      shifts.set(cell, shift);
    } else cells.add(cell);
  }
  for (const [cell, shift] of shifts)
    if (shift.some((by) => Math.abs(by) > SHIFT * CELL * CELL)) cells.add(cell);
  // Squares that touch, corners too, are one box.
  const boxes: Box[] = [];
  for (const start of cells) {
    cells.delete(start);
    let [left, top] = [start % across, Math.floor(start / across)];
    let [right, bottom] = [left, top];
    for (const queue = [start]; queue.length; ) {
      const cell = queue.pop() as number;
      const [cx, cy] = [cell % across, Math.floor(cell / across)];
      left = Math.min(left, cx);
      right = Math.max(right, cx);
      top = Math.min(top, cy);
      bottom = Math.max(bottom, cy);
      for (let y = Math.max(0, cy - 1); y <= Math.min(down - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(across - 1, cx + 1); x++)
          if (cells.delete(y * across + x)) queue.push(y * across + x);
    }
    const [x, y] = [left * CELL, top * CELL];
    boxes.push({
      x,
      y,
      w: Math.min(a.width, (right + 1) * CELL) - x,
      h: Math.min(a.height, (bottom + 1) * CELL) - y,
    });
  }
  return boxes;
}
