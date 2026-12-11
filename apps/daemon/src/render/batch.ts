/**
 * `run` over `items`, at most `n` at a time, in order of starting. Render
 * uses it so a long edit's ffmpeg and ffprobe calls don't all start at once
 * (#328): 100 clips can make 300 pieces.
 */
export async function inBatches<T>(
  items: T[],
  n: number,
  run: (item: T, index: number) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < items.length; i += n) {
    await Promise.all(items.slice(i, i + n).map((item, k) => run(item, i + k)));
  }
}
