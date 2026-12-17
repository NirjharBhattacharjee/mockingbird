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
