/**
 * Calls `each` on every one of `items`, `most` at a time, until `off` says to stop. The server walks
 * a folder or asks for a thread's versions each time, and the rest of the page asks it things too.
 * `each` sees to its own errors.
 */
export async function few<T>(
  items: readonly T[],
  each: (item: T) => Promise<void>,
  off: () => boolean = () => false,
  most = 3,
): Promise<void> {
  const left = [...items];
  const hand = async () => {
    while (left.length && !off()) await each(left.shift() as T);
  };
  await Promise.all(Array.from({ length: Math.min(most, left.length) }, hand));
}
