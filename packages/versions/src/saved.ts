import { git, versions } from "./git.ts";

/**
 * The JSON files the last `limit` versions of the folder at `dir` saved
 * holding `text`, whatever its case: each one's path from the folder and
 * what it held, a file saved the same in several versions once. Two git
 * calls per hundred versions, made only when asked.
 */
export function savedHolding(
  dir: string,
  text: string,
  limit = 200,
): { file: string; text: string }[] {
  const ids = versions(dir, limit).map((v) => v.id);
  const hits: string[] = [];
  // A hundred at a time keeps the command under Windows' length limit.
  for (let i = 0; i < ids.length; i += 100) {
    const r = git(dir, [
      "grep",
      "-l",
      "-i",
      "-F",
      "-e",
      text,
      ...ids.slice(i, i + 100),
      "--",
      "*.json",
    ]);
    hits.push(...r.out.split("\n").filter(Boolean)); // each `<version>:<path>`
  }
  if (!hits.length) return [];
  const r = Bun.spawnSync(["git", "-C", dir, "cat-file", "--batch"], {
    stdin: Buffer.from(`${hits.join("\n")}\n`),
  });
  const out = r.stdout;
  const seen = new Set<string>();
  const found: { file: string; text: string }[] = [];
  for (let at = 0, n = 0; at < out.length && n < hits.length; n++) {
    const end = out.indexOf(10, at);
    const [blob = "", , size] = out.subarray(at, end).toString().split(" ");
    if (size === undefined) break; // "missing": nothing after it can be trusted to line up
    at = end + 1 + Number(size) + 1;
    if (seen.has(blob)) continue;
    seen.add(blob);
    const hit = hits[n] ?? "";
    const file = hit.slice(hit.indexOf(":") + 1);
    found.push({ file, text: out.subarray(end + 1, end + 1 + Number(size)).toString() });
  }
  return found;
}
