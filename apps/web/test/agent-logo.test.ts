import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { claude, codex, gemini, opencode } from "../../../packages/agents/src/index.ts";

const dir = join(import.meta.dir, "../src/assets/agents");

/** The files as their makers published them (NOTICE.md). A new one is fetched from its maker, never drawn. */
const PUBLISHED: Record<string, string> = {
  "claude.svg": "6d53db4be375e899c937c26cf16684a80d6e869b1928d72b37748bef2560e219",
  "codex-dark.svg": "01d158767c4eec0e47bd617e67759c33da0accd1438be1a8d29dfdb99ce87285",
  "codex.svg": "75c1e9fffa5e8c437bec1d67197a73992bca45d166c6ff23215185dea8fae92a",
  "gemini.svg": "f56df33f86dc0c0257da337c63bf7ad68c0a1b27b796ec707e147984351bccb3",
  "opencode-dark.svg": "502ff18efbef0432d8a702481669767c0738d744d18c45d6c3bd3b776d2d6a8e",
  "opencode.svg": "8fb1cffb7171c85d4c12a8219250f31a397e316b53e94ca14c171452eb3efed7",
};

test("each logo is the file its maker published, byte for byte", async () => {
  const found: Record<string, string> = {};
  for (const name of readdirSync(dir).toSorted()) {
    const bytes = await Bun.file(join(dir, name)).bytes();
    found[name] = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  }
  expect(found).toEqual(PUBLISHED);
});

test("no logo runs a script or asks the network for anything", async () => {
  for (const name of Object.keys(PUBLISHED)) {
    const svg = await Bun.file(join(dir, name)).text();
    expect(svg).not.toMatch(/<script|<foreignObject|\son\w+\s*=/i);
    expect(svg.match(/(?:href|src)\s*=\s*"(?!#|data:image\/)[^"]*"/g)).toBeNull();
    expect(svg).not.toMatch(/@import|url\((?!["']?#)/);
  }
});

test("every agent mockingbird can run has its logo", async () => {
  const { LOGOS } = await import("../src/components/agent-logo.tsx");
  const ids = [claude(), codex(), gemini(), opencode()].map((a) => a.id);
  expect(Object.keys(LOGOS).toSorted()).toEqual(ids.toSorted());
});
