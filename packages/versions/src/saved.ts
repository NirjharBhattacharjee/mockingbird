/** git in `dir` without blocking: a search over many versions can take seconds. */
async function git(dir: string, args: string[], stdin?: Uint8Array) {
  const p = Bun.spawn(["git", "-C", dir, "-c", "core.quotePath=false", ...args], {
    stdin: stdin ?? "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const out = Buffer.from(await new Response(p.stdout).arrayBuffer());
  await p.exited;
  return out;
}

/**
 * The JSON files the last `limit` versions of each folder in `dirs` (a
 * project and its threads) saved holding `text`, whatever its case: each
 * one's path from the folder and what it held, a file saved the same in
 * several versions once. Threads share the project's history, so each
 * version is searched once, from the first folder that's there.
 *
 * A git that fails finds nothing rather than refusing: if git can't read
 * the versions, going back to one can't use them either.
 */
export async function savedHolding(
  dirs: string[],
  text: string,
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
    const out = await git(repo, ["grep", "-l", "-i", "-F", "-e", text, ...some, "--", "*.json"]);
    hits.push(...out.toString().split("\n").filter(Boolean)); // each `<version>:<path>`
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
    if (seen.has(blob)) continue;
    seen.add(blob);
    const hit = hits[n] ?? "";
    const file = hit.slice(hit.indexOf(":") + 1);
    found.push({ file, text: out.subarray(end + 1, end + 1 + Number(size)).toString() });
  }
  return found;
}
