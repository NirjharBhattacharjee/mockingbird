import { expect, test } from "bun:test";
import { type Chrome, NO_ROOM } from "../src/chrome.ts";
import { capture, onClock } from "../src/tab.ts";

const slow = {
  send: async (method: string) => {
    throw new Error(`Chrome didn't answer ${method} in 60 s`);
  },
} as unknown as Chrome;
const tab = { session: "s", targetId: "t", audio: null, drawVideo: false };

test("a page too slow to draw is told of everyFrame, once (#975)", async () => {
  const unset = await onClock(slow, tab, "step(0, 7)", 7, 10).catch((e: Error) => e.message);
  expect(unset).toContain("the page failed by 0.70 s (frame 7): Chrome didn't answer");
  expect(unset).toContain("mockingbird.everyFrame = false");
  // The GPU's work is waited for while the frame is captured, so it can be slow there too.
  expect(await capture(slow, tab, 7, 10).catch((e: Error) => e.message)).toContain("everyFrame");
  for (const everyFrame of [true, false]) {
    const said = await onClock(slow, { ...tab, everyFrame }, "step(0, 7)", 7, 10).catch(
      (e: Error) => e.message,
    );
    expect(said).toContain("Draw less in each frame");
    expect(said).not.toContain("everyFrame");
  }
});

test("a tab that crashed over a page has the page's own way out too (#1357)", async () => {
  const crashed = {
    send: () => Promise.reject(new Error(`one of Chrome's tabs ${NO_ROOM}`)),
  } as unknown as Chrome;
  const said = await capture(crashed, tab, 7, 10).catch((e: Error) => e.message);
  expect(said).toStartWith("the page failed by 0.70 s (frame 7): one of Chrome's tabs stopped");
  expect(said).toEndWith("try again, or make the page smaller or lighter");
});
