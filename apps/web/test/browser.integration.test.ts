import { expect, test } from "bun:test";
import { launch } from "./browser.ts";

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a page that can't load fails at once with the network error, not the token (#1068)",
  async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const { port } = server;
    await server.stop(true);
    const chrome = await launch();
    try {
      const error = await chrome.open(`http://127.0.0.1:${port}/?token=secret`).then(
        () => "it loaded",
        (e: Error) => e.message,
      );
      // Any code: a Windows runner out of sockets for a moment says ERR_NO_BUFFER_SPACE.
      expect(error).toStartWith(`http://127.0.0.1:${port}/ didn't load: net::ERR_`);
      expect(error).not.toContain("secret");
    } finally {
      await chrome.close();
    }
  },
);
