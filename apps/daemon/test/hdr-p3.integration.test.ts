import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toSdr, transferOf } from "../src/inspect/hdr.ts";
import { seekable } from "../src/inspect/stream.ts";
import { render } from "../src/render/cut.ts";
import { still } from "../src/workspace/stills.ts";

setDefaultTimeout(120_000);

/**
 * HDR in Display P3 (#1244): the same colours as in BT.2020, not stronger. What macOS (Core Image)
 * wrote for one grey, blue, red and green in each, as signal values 0-1.
 */
const WROTE = {
  "pq-p3": [
    [0.459, 0.459, 0.459],
    [0.249, 0.3, 0.519],
    [0.508, 0.281, 0.261],
    [0.382, 0.506, 0.343],
  ],
  pq: [
    [0.459, 0.459, 0.459],
    [0.308, 0.307, 0.516],
    [0.482, 0.315, 0.26],
    [0.419, 0.501, 0.348],
  ],
  "hlg-p3": [
    [0.536, 0.536, 0.536],
    [0.156, 0.217, 0.668],
    [0.646, 0.194, 0.168],
    [0.344, 0.631, 0.274],
  ],
  hlg: [
    [0.536, 0.536, 0.536],
    [0.231, 0.228, 0.664],
    [0.596, 0.244, 0.17],
    [0.426, 0.621, 0.286],
  ],
};
/** Those four in one HEIC, 512x512, in Display P3 PQ: macOS's own file. */
const PHOTO =
  "AAAAJGZ0eXBoZWl4AAAAAG1pZjFNaVByTWlIQW1pYWZoZWl4AAABt21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAA2mlwcnAAAAC6aXBjbwAAABNjb2xybmNseAAMABAAAYAAAAAUaXNwZQAAAAAAAAIAAAACAAAAAAlpcm90AAAAABBwaXhpAAAAAAMKCgoAAAByaHZjQwECIAAAALAAAAAAAFrwAPz9+voAAAsDoAABABhAAQwB//8CIAAAAwCwAAADAAADAFoXAkChAAEAI0IBAQIgAAADALAAAAMAAAMAWqAEAgCATYgXuRZVNwwQAQCAogABAAlEAcBgnLIQFMkAAAAYaXBtYQAAAAAAAAABAAEFgQIEhYMAAAAsaWxvYwAAAABEAAACAAEAAAABAAACLQAAAOkAAgAAAAEAAAHrAAAAQgAAAAFtZGF0AAAAAAAAATsAAAAGRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAAqACAAQAAAABAAACAKADAAQAAAABAAACAAAAAAAAAADlKAGvhA0SB5pZZRMJBA4wosB4ql/C/UwCHcrvHfUoCeF73ig/sF+Ov93b//0IjG/U8DCEgFlYeBEkUDp7UnYdlUAAAEzAbx9oU3mfHirrRAAAAwB/gDF7SjWc10RhAAADAA7oELUD0UACVDgAAHHAEioAAAMAc1oAAO6AAAADAAAPcIAAtYAAAAMAAK/kACUgGxS2H9tP//9jl2XveIAAAAMAWv7j/K4f/2xX/96FgAB8wAAAAwAG6AAE5AAAAwAvjwB6wAAAAwESWAbcAAAEpoBEwAAADz2B/gAAKrQJeAAAZuwpYA==";

const near = (got: number[][], want: number[][], off: number) => {
  const far = want.flat().map((v, i) => Math.abs(v - (got.flat()[i] ?? Number.NaN)));
  if (!far.every((v) => v <= off)) expect(got).toEqual(want);
};

test("a colour is the same from Display P3 as from BT.2020", () => {
  expect(transferOf("smpte2084", "smpte432")).toBe("pq-p3");
  expect(transferOf("arib-std-b67", "smpte432")).toBe("hlg-p3");
  expect(transferOf("smpte2084", "bt2020")).toBe("pq");
  expect(transferOf("bt709", "smpte432")).toBeUndefined();
  const seen = (t: keyof typeof WROTE) =>
    WROTE[t].map((c) => toSdr(c, t).map((v) => Math.round(v * 255)));
  near(seen("pq-p3"), seen("pq"), 3);
  near(seen("hlg-p3"), seen("hlg"), 3);
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("HDR in Display P3 (#1244)", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const run = (args: string[], stdin?: Uint8Array) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args], { stdin });
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  /** The four colours of `file`, a square of them. */
  const four = (file: string) => {
    const rgb = run([
      "-i",
      file,
      "-frames:v",
      "1",
      "-vf",
      "scale=64:64,format=rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    return [16, 48].flatMap((y) =>
      [16, 48].map((x) => [...rgb.subarray((y * 64 + x) * 3).subarray(0, 3)]),
    );
  };
  /** A second of those colours, big enough for a draft to use its small copy. */
  const video = (
    name: string,
    t: keyof typeof WROTE,
    primaries: string,
    trc: string,
    matrix: string,
  ) => {
    const two = new Uint16Array(WROTE[t].flat().map((v) => Math.round(v * 65535)));
    // `scale` before ffmpeg 9 knows only the short name.
    const scaled = matrix.replace("bt2020nc", "bt2020");
    const tags = `setparams=color_primaries=${primaries}:color_trc=${trc}:colorspace=${matrix}:range=tv`;
    run(
      [
        ...["-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", "2x2", "-r", "10", "-i", "-"],
        "-vf",
        `scale=1200:1200:flags=neighbor:out_color_matrix=${scaled}:out_range=tv,format=yuv420p10le,${tags},loop=9:1`,
        ...["-c:v", "ffv1", at(name)],
      ],
      new Uint8Array(two.buffer),
    );
    return at(name);
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-hdr-p3-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a photo has the colours of the same one in BT.2020", async () => {
    writeFileSync(at("p3.heic"), Buffer.from(PHOTO, "base64"));
    const want = WROTE.pq.map((c) => toSdr(c, "pq").map((v) => Math.round(v * 255)));
    near(four(await seekable(at("p3.heic"), at("home"))), want, 6);
  });

  // macOS writes Display P3 with BT.709's YUV matrix, a film master with BT.2020's.
  for (const [t, trc] of [
    ["pq", "smpte2084"],
    ["hlg", "arib-std-b67"],
  ] as const)
    test(`a ${t} video has them in a still, a draft and a final render`, async () => {
      const files = [
        video(`${t}-2020.mkv`, t, "bt2020", trc, "bt2020nc"),
        video(`${t}-p3.mkv`, `${t}-p3`, "smpte432", trc, "bt709"),
        video(`${t}-p3-2020.mkv`, `${t}-p3`, "smpte432", trc, "bt2020nc"),
      ];
      const seen: number[][][][] = [];
      for (const file of files) {
        const outs = [(await still(at("home"), file, 0, 256)) ?? ""];
        for (const draft of [true, false]) {
          const out = file.replace(".mkv", draft ? "-half.mp4" : ".mp4");
          await render(file, [{ from: 0, to: 0.8 }], { out, draft });
          outs.push(out);
        }
        seen.push(outs.map(four));
      }
      const [want = [], ...p3] = seen;
      for (const one of p3) for (const [i, got] of one.entries()) near(got, want[i] ?? [], 6);
    });
});
