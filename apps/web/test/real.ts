import { mkdirSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, type Script, scripted } from "../../../packages/agents/src/index.ts";
import { removeHome, shareInto } from "../../../scripts/test-home-share.ts";
import { buildPage, launch, type Page, removeDir } from "./browser.ts";

export type WorkspaceOptions = {
  /** Scripted agent turns; ignored when `agents` is passed directly. */
  script?: Script;
  agents?: Agent[];
  view?: { width: number; height: number; dark?: boolean };
  prefix?: string;
};

const defaultScript: Script = function* (turn) {
  yield { type: "text", id: "t1", delta: `Done: ${turn.text}` };
};

/**
 * Boots the real workspace server in a throwaway home (sharing models/bin and copying fonts
 * from the real home across platforms) alongside the pinned headless Chrome and opens a ready page.
 */
export async function workspace(o: WorkspaceOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), o.prefix ?? "web-real-"));
  const home = join(root, "home");
  const projects = join(root, "projects");
  const saved = { home: process.env.MOCKINGBIRD_HOME, projects: process.env.MOCKINGBIRD_PROJECTS };
  const real = saved.home ?? join(homedir(), ".mockingbird");

  const restore = () => {
    for (const [k, v] of [
      ["MOCKINGBIRD_HOME", saved.home],
      ["MOCKINGBIRD_PROJECTS", saved.projects],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  const cleanup = async () => {
    restore();
    removeHome(home);
    await removeDir(root);
  };

  let server: { url: string; stop(): Promise<void> } | undefined;
  let chrome: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    mkdirSync(home, { recursive: true });
    mkdirSync(projects, { recursive: true });
    shareInto(real, home);
    process.env.MOCKINGBIRD_HOME = home;
    process.env.MOCKINGBIRD_PROJECTS = projects;

    const { startServer } = await import("../../daemon/src/workspace/server.ts");
    const agents = o.agents ?? [scripted(o.script ?? defaultScript)];
    const srv = await startServer({ home, agents, page: buildPage() });
    server = srv;
    const browser = await launch();
    chrome = browser;
    const open = async (view = o.view ?? { width: 1440, height: 900 }): Promise<Page> => {
      const p = await browser.open("about:blank");
      await p.view(view);
      await p.goto(srv.url);
      await p.until(`document.documentElement.dataset.ready === "true"`);
      return p;
    };
    const page = await open();
    const close = async () => {
      try {
        await browser.close();
      } finally {
        try {
          await srv.stop();
        } finally {
          await cleanup();
        }
      }
    };
    return { root, home, projects, server: srv, chrome: browser, page, open, close };
  } catch (error) {
    await chrome?.close().catch(() => {});
    await server?.stop().catch(() => {});
    await cleanup().catch(() => {});
    throw error;
  }
}
