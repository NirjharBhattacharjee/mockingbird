import type { Library, LibraryFile, LibraryItem, Project, ServerMessage } from "@mockingbird/wire";
import { createRoot } from "react-dom/client";
import { ProjectLibrary } from "../src/components/library";
import { type Workspace, WorkspaceContext } from "../src/lib/context";
import type { Transport } from "../src/lib/transport";

/**
 * A project's library by itself, over a transport that keeps count of what it
 * is asked, for what the fake server can't be made to show: a file that has
 * gone from the disk, and what a drop reaches.
 */

const item = (name: string): LibraryItem => ({
  kind: "footage",
  name,
  bytes: 1000,
  at: Date.now(),
  url: `/gone/${name}`,
});
let items = [item("talk.mp4")];
const heard = new Set<(m: ServerMessage) => void>();
const asked = { library: 0, upload: 0, changes: 0 };
const t = {
  subscribe: (on: (m: ServerMessage) => void) => {
    heard.add(on);
    return () => heard.delete(on);
  },
  library: async (): Promise<Library> => {
    asked.library++;
    return { items: structuredClone(items), finished: [] };
  },
  upload: async () => {
    asked.upload++;
    return "/tmp/x";
  },
  addFiles: async () => [],
  changeFile: async (_: string, __: string, f: LibraryFile) => {
    asked.changes++;
    // The server looks at the disk: a file that's gone isn't in the library.
    if (!items.some((i) => i.name === f.name)) {
      throw new Error("That file isn't in this project's library.");
    }
  },
} as unknown as Transport;

const project = { id: "p", name: "Film", dir: "/film", threads: [], videos: [], archived: false };
createRoot(document.body.appendChild(document.createElement("div"))).render(
  <WorkspaceContext value={{ t } as Workspace}>
    <ProjectLibrary project={project as Project} onClose={() => {}} />
  </WorkspaceContext>,
);
Object.assign(window, {
  asked,
  /** The file goes from the disk, and nobody tells the page. */
  vanish: () => {
    items = [];
  },
  /** The library holds these now, and the page is told, as when another window changes it. */
  hold: (names: string[]) => {
    items = names.map(item);
    for (const on of heard) on({ type: "library", project: "p" });
  },
});
