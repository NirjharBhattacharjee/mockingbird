/** The table and the contact sheet of everything done so far. */
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { JUDGES, ROWS, SHOTS } from "./shots.ts";
import { type Judging, type Store, save } from "./store.ts";

/** Ten shots can't show a smaller difference (README). */
export const TELLS = 0.7;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
/** A link from the sheet to a file beside it: with forward slashes, on Windows too. */
const href = (from: string, to: string) => relative(from, to).replaceAll("\\", "/");
const line = (cells: unknown[]) => `| ${cells.join(" | ")} |`;

/** A row's score for one shot: the mean of the five points and of the judges. */
const scoreOf = (judged: Judging[], row: string) => {
  const all = judged.flatMap((j) => j.scores[row] ?? []);
  return all.length ? mean(all) : undefined;
};

export function report(s: Store, shots = Object.keys(SHOTS)) {
  const judged = new Map(
    shots.map((shot) => [shot, JUDGES.flatMap((_, n) => s.judged(shot, n) ?? [])]),
  );
  const of = (shot: string, row: string) => scoreOf(judged.get(shot) ?? [], row);
  const rows = ROWS.filter((row) => shots.some((shot) => s.drawn(row, shot)));
  const out = [
    line([
      "Row",
      "Shots",
      "Score",
      "Against the test's clips",
      "No clip",
      "Minutes",
      "Permission questions",
      "Questions to the user",
      "List price",
    ]),
    line(Array(9).fill("---")),
  ];
  for (const row of rows) {
    const drawn = shots.flatMap((shot) => s.drawn(row, shot) ?? []);
    const pairs = shots.flatMap((shot) => {
      const [a, b] = [of(shot, row), of(shot, "test")];
      return a === undefined || b === undefined ? [] : [[a, b] as const];
    });
    const by = mean(pairs.map(([a, b]) => a - b));
    const cost = sum(drawn.map((d) => d.costUsd ?? 0));
    out.push(
      line([
        ...[row, `${drawn.length} of ${Object.keys(SHOTS).length}`],
        pairs.length ? mean(pairs.map(([a]) => a)).toFixed(1) : "not judged",
        pairs.length ? `${by > 0 ? "+" : ""}${by.toFixed(1)}` : "not judged",
        ...[drawn.filter((d) => !d.clip).length, Math.round(sum(drawn.map((d) => d.minutes)))],
        ...[sum(drawn.map((d) => d.permissions)), sum(drawn.map((d) => d.questions))],
        cost ? `$${cost.toFixed(2)}` : "not said",
      ]),
    );
  }
  out.push("", "| Shot | The test's |".concat(rows.map((r) => ` ${r} |`).join("")));
  out.push(line(Array(rows.length + 2).fill("---")));
  for (const shot of shots) {
    const cells = rows.map((row) => {
      const d = s.drawn(row, shot);
      if (!d) return "";
      const with_ = d.drewWith.join(", ") || "unknown";
      const how = d.clip ? with_ : `no clip: ${d.why}`;
      return `${of(shot, row)?.toFixed(1) ?? "-"} (${how}, ${d.minutes} min)`;
    });
    out.push(line([shot, of(shot, "test")?.toFixed(1) ?? "-", ...cells]));
  }
  out.push("");
  for (const row of rows) {
    const at = s.settings(row);
    const models = new Set(shots.flatMap((shot) => s.drawn(row, shot)?.models ?? []));
    if (at)
      out.push(
        `- ${row}: engine ${at.engine}, ${at.model}, effort ${at.effort}, used ${[...models].join(", ") || "not said"}, SDKROOT ${at.sdk}`,
      );
  }
  const judging = sum([...judged.values()].flat().map((j) => j.costUsd ?? 0));
  out.push(`- The judging: ${JUDGES.join(", ")}, $${judging.toFixed(2)} at list prices`);
  out.push(
    "",
    `A difference under ${TELLS} is one that ten shots can't tell from none, and fewer shots tell less.`,
    "The judges saw stills. Watch the clips as well.",
  );
  return `${out.join("\n")}\n`;
}

const text = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

/** One page with a frame of every clip, beside what the judges said about it. */
export function sheet(s: Store, shots = Object.keys(SHOTS)): string {
  const rows = ["test", ...ROWS.filter((row) => shots.some((shot) => s.drawn(row, shot)))];
  const cell = (row: string, shot: string) => {
    const judged = JUDGES.flatMap((_, n) => s.judged(shot, n) ?? []);
    const [picture, clip] = [s.picture(row, shot), s.clip(row, shot)];
    // By the saved result: an earlier try can have left its files.
    const d = s.drawn(row, shot);
    const has = row === "test" || !!d?.clip;
    const image =
      has && existsSync(picture)
        ? `<img src="${href(s.out, picture)}" alt="${shot}, ${row}">`
        : text(d?.why ?? "not drawn");
    const link = has && existsSync(clip) ? `<a href="${href(s.out, clip)}">${image}</a>` : image;
    const said = judged.map((j) => j.why[row]).filter((why) => why !== undefined);
    const score = scoreOf(judged, row)?.toFixed(1) ?? "";
    return `<td>${link}<p><b>${score}</b> ${said.map((why) => text(String(why))).join("<br>")}</p></td>`;
  };
  const body = shots
    .map(
      (shot) =>
        `<tr><th>${text(SHOTS[shot] ?? shot)}</th>${rows.map((r) => cell(r, shot)).join("")}</tr>`,
    )
    .join("\n");
  return `<!doctype html><meta charset="utf-8"><title>eval:shots</title>
<style>body{font:14px system-ui;margin:24px}th{width:12em;text-align:left;vertical-align:top}td{vertical-align:top;padding:0 12px 24px 0}img{width:320px}</style>
<table><tr><th></th>${rows.map((r) => `<th>${r}</th>`).join("")}</tr>
${body}</table>
`;
}

export function saveReport(s: Store): string {
  const table = report(s);
  save(`${s.out}/table.md`, table);
  save(`${s.out}/sheet.html`, sheet(s));
  return table;
}
