import { afterEach } from "bun:test";

/**
 * Fails a test whose page logged an error the test didn't expect: a `console.error`, an uncaught
 * exception, a crash, or an answer of 400 or more. Preloaded by `bun test` (bunfig.toml), so it
 * holds for every test that opens a page, with nothing to call. A request that got no answer
 * isn't counted: a CI machine loses its network for a moment (#1068, #1276).
 */

type Expected = { like: RegExp; must: boolean; met: boolean };
type Watch = {
  errors: string[];
  expected: Expected[];
  /** Asks each open page something, so an error it has already logged is in before the check. */
  asks: Set<() => Promise<unknown>>;
};

// On globalThis: the preload and a test file needn't be given the same copy of this module.
const store = globalThis as { __pageErrors?: Watch };
store.__pageErrors ??= { errors: [], expected: [], asks: new Set() };
const watch = store.__pageErrors;

/** Keeps an error a page logged, for the check after the test. */
export const pageError = (text: string) => void watch.errors.push(text);

/** Lets this test's pages log errors like `like`. With `must`, the test fails if none comes. */
export const expectPageError = (like: RegExp, must: boolean) =>
  void watch.expected.push({ like, must, met: false });

/** Has the check wait for `ask` first. Returns what takes it back, for a page that's closed. */
export function askFirst(ask: () => Promise<unknown>): () => void {
  watch.asks.add(ask);
  return () => void watch.asks.delete(ask);
}

/** What's wrong with a test's errors, a line each; nothing when they're the ones it expected. */
export function wrong(errors: string[], expected: Expected[]): string[] {
  const said = [];
  for (const error of errors) {
    const fits = expected.filter((e) => e.like.test(error));
    for (const e of fits) e.met = true;
    if (!fits.length) said.push(`the page logged: ${error}`);
  }
  for (const e of expected) {
    if (e.must && !e.met) said.push(`the page never logged the error expected: ${e.like}`);
  }
  return said;
}

afterEach(async () => {
  // A page that crashed, or whose Chrome is gone, never answers.
  const asked = Promise.allSettled([...watch.asks].map((ask) => ask()));
  if (watch.asks.size) await Promise.race([asked, Bun.sleep(1000)]);
  const said = wrong(watch.errors.splice(0), watch.expected.splice(0));
  if (said.length) throw new Error(said.join("\n"));
});
