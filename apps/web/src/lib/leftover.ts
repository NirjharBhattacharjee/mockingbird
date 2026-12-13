/**
 * Changes by hand an editor left to send when it closed, because another
 * conversation was opened mid-save (#429). Per conversation: each is one
 * chain, in order, that ends with the sentences of what was refused, if
 * anything was. A no doesn't stop the changes behind it, as it doesn't while
 * the editor is open (`use-change.ts`). The next editor of that conversation
 * waits for the chain, so two never send at once, and is told each no, since
 * nobody else was left to hear it.
 */
const chains = new Map<string, Promise<string | undefined>>();

/** What was refused so far and one more no, each sentence once. */
export function refused(nos: string | undefined, e: unknown): string {
  const no = e instanceof Error ? e.message : String(e);
  return !nos ? no : nos.includes(no) ? nos : `${nos} ${no}`;
}

/** Sends `rest` once `out`, the change still in flight, is in; `thread` is the conversation they were for. */
export function leave(
  thread: string,
  out: Promise<unknown> | undefined,
  rest: (() => Promise<unknown>)[],
): void {
  const earlier = chains.get(thread);
  const chain = (async () => {
    // A no nobody has heard yet stays, and a newer one is said after it.
    let no = await earlier;
    for (const call of [() => out, ...rest]) {
      try {
        await call();
      } catch (e) {
        no = refused(no, e);
      }
    }
    return no;
  })();
  chains.set(thread, chain);
  // Nothing refused: nothing to keep.
  void chain.then((no) => {
    if (!no && chains.get(thread) === chain) chains.delete(thread);
  });
}

/** Waits for what a closed editor left in `thread`, and gives what it was told no to, once. */
export async function settled(thread: string): Promise<string | undefined> {
  const chain = chains.get(thread);
  const no = await chain;
  if (chain && chains.get(thread) === chain) chains.delete(thread);
  return no;
}
