import type { Project, Stays, Thread } from "@mockingbird/wire";

/** What threads hold and take, and with `?fake&missing` in the address two projects whose folder is gone (#1362). */

const asked = () => new URLSearchParams(globalThis.location?.search ?? "").has("missing");

type Make = (id: string, project: string, title: string, ago: number, more?: object) => Thread;

/** One whose folder was deleted, and one that may be on a drive that's out. */
export function missing(thread: Make): Project[] {
  if (!asked()) return [];
  const one = (id: string, name: string, dir: string, threads: Thread[]): Project => ({
    ...{ id, name, dir, threads },
    videos: [],
    archived: false,
    missing: true,
  });
  return [
    {
      ...one("p3", "Harbour walk", "/Users/me/Movies/Harbour walk", [
        thread("t8", "p3", "One minute cut", 200_000_000),
        thread("t9", "p3", "Longer cut with music", 210_000_000),
        thread("t10", "p3", "Side", 220_000_000, { side: true }),
      ]),
      removable: true,
    },
    one("p4", "Wedding", "/Volumes/Footage/Wedding", [
      thread("t11", "p4", "Speeches", 230_000_000),
    ]),
  ];
}

const HELD: Record<string, Stays> = {
  t3: { files: [{ name: "videos/Interview/project-render-1.mp4", bytes: 184_000_000 }] },
  t8: {
    files: [{ name: "videos/Harbour walk/project-render-2.mp4", bytes: 96_000_000 }],
    unsure: true,
  },
  t9: { files: [], unsure: true },
};

/** As the server says it for a delete; a keep leaves nothing here. */
export const stays = (id: string, what: "keep" | "delete"): Stays =>
  what === "keep" ? { files: [] } : (HELD[id] ?? { files: [], safe: true });

export const size = (id: string) => (id === "t3" ? 1_240_000_000 : 316_000_000);
