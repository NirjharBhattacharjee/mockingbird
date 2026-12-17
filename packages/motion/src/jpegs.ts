/**
 * The JPEGs in an MJPEG stream, one at a time. Each ends at the end-of-image
 * marker FF D9, which can't appear inside the coded data (a 0xFF there is
 * always followed by 0x00).
 */
export async function* jpegs(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  // The picture's pieces, joined once at its end, not on every chunk (#340).
  let held: Uint8Array[] = [];
  let lastFF = false;
  for await (const chunk of stream) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0xd9 || !(i ? chunk[i - 1] === 0xff : lastFF)) continue;
      yield Buffer.concat([...held, chunk.subarray(start, i + 1)]);
      held = [];
      start = i + 1;
    }
    if (start < chunk.length) held.push(chunk.slice(start)); // a copy: the stream may reuse it
    if (chunk.length) lastFF = chunk[chunk.length - 1] === 0xff;
  }
}
