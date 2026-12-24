import { describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import type { Samples } from "@mockingbird/grade";
import { oklabToDisplay } from "@mockingbird/grade/colour";
import { footage, shape } from "@mockingbird/grade/footage";
import type { V3 } from "@mockingbird/grade/inputs";
import { compare } from "@mockingbird/grade/metrics";
import { SQUARE, scopeFilters } from "../src/inspect/probe.ts";
import { SCOPE_IMAGES, scopeGraph } from "../src/inspect/scope-images.ts";
import { comparison, detail, toward } from "../src/inspect/scope-words.ts";
import { measure, report, type Scopes, scopes } from "../src/inspect/scopes.ts";
import { inspectTools } from "../src/inspect/tools.ts";

const night: Scopes = {
  frames: 4,
  luma: 0.18,
  low: 0.02,
  high: 0.41,
  shadows: 0.7,
  mids: 0.25,
  highlights: 0.05,
  crushed: 0.03,
  clipped: 0,
  saturation: 0.12,
  skin: 0.2,
  skinOffset: -3.2,
  footage: footage(shape(0.01, 0.2, 0.6, 0.3)),
};

test("scopes gives measurements with units, and a talking head's targets only when asked (#349)", () => {
  expect(report(night, "night.mp4 0.00-4.00 s")).toBe(
    [
      "night.mp4 0.00-4.00 s: 4 frames",
      "luma (0-1 of the legal range): mean 0.18, 5th to 95th percentile 0.02 to 0.41",
      "histogram (share of pixels): shadows 70.0%, mids 25.0%, highlights 5.0%",
      "crushed blacks 3.0%, clipped whites 0.0% of pixels",
      "saturation (0-1): mean 0.12",
      "skin: 20.0% of the picture, its hue 3.2° toward red of the skin-tone line",
      "footage: Rec.709, not log (all it has of log's signs: highlights stop at 0.600, dull colour, purity 0.300)",
    ].join("\n"),
  );
  const aimed = report(night, "night.mp4", true);
  expect(aimed).toContain(
    "(aim: mean 0.40 to 0.60 for a talking head, a film scene 0.26 to 0.47; 95th above 0.55)",
  );
  expect(aimed).toContain("of pixels (aim: each under 1%)");
  expect(aimed).toContain(
    "line (aim: from 5° toward red to 9° toward yellow, where finished films leave it)",
  );
});

/** `w`x`h`, one frame, each pixel `at(x, y)` in 0-1 display RGB. */
function still(at: (x: number, y: number) => V3, w = 32, h = 16): Samples {
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) rgb.set(at(x / w, y / h), (y * w + x) * 3);
  return { rgb, width: w, height: h, shots: [0] };
}

/** A grey ramp with a band of warm colour, its darks moved by `da` in Oklab a. */
const ramp = (da = 0) =>
  still((x, y) => {
    const L = 0.1 + 0.85 * x;
    const lab: V3 = y < 0.25 ? [L, 0.03, 0.06] : [L, 0, 0.01];
    lab[1] += da * Math.max(0, 1 - L / 0.45);
    return oklabToDisplay(lab).map((v) => Math.min(1, Math.max(0, v))) as V3;
  });

test("detail reads where the blacks and whites lean, the zones and the hue sectors (#564)", () => {
  // Blue blacks, red whites.
  const s = still((x) => (x < 0.5 ? [0.02, 0.02, 0.08] : [0.98, 0.9, 0.9]));
  const lines = detail(s).split("\n");
  expect(lines[0]).toBe(
    "RGB 1st percentile (R/G/B, 0-1): 0.020/0.020/0.080, blacks lean blue; 99th: 0.980/0.900/0.900, whites lean red",
  );
  expect(lines[2]).toStartWith("zones (mean Oklab, share of the picture): shadows L ");
  // Both halves have colour: the blacks are a blue (OkLCh about 280°), the whites a pink (about 15°).
  expect(lines[3]).toContain("100.0% of pixels have colour");
  expect(lines[3]).toContain("0-30° 50.0%");
  expect(lines[3]).toContain("270-300° 50.0%");
});

test("the comparison says which way each zone moved, signed clip minus reference (#564)", () => {
  const same = comparison(compare(ramp(), ramp()), "ref.png").split("\n");
  expect(same[0]).toBe("against ref.png (each change is the clip's from the reference's):");
  expect(same[1]).toBe(
    "distance in JNDs (ΔE_OK 0.02): 0.0 overall, 0.0 with content balanced (aim: under 2), 0.0 in lightness, 0.0 in colour",
  );
  expect(same).toContain("shadows: matched");
  expect(same).toContain("palette: 0.0 ΔE2000 apart");
  const green = comparison(compare(ramp(-0.04), ramp()), "ref.png").split("\n");
  const shadows = green.find((l) => l.startsWith("shadows:")) ?? "";
  expect(shadows).toMatch(/^shadows: .*0\.0\d\d greener \(a −0\.0\d\d\)$/);
  // The tint fades out by L 0.45, so the highlights barely move.
  expect(green.find((l) => l.startsWith("highlights:"))).not.toContain("greener");
  expect(toward(56, 11)).toBe("orange");
  expect(toward(140, -10)).toBe("yellow");
  expect(toward(350, 20)).toBe("red");
});

