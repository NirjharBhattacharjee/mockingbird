/**
 * The ASC CDL as grade settings (docs/COLOUR.md §10): read from `.cdl`/`.cc`/
 * `.ccc` XML (both namespaces) or an EDL's `*ASC_SOP`/`*ASC_SAT` lines, and
 * written back. No I/O; `interchange.ts` re-exports it.
 */
import { GRADE_DEFAULTS, GRADE_RANGES, type Grade, type GradeNumber } from "./index.ts";

type V3 = [number, number, number];
const numbers = (line: string) =>
  line
    .trim()
    .split(/[\s,]+/)
    .map(Number);

/** The ASC CDL's ten numbers as grade settings. */
export const CDL_KEYS = [
  ...["cdlSlopeR", "cdlSlopeG", "cdlSlopeB", "cdlOffsetR", "cdlOffsetG", "cdlOffsetB"],
  ...["cdlPowerR", "cdlPowerG", "cdlPowerB", "cdlSat"],
] as const satisfies readonly GradeNumber[];
export type CdlKey = (typeof CDL_KEYS)[number];
export type Cdl = Pick<Grade, CdlKey>;
export type CdlCorrection = { id: string; cdl: Cdl };

const identity = (): Cdl => Object.fromEntries(CDL_KEYS.map((k) => [k, GRADE_DEFAULTS[k]])) as Cdl;

/** A correction from slope, offset and power triples and a saturation, each as the file wrote it. */
function correction(id: string, sop?: V3[], sat?: number): CdlCorrection {
  const cdl = identity();
  if (sop) {
    const parts = ["Slope", "Offset", "Power"] as const;
    for (const [i, p] of parts.entries())
      for (const [j, c] of (["R", "G", "B"] as const).entries())
        cdl[`cdl${p}${c}`] = (sop[i] as V3)[j] as number;
  }
  if (sat !== undefined) cdl.cdlSat = sat;
  for (const k of CDL_KEYS) {
    const { min, max } = GRADE_RANGES[k];
    const v = cdl[k];
    if (!Number.isFinite(v) || v < min || v > max)
      throw new Error(`CDL "${id}": ${k} is ${v}; mockingbird takes ${min} to ${max}.`);
  }
  return { id, cdl };
}

const triple = (s: string | undefined): V3 | undefined => {
  if (s === undefined) return;
  const v = numbers(s);
  if (v.length !== 3)
    throw new Error(`A CDL's slope, offset and power are three numbers each; got "${s.trim()}".`);
  return v as V3;
};

/**
 * Every correction in a `.cdl`, `.cc` or `.ccc` (the ASC namespaces
 * `urn:ASC:CDL:v1.2` and the older ones, which this reads the same way: the
 * names, not the namespace) or an EDL's `*ASC_SOP` and `*ASC_SAT` lines, each
 * by its id (the XML's `id`, or the EDL event's number).
 */
