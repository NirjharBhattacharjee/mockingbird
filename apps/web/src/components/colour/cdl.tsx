import { GRADE_ABOUT, type GradeNumber } from "@mockingbird/wire";
import type { TableRow } from "./numbers";

const CHANNELS = [
  ["R", "red"],
  ["G", "green"],
  ["B", "blue"],
] as const;

/** The numbers of an ASC CDL, the grade other tools and cameras pass round: slope, offset, power and saturation. */
export const CDL_ROWS: readonly TableRow[] = [
  ...(
    [
      ["Slope", "cdlSlope"],
      ["Offset", "cdlOffset"],
      ["Power", "cdlPower"],
    ] as const
  ).map(([name, k]) => ({
    name,
    about: GRADE_ABOUT[`${k}R`],
    cells: CHANNELS.map(
      ([c, channel]) => [`${k}${c}` as const, `CDL ${name.toLowerCase()} ${channel}`] as const,
    ),
  })),
  {
    name: "Saturation",
    about: GRADE_ABOUT.cdlSat,
    cells: [undefined, undefined, ["cdlSat", "CDL saturation"]],
  },
];

/** The keys the CDL's reset puts back. */
export const CDL: GradeNumber[] = CDL_ROWS.flatMap((r) => r.cells.flatMap((c) => (c ? c[0] : [])));