test("the scope pictures come from one ffmpeg graph with the skin-tone line drawn on (#564)", () => {
  const graph = scopeGraph(0.5, 4, "zscale=t=linear");
  expect(graph).toStartWith("[0:v]fps=1/0.5,zscale=t=linear,scale=320:-2,format=yuv444p,split=4");
  for (const name of SCOPE_IMAGES) expect(graph).toContain(`[${name}]`);
  expect(graph.match(/tmix=frames=4/g)).toHaveLength(4);
  expect(graph).toContain("geq=r='if(lte(abs((X-128)*0.8387-(128-Y)*-0.5446),0.7)");
});

/** One frame of BT.709 video-range YUV 4:4:4: the left half `left`, the right half `right`, or pixel `i` `left(i)`. */
function yuv(left: V3 | ((i: number) => V3), right?: V3, w = 8, h = 4): Uint8Array {
  const out = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = typeof left === "function" ? left(i) : i % w < w / 2 ? left : (right as V3);
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out[i] = Math.round(16 + 219 * y);
    out[w * h + i] = Math.round(128 + (224 * (b - y)) / 1.8556);
    out[2 * w * h + i] = Math.round(128 + (224 * (r - y)) / 1.5748);
  }
  return out;
}

const face: V3 = [0.72, 0.53, 0.43];

test("skin is read on the skin locus: varnished wood and sand aren't skin (#576)", () => {
  expect(measure(yuv(face, [0.5, 0.5, 0.5]), 8, 4).skin).toBeCloseTo(0.5, 6);
  // The hue test before took the wood for skin, so this read 100%.
  expect(measure(yuv(face, [0.55, 0.34, 0.16]), 8, 4).skin).toBeCloseTo(0.5, 6);
  expect(measure(yuv([0.86, 0.76, 0.58], [0.55, 0.34, 0.16]), 8, 4).skin).toBe(0);
});

test("scopes says whether footage is log, and what to do when it can't tell (#577)", () => {
  // A grey ramp, black to white, half of it red: Rec.709. Squeezed into 0.1 to 0.5 and greyed, it could be either.
  const ramp = (lo: number, hi: number, red: number) => (i: number) => {
    const v = lo + ((hi - lo) * i) / 255;
    return [v + (i % 2 ? red : 0), v, v] as V3;
  };
  const s = measure(yuv(ramp(0, 1, 0.3), undefined, 16, 16), 16, 16);
  expect(s.footage.kind).toBe("display");
  expect(measure(yuv(ramp(0.1, 0.5, 0.02), undefined, 16, 16), 16, 16).footage.kind).toBe(
    "ambiguous",
  );
  const log = footage(shape(0.036, 0.37, 0.61, 0.23));
  expect(report({ ...s, footage: log }, "a")).toContain(
    "footage: log (confidence 80%: blacks lifted to 0.036, highlights stop at 0.610, dull colour, purity 0.230, median at 0.582 of the range, as a log curve puts it). Set the grade's `input`",
  );
  expect(report({ ...s, footage: footage(shape(0.1, 0.25, 0.45, 0.2)) }, "a")).toContain(
    "footage: can't tell log from a very flat Rec.709 grade: blacks lifted to 0.100, highlights stop at 0.450, range only 0.350, dull colour, purity 0.200. Ask the user",
  );
});

const clip = join(import.meta.dir, "..", "..", "..", "bench", "fixtures", "clip.mp4");

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("scopes (integration)", () => {
  const tool = inspectTools.find((t) => t.name === "scopes") as (typeof inspectTools)[number];

  test("without the new arguments the tool's answer is the report alone", async () => {
    const plain = await tool.run({ path: clip });
    expect(plain).toBe(await scopes(clip, "64x36", { to: 2 }));
  });

  test("detail, a reference and the four pictures", async () => {
    const out = String(
      await tool.run({ path: clip, detail: true, reference: { path: clip }, images: true }),
    );
    expect(out).toContain("blacks lean");
    expect(out).toContain(`against ${clip} (each change`);
    const paths = [...out.matchAll(/^(\w+): (\/.+\.png)$/gm)];
    expect(paths.map((m) => m[1])).toEqual([...SCOPE_IMAGES]);
    for (const [, , path] of paths) expect(statSync(path as string).size).toBeGreaterThan(1000);
  }, 30_000);
});

test("with a grade, scopes squares the picture before it, as render does (#574)", () => {
  expect(scopeFilters(undefined, "GRADE")).toEqual({
    grade: `${SQUARE},GRADE`,
    sdr: `${SQUARE},GRADE`,
  });
  expect(scopeFilters("TONEMAP", "GRADE").sdr).toBe(`TONEMAP,${SQUARE},GRADE`);
  // Without one the picture is read as before: scaled to its square size.
  expect(scopeFilters("TONEMAP")).toEqual({ grade: undefined, sdr: "TONEMAP" });
  expect(scopeFilters()).toEqual({ grade: undefined, sdr: undefined });
});
