import { expect, test } from "bun:test";
import { answering } from "../src/lib/use-change.ts";

test("a throw in done doesn't turn a change that landed into a refusal (#693)", async () => {
  const reported: unknown[] = [];
  const was = globalThis.reportError;
  globalThis.reportError = (e) => void reported.push(e);
  try {
    const boom = new Error("listener");
    const done = () => {
      throw boom;
    };
    expect(await answering(async () => "landed", done)()).toBe("landed");
    // A refusal stays the refusal that was asked about, not what done threw.
    const no = new Error("refused");
    await expect(answering(() => Promise.reject(no), done)()).rejects.toBe(no);
    expect(reported).toEqual([boom, boom]);
  } finally {
    globalThis.reportError = was;
  }
});

test("done is told whether the change was made", async () => {
  const told: boolean[] = [];
  await answering(
    async () => 1,
    (ok) => void told.push(ok),
  )();
  await answering(
    () => Promise.reject(new Error("x")),
    (ok) => void told.push(ok),
  )().catch(() => {});
  expect(told).toEqual([true, false]);
});
