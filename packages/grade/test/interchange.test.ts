import { expect, test } from "bun:test";
import { GRADE_DEFAULTS } from "../src/index.ts";
import {
  CANONICAL,
  CDL_KEYS,
  gradeCdl,
  haldIdentity,
  haldLevel,
  lutFn,
  read3dl,
  readCdl,
  readCube,
  readHald,
  writeCdl,
  writeCube,
} from "../src/interchange.ts";

const near = (a: number[], b: number[], eps = 1e-6) =>
  expect(Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number))))).toBeLessThan(eps);

/** Red fastest, as a .cube keeps it: `out` maps (r, g, b) in {0, 1} to the row. */
const cube2 = (out: (r: number, g: number, b: number) => number[], head = "") =>
  [
    head,
    "LUT_3D_SIZE 2",
    ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => out(r, g, b).join(" ")))),
  ].join("\n");

test(".cube keeps red fastest, and a 33-point file written from it reads back the same", () => {
  const f = readCube(cube2((r, g, b) => [b, g, r]));
  near(f([1, 0, 0]), [0, 0, 1]);
  near(f([0, 0, 1]), [1, 0, 0]);
  near(f([0.5, 0.5, 0.5]), [0.5, 0.5, 0.5]);
  const again = readCube(writeCube(f, "swap"));
  near(again([1, 0, 0.25]), f([1, 0, 0.25]));
  expect(writeCube(again, "swap").split("\n")[1]).toBe(`LUT_3D_SIZE ${CANONICAL}`);
});

test(".cube takes Resolve's 1D shaper before the 3D table, and DOMAIN_MIN/MAX", () => {
  const shaper = "LUT_1D_SIZE 3\n0 0 0\n0.25 0.25 0.25\n1 1 1\n";
  const f = readCube(`${shaper}${cube2((r, g, b) => [r, g, b])}`);
  near(f([0.5, 0.5, 0.5]), [0.25, 0.25, 0.25]);
  near(f([1, 0, 0]), [1, 0, 0]);
  const wide = readCube(cube2((r, g, b) => [r, g, b], "DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2"));
  near(wide([1, 0, 2]), [0.5, 0, 1]);
  const only1d = readCube(shaper);
  near(only1d([0.5, 1, 0]), [0.25, 1, 0]);
});

test(".cube refuses a file whose rows don't match its size", () => {
  expect(() => readCube("LUT_3D_SIZE 2\n0 0 0\n")).toThrow("rows");
  expect(() => readCube("0 0 0")).toThrow("LUT_1D_SIZE or LUT_3D_SIZE");
  expect(() => readCube(`LUT_3D_SIZE 2\nDOMAIN_MAX 0 0 0\n${"0 0 0\n".repeat(8)}`)).toThrow(
    "DOMAIN",
  );
});

// Output is (B, R, G) of the input; blue is the fastest-changing input in a .3dl.
const HAND = `0 1023
0 0 0
1023 0 0
0 0 1023
1023 0 1023
0 1023 0
1023 1023 0
0 1023 1023
1023 1023 1023
`;

test(".3dl is read with blue fastest, checked against a hand-written file", () => {
  const f = lutFn(read3dl(HAND));
  near(f([0, 0, 1]), [1, 0, 0]);
  near(f([1, 0, 0]), [0, 1, 0]);
  near(f([0, 1, 0]), [0, 0, 1]);
  near(f([1, 1, 1]), [1, 1, 1]);
});

test("a 64-point .3dl (786k values) reads without overflowing the stack", () => {
  const n = 64;
  const rows: string[] = [];
  for (let i = 0; i < n ** 3; i++) {
    const [r, g, b] = [Math.floor(i / n ** 2), Math.floor(i / n) % n, i % n];
    rows.push([r, g, b].map((v) => Math.round((v * 4095) / (n - 1))).join(" "));
  }
  expect(read3dl(rows.join("\n")).size).toBe(n);
});

