/** git in `dir` without blocking: a search over many versions can take seconds. */
async function git(dir: string, args: string[], stdin?: Uint8Array) {
  let p: ReturnType<typeof Bun.spawn>;
  try {
    p = Bun.spawn(["git", "-C", dir, ...args], {
      stdin: stdin ?? "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
  } catch {
    return Buffer.alloc(0); // no git to run: no versions to read, as below
  }
  const out = Buffer.from(await new Response(p.stdout as ReadableStream).arrayBuffer());
  await p.exited;
  return out;
}

/**
 * The JSON files the last `limit` versions of each folder in `dirs` (a
 * project and its threads) saved holding any of `texts`, whatever its case:
 * each one's path from the folder and what it held, a file saved the same
 * at the same path in several versions once. Threads share the project's
 * history, so each version is searched once, from the first folder that's there.
 *
 * A git that fails finds nothing rather than refusing: if git can't read
 * the versions, going back to one can't use them either.
 */
export async function savedHolding(
  dirs: string[],
  texts: string[],
  limit = 200,
): Promise<{ file: string; text: string }[]> {
  const logs = await Promise.all(
    dirs.map((d) => git(d, ["log", "-n", String(limit), "--format=%H"])),
  );
  const ids = [...new Set(logs.flatMap((l) => l.toString().split("\n").filter(Boolean)))];
  const repo = dirs[logs.findIndex((l) => l.length > 0)];
  if (!repo) return [];
  const hits: string[] = [];
  // A hundred at a time keeps the command under Windows' length limit.
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100);
    const e = texts.flatMap((t) => ["-e", t]);
    const out = await git(repo, ["grep", "-l", "-z", "-i", "-F", ...e, ...some, "--", "*.json"]);
    // Each `<version>:<path>`, the path as it is: without -z git quotes one holding `"`.
    // ponytail: cat-file reads a line each, so a path holding a newline is left out. Its -z needs git 2.43.
    hits.push(
      ...out
        .toString()
        .split("\0")
        .filter((h) => h && !h.includes("\n")),
    );
  }
  if (!hits.length) return [];
  const out = await git(repo, ["cat-file", "--batch"], Buffer.from(`${hits.join("\n")}\n`));
  const seen = new Set<string>();
  const found: { file: string; text: string }[] = [];
  for (let at = 0, n = 0; at < out.length && n < hits.length; n++) {
    const end = out.indexOf(10, at);
    const [blob = "", , size] = out.subarray(at, end).toString().split(" ");
    if (size === undefined) break; // "missing": nothing after it can be trusted to line up
    at = end + 1 + Number(size) + 1;
    const hit = hits[n] ?? "";
    const file = hit.slice(hit.indexOf(":") + 1);
    // The same file at another path names other files: its paths are from where it is.
    if (seen.has(`${blob} ${file}`)) continue;
    seen.add(`${blob} ${file}`);
    found.push({ file, text: out.subarray(end + 1, end + 1 + Number(size)).toString() });
  }
  return found;
}
