/**
 * The messages this window has sent that its conversation hasn't shown yet, by thread, so the
 * conversation can tell its own message (which comes into view, #416) from one sent from another
 * window (which doesn't move a reader).
 */
const owed = new Map<string, number>();

/** This window is sending a message to `thread`; `sent` says whether it went. */
export function markSent(thread: string, sent: Promise<boolean>): void {
  owed.set(thread, (owed.get(thread) ?? 0) + 1);
  sent.then((ok) => ok || owed.set(thread, Math.max(0, (owed.get(thread) ?? 1) - 1)));
}

/** A new message of `thread`'s came in: whether it's one this window sent. */
export function takeSent(thread: string): boolean {
  const n = owed.get(thread) ?? 0;
  owed.set(thread, Math.max(0, n - 1));
  return n > 0;
}

/** `thread`'s conversation has just opened with every message it has: none of them is owed. */
export function clearSent(thread: string): void {
  owed.delete(thread);
}