test(".3dl without a header or with a Mesh line takes the bit depth from the file", () => {
  const body = HAND.split("\n").slice(1).join("\n");
  near(lutFn(read3dl(body))([0, 0, 1]), [1, 0, 0]);
  const twelve = HAND.replaceAll("1023", "4095");
  near(lutFn(read3dl(`Mesh 1 12\n${twelve}`))([0, 0, 1]), [1, 0, 0]);
  expect(() => read3dl("1 2 3\n4 5 6")).toThrow("cube of rows");
});

/** The identity Hald CLUT of `level` as pixels, each point's value made by `value`. */
function hald(level: number, value: (k: number, n: number) => number) {
  const [n, side] = [level * level, level ** 3];
  const px = new Uint16Array(side * side * 3);
  for (let i = 0; i < n ** 3; i++)
    px.set(
      [i % n, Math.floor(i / n) % n, Math.floor(i / n ** 2)].map((k) => value(k, n)),
      i * 3,
    );
  return { px, side };
}

test("a Hald CLUT of the identity, in 16 or 8 bits, is the identity LUT", () => {
  expect(haldLevel(64)).toBe(4);
  expect(haldLevel(100)).toBeUndefined();
  const id = writeCube((c) => c, "id")
    .split("\n")
    .slice(2)
    .join(" ")
    .trim()
    .split(/\s+/)
    .map(Number);
  const back = (h: ReturnType<typeof hald>) =>
    writeCube(readHald(h.px, h.side), "h")
      .split("\n")
      .slice(2)
      .join(" ")
      .trim()
      .split(/\s+/)
      .map(Number);
  // 16 bits: the points are where the file says. 8 bits: each was rounded to 255ths, and is read as that.
  near(back(hald(4, (k, n) => Math.round((k / (n - 1)) * 65535))), id, 1e-5);
  near(back(hald(4, (k, n) => Math.round((255 * k) / (n - 1)) * 257)), id, 1e-5);
  const made = haldIdentity(4);
  expect(made).toHaveLength(64 * 64 * 3);
  near(back({ px: Uint16Array.from(made, (v) => v * 257), side: 64 }), id, 1e-5);
  expect(() => readHald(new Uint16Array(63 * 63 * 3), 63)).toThrow("Hald");
});

const NS = ["urn:ASC:CDL:v1.2", "urn:ASC:CDL:v0.5"];

test("a CDL reads from .ccc, .cc and .cdl in either namespace, each correction by its id", () => {
  for (const ns of NS) {
    const cc = (id: string, slope: string) => `<ColorCorrection id="${id}">
  <SOPNode><Description>x</Description><Slope>${slope}</Slope><Offset>0.01 -0.02 0.03</Offset><Power>1 1.1 0.9</Power></SOPNode>
  <SATNode><Saturation>0.8</Saturation></SATNode></ColorCorrection>`;
    const ccc = `<?xml version="1.0"?><ColorCorrectionCollection xmlns="${ns}">${cc("a", "1.2 1 0.9")}${cc("b", "1 1 1")}</ColorCorrectionCollection>`;
    const [a, b] = readCdl(ccc);
    expect(a?.id).toBe("a");
    expect(a?.cdl).toEqual(
      pick({
        ...GRADE_DEFAULTS,
        cdlSlopeR: 1.2,
        cdlSlopeB: 0.9,
        cdlOffsetR: 0.01,
        cdlOffsetG: -0.02,
        cdlOffsetB: 0.03,
        cdlPowerG: 1.1,
        cdlPowerB: 0.9,
        cdlSat: 0.8,
      }),
    );
    expect(b?.id).toBe("b");
    expect(
      readCdl(`<ColorCorrection xmlns="${ns}" id="solo">${cc("x", "1 1 1")}</ColorCorrection>`),
    ).toHaveLength(1);
    const cdl = `<ColorDecisionList xmlns="${ns}"><ColorDecision><ColorCorrection id="d">
      <SATNode><Saturation>1.5</Saturation></SATNode></ColorCorrection></ColorDecision></ColorDecisionList>`;
    expect(readCdl(cdl)[0]).toEqual({
      id: "d",
      cdl: { ...pick(GRADE_DEFAULTS), cdlSat: 1.5 },
    });
  }
});