export function readCdl(text: string): CdlCorrection[] {
  if (/<\s*(\w+:)?ColorCorrection[\s>]/i.test(text)) {
    const xml = text.replace(/<!--[\s\S]*?-->/g, "");
    const found = [
      ...xml.matchAll(
        /<\s*(?:\w+:)?ColorCorrection\b([^>]*)>([\s\S]*?)<\/\s*(?:\w+:)?ColorCorrection\s*>/gi,
      ),
    ];
    const tag = (body: string, name: string) =>
      body.match(new RegExp(`<\\s*(?:\\w+:)?${name}\\s*>([^<]*)<`, "i"))?.[1];
    const out = found.map((m, i) => {
      const id = (m[1] as string).match(/\bid\s*=\s*["']([^"']*)["']/i)?.[1] ?? `${i + 1}`;
      const body = m[2] as string;
      const sat = tag(body, "Saturation");
      const sop = [
        triple(tag(body, "Slope")),
        triple(tag(body, "Offset")),
        triple(tag(body, "Power")),
      ];
      return correction(
        id,
        sop.some(Boolean)
          ? sop.map(
              (t, j) =>
                t ??
                ([
                  [1, 1, 1],
                  [0, 0, 0],
                  [1, 1, 1],
                ][j] as V3),
            )
          : undefined,
        sat === undefined ? undefined : Number(sat),
      );
    });
    if (out.length) return out;
    throw new Error("The CDL has a ColorCorrection that isn't closed.");
  }
  const events = new Map<string, { sop?: V3[]; sat?: number }>();
  let id = "1";
  for (const line of text.split(/\r?\n/)) {
    const event = line.match(/^\s*(\d{1,6})\s+\S/);
    if (event) id = event[1] as string;
    const sop = line.match(/^\*\s*ASC_SOP\s*\(([^)]*)\)\s*\(([^)]*)\)\s*\(([^)]*)\)/i);
    const sat = line.match(/^\*\s*ASC_SAT\s+(\S+)/i);
    if (sop)
      events.set(id, {
        ...events.get(id),
        sop: [triple(sop[1]), triple(sop[2]), triple(sop[3])] as V3[],
      });
    if (sat) events.set(id, { ...events.get(id), sat: Number(sat[1]) });
  }
  if (!events.size)
    throw new Error(
      "No ASC CDL found: expected ColorCorrection XML or EDL *ASC_SOP / *ASC_SAT lines.",
    );
  return [...events].map(([k, e]) => correction(k, e.sop, e.sat));
}

const num = (v: number) => String(+v.toFixed(6));

/**
 * `cdl` as ASC CDL v1.2: a bare `ColorCorrection` (`.cc`), a
 * `ColorCorrectionCollection` (`.ccc`) or a `ColorDecisionList` (`.cdl`).
 */
export function writeCdl(id: string, cdl: Cdl, kind: "cc" | "ccc" | "cdl" = "ccc"): string {
  const trio = (p: "Slope" | "Offset" | "Power") =>
    (["R", "G", "B"] as const).map((c) => num(cdl[`cdl${p}${c}`])).join(" ");
  const safe = id.replace(/[<>&"']/g, "_");
  const body = [
    `<ColorCorrection id="${safe}">`,
    "  <SOPNode>",
    `    <Slope>${trio("Slope")}</Slope>`,
    `    <Offset>${trio("Offset")}</Offset>`,
    `    <Power>${trio("Power")}</Power>`,
    "  </SOPNode>",
    "  <SATNode>",
    `    <Saturation>${num(cdl.cdlSat)}</Saturation>`,
    "  </SATNode>",
    "</ColorCorrection>",
  ];
  const head = '<?xml version="1.0" encoding="UTF-8"?>';
  const ns = 'xmlns="urn:ASC:CDL:v1.2"';
  if (kind === "cc")
    return `${head}\n${body.join("\n").replace("<ColorCorrection ", `<ColorCorrection ${ns} `)}\n`;
  const [outer, inner] =
    kind === "ccc" ? ["ColorCorrectionCollection", ""] : ["ColorDecisionList", "ColorDecision"];
  const lines = body.map((l) => `${inner ? "    " : "  "}${l}`);
  return `${[
    head,
    `<${outer} ${ns}>`,
    ...(inner ? [`  <${inner}>`, ...lines, `  </${inner}>`] : lines),
    `</${outer}>`,
  ].join("\n")}\n`;
}

/**
 * The CDL of a grade, and the settings that have no place in one. A grade
 * holds a CDL only if every other setting is at its default.
 */
export function gradeCdl(grade: Grade): { cdl: Cdl; extra: string[] } {
  const extra = (Object.keys(GRADE_DEFAULTS) as (keyof Grade)[])
    .filter((k) => k !== "fitted" && !(CDL_KEYS as readonly string[]).includes(k))
    .filter((k) => grade[k] !== GRADE_DEFAULTS[k])
    .sort();
  return { cdl: Object.fromEntries(CDL_KEYS.map((k) => [k, grade[k]])) as Cdl, extra };
}
