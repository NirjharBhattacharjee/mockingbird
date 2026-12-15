/**
 * Every object the versions of the project at `dir` hold, as text, in
 * pieces: every version on every branch, its threads', and any git still
 * keeps but no branch reaches (an undone version, a stash). A piece can end
 * part way through a word. Throws when git fails or can't be run.
 */
export async function eachObject(dir: string, take: (text: string) => void): Promise<void> {
  const p = Bun.spawn(
    ["git", "-C", dir, "cat-file", "--batch-all-objects", "--batch", "--unordered"],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const text = new TextDecoder();
  for await (const chunk of p.stdout) take(text.decode(chunk, { stream: true }));
  take(text.decode());
  const code = await p.exited;
  if (code !== 0) {
    const err = (await new Response(p.stderr).text()).trim();
    throw new Error(`git cat-file in ${dir} failed (${code}): ${err}`);
  }
}
