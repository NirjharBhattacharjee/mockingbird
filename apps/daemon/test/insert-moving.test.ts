import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isStill } from "../src/render/insert.ts";

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mb-moving-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, ...parts: Buffer[]) => {
  const path = join(dir, name);
  writeFileSync(path, Buffer.concat(parts));
  return path;
};
const text = (s: string) => Buffer.from(s, "latin1");
const be = (n: number) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n].map((v) => v & 255));
const le = (n: number) => be(n).reverse();
const png = (type: string, body: Buffer) =>
  Buffer.concat([be(body.length), text(type), body, be(0)]);
const riff = (type: string, body: Buffer) =>
  Buffer.concat([text(type), le(body.length), body, Buffer.alloc(body.length % 2)]);
const PNG = text("\x89PNG\r\n\x1a\n");
const WEBP = text("RIFF\0\0\0\0WEBP");

test("a picture's name doesn't make a moving file still (#1383)", () => {
  const actl = (n: number) => png("acTL", Buffer.concat([be(n), be(0)]));
  const idat = png("IDAT", Buffer.alloc(3));
  // A profile far longer than one read puts `acTL` well into the file.
  const profile = png("iCCP", Buffer.alloc(100_000));
  const anmf = riff("ANMF", Buffer.alloc(17));
  const still = {
    "plain.png": [PNG, idat],
    "one.png": [PNG, actl(1), idat],
    "plain.webp": [WEBP, riff("VP8 ", Buffer.alloc(11))],
    "one.webp": [WEBP, riff("VP8X", Buffer.alloc(10)), anmf],
    "photo.jpg": [text("\xff\xd8\xff\xe0\0\x10JFIF\0\x01")],
    "phone.jpg": [be(24), text("ftypheic"), Buffer.alloc(12)],
    "cut.png": [PNG],
  };
  const moving = {
    "moving.png": [PNG, profile, actl(5), idat],
    "moving.webp": [
      WEBP,
      riff("VP8X", Buffer.alloc(10)),
      riff("ICCP", Buffer.alloc(9)),
      anmf,
      anmf,
    ],
    "gif.png": [text("GIF89a"), Buffer.alloc(8)],
    "video.jpg": [be(24), text("ftypisom"), Buffer.alloc(12)],
    "mkv.png": [text("\x1a\x45\xdf\xa3"), Buffer.alloc(8)],
  };
  for (const [name, parts] of Object.entries(still))
    expect([name, isStill(file(name, ...parts))]).toEqual([name, true]);
  for (const [name, parts] of Object.entries(moving))
    expect([name, isStill(file(name, ...parts))]).toEqual([name, false]);
  // One that isn't there is for whoever opens it to say.
  expect(isStill(join(dir, "gone.png"))).toBe(true);
});