const pick = (g: Record<string, unknown> | undefined) =>
  Object.fromEntries(CDL_KEYS.map((k) => [k, g?.[k]])) as ReturnType<typeof gradeCdl>["cdl"];

test("an EDL's ASC_SOP and ASC_SAT lines are one correction per event", () => {
  const edl = `TITLE: x
001  AX       V     C        01:00:00:00 01:00:02:00 00:00:00:00 00:00:02:00
*ASC_SOP (1.1 1.0 0.9)(0.0 0.01 0.0)(1.0 1.0 1.2)
*ASC_SAT 0.9
002  AX       V     C        01:00:02:00 01:00:04:00 00:00:02:00 00:00:04:00
*ASC_SAT 1.3
`;
  const [one, two] = readCdl(edl);
  expect(one).toEqual({
    id: "001",
    cdl: {
      ...pick(GRADE_DEFAULTS),
      cdlSlopeR: 1.1,
      cdlSlopeB: 0.9,
      cdlOffsetG: 0.01,
      cdlPowerB: 1.2,
      cdlSat: 0.9,
    },
  });
  expect(two).toEqual({ id: "002", cdl: { ...pick(GRADE_DEFAULTS), cdlSat: 1.3 } });
  expect(() => readCdl("hello")).toThrow("No ASC CDL");
  expect(() => readCdl("*ASC_SOP (9 1 1)(0 0 0)(1 1 1)")).toThrow("cdlSlopeR");
});

test("a CDL written reads back equal, as .cc, .ccc and .cdl", () => {
  const cdl = {
    ...pick(GRADE_DEFAULTS),
    cdlSlopeG: 1.25,
    cdlOffsetB: -0.015,
    cdlPowerR: 0.85,
    cdlSat: 1.1,
  };
  for (const kind of ["cc", "ccc", "cdl"] as const) {
    const text = writeCdl("shot<1>", cdl, kind);
    expect(text).toContain('xmlns="urn:ASC:CDL:v1.2"');
    expect(readCdl(text)).toEqual([{ id: "shot_1_", cdl }]);
  }
});

test("a grade holds a CDL only when it sets nothing else", () => {
  const g = { ...GRADE_DEFAULTS, cdlSlopeR: 1.1 };
  expect(gradeCdl(g).extra).toEqual([]);
  expect(gradeCdl(g).cdl.cdlSlopeR).toBe(1.1);
  expect(gradeCdl({ ...g, exposure: 0.5, look: "punchy", grain: 0.2 }).extra).toEqual([
    "exposure",
    "grain",
    "look",
  ]);
});

test("a .cube whose input range isn't two rising numbers is refused (#941)", () => {
  const id = writeCube((c) => c, "id", 2);
  const oneD = "LUT_1D_SIZE 2\n0 0 0\n1 1 1\n";
  for (const [key, text] of [
    ["LUT_3D_INPUT_RANGE", id],
    ["LUT_1D_INPUT_RANGE", oneD],
  ] as const) {
    for (const bad of ["", "0", "a b", "0 0", "1 0", "0 1 2", "0 Infinity"])
      expect(() => readCube(`${key} ${bad}\n${text}`)).toThrow(`${key} isn't two numbers`);
    // As Resolve writes it, and a wider range as log shapers have.
    near(readCube(`${key} 0.0000000000 1.0000000000\n${text}`)([0.5, 0.25, 1]), [0.5, 0.25, 1]);
    near(readCube(`${key}\t-1 1 # range\r\n${text}`)([0, 0, 0]), [0.5, 0.5, 0.5]);
  }
});
