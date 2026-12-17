/** Many files' text from one git run: what saving and reading many versions share (#584, #619). */

/** git in `dir` given `stdin`, its output as bytes. Throws when git fails. */
export function run(dir: string, args: string[], stdin: string): Buffer {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "core.quotePath=false", ...args], {
    stdin: Buffer.from(stdin),
  });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout;
}

/** The text of each blob in `ids`, from one `cat-file --batch`, read by its size as `savedHolding` does. */
export function blobs(dir: string, ids: string[]): Map<string, string> {
  const text = new Map<string, string>();
  if (!ids.length) return text;
  const out = run(dir, ["cat-file", "--batch"], `${ids.join("\n")}\n`);
  let at = 0;
  for (const id of ids) {
    const end = out.indexOf(10, at);
    const [sha, type, size] = out
      .subarray(at, end < 0 ? at : end)
      .toString()
      .split(" ");
    if (end < 0 || sha !== id || type !== "blob" || size === undefined) {
      throw new Error(`cat-file couldn't read ${id}`);
    }
    text.set(id, out.subarray(end + 1, end + 1 + Number(size)).toString());
    at = end + 1 + Number(size) + 1;
  }
  return text;
}

/** A changed file from a `--raw` line: its blob before and after, "" for a side with no text. */
export type RawFile = { status: string; name: string; was: string; now: string };

/**
 * A `--raw` line (":<mode> <mode> <id> <id> <status>") and its path as a `RawFile`. A side that
 * isn't there (all zeros) or is a folder with its own git (mode 160000, a commit this project
 * hasn't got) has no text.
 */
export function rawFile(line: string, name: string): RawFile {
  const [oldMode = "", newMode = "", was = "", now = "", status = ""] = line.slice(1).split(" ");
  const text = (mode: string, id: string) => (mode === "160000" || /^0+$/.test(id) ? "" : id);
  return { status, name, was: text(oldMode, was), now: text(newMode, now) };
}
