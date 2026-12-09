/**
 * Changes by hand an editor left to send when it closed, because another
 * conversation was opened mid-save (#429). Per conversation: each is one
 * chain, in order, that ends with the sentence of a refusal, if there was one.
 * A no stops the changes behind it, as it does while the editor is open. The
 * next editor of that conversation waits for the chain, so two never send at
 * once, and is told the no, since nobody else was left to hear it.
 */
const chains = new Map<string, Promise<string | undefined>>();

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Sends `rest` once `out`, the change still in flight, is in; `thread` is the conversation they were for. */
export function leave(
  thread: string,
  out: Promise<unknown> | undefined,
  rest: (() => Promise<unknown>)[],
): void {
  const earlier = chains.get(thread);
  const chain = (async () => {
    // A no nobody has heard yet stays until a newer one replaces it.
    let no = await earlier;
    try {
      await out;
      for (const call of rest) await call();
    } catch (e) {
      no = said(e);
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
