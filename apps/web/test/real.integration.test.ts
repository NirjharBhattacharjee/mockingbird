import { expect, test } from "bun:test";
import { GIT_WORDS } from "./browser.ts";
import { workspace } from "./real.ts";

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "workspace() boots the real server and ready page without git jargon",
  async () => {
    const ws = await workspace();
    try {
      const ready = await ws.page.eval<string>("document.documentElement.dataset.ready");
      expect(ready).toBe("true");
      const text = await ws.page.eval<string>("document.body.innerText");
      expect(text).not.toMatch(GIT_WORDS);
    } finally {
      await ws.close();
    }
  },
  60_000,
);
