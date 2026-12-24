import { deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chunk = (type: string, data: Uint8Array) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, "ascii");
  b.set(data, 8);
  b.writeUInt32BE(Bun.hash.crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};

/** A PNG of 8-bit pixels, RGB or RGBA, from its rows, each after its filter byte. */
export function png(
  { width, height, alpha = false }: { width: number; height: number; alpha?: boolean },
  rows: Uint8Array,
  level?: number,
): Uint8Array {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, alpha ? 6 : 2, 0, 0, 0], 8); // 8 bits, no interlace
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows, { level })),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** The width and height of the PNG `file`, which must be 8-bit RGBA, as Chrome's are. */
export function rgbaSize(file: Buffer, name: string): { width: number; height: number } {
  if (!file.subarray(0, 8).equals(SIGNATURE) || !file.subarray(24, 29).equals(RGBA))
    throw new Error(`${name} isn't an 8-bit RGBA PNG.`);
  return { width: file.readUInt32BE(16), height: file.readUInt32BE(20) };
}
const RGBA = Buffer.from([8, 6, 0, 0, 0]);

/** A PNG's rows as they're stored, each after its filter byte. */
export function rowsOf(file: Buffer): Uint8Array {
  const data: Buffer[] = [];
  for (let at = 8; at + 12 <= file.length; ) {
    const length = file.readUInt32BE(at);
    if (file.toString("ascii", at + 4, at + 8) === "IDAT")
      data.push(file.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  return inflateSync(Buffer.concat(data));
}
