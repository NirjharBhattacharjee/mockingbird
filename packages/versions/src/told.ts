/** An error written for the user, with no path and none of git's own words: the workspace says it whole. */
export class Told extends Error {}

/** What reading the versions in `dir` throws when git can't: what git said goes to the log (#459). */
export function unreadable(dir: string, cause: unknown): Told {
  console.error(`mockingbird: reading the versions in ${dir}: ${cause}`);
  return new Told(
    "mockingbird couldn't read the versions there. Run `mockingbird doctor` to see what's missing.",
    { cause },
  );
}
