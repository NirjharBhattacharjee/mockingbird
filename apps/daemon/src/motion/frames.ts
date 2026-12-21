/** What the runner prints before a frame's `done count`, so `sandboxed` can tell it from the page's result (#734). */
export const FRAME = "mockingbird-frame";

/**
 * Reads the runner's stdout to its end: each `FRAME done count` line goes to
 * `heard`, and the rest, which the caller parses, is returned.
 */
export async function frameLines(
  stdout: ReadableStream<Uint8Array>,
  heard: (done: number, count: number) => void,
): Promise<string> {
  const rest: string[] = [];
  let tail = "";
  const take = (line: string) => {
    const m = new RegExp(`^${FRAME} (\\d+) (\\d+)$`).exec(line.trim());
    if (m) heard(Number(m[1]), Number(m[2]));
    else rest.push(line);
  };
  for await (const chunk of stdout.pipeThrough(new TextDecoderStream())) {
    const lines = (tail + chunk).split("\n");
    tail = lines.pop() ?? "";
    for (const line of lines) take(line);
  }
  if (tail) take(tail);
  return rest.map((l) => `${l}\n`).join("");
}
