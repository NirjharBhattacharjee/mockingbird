import {
  type Imported,
  kindOf,
  type Library,
  type LibraryFile,
  type LibraryItem,
  type LibraryKind,
  type ServerMessage,
} from "@mockingbird/wire";
import { fileName } from "@/lib/utils";
import { still } from "./fake-picture";

/**
 * The fake server's library: one project with something of every kind, the
 * rest empty. Pictures are drawn in the page and the clip is the one the
 * video side recorded, so nothing comes from the network or the engine.
 */

/** A sound file with no sound in it, so a player has something to load. */
const SILENCE =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
const DAY = 86_400_000;

export function fakeLibrary(o: {
  emit: (m: ServerMessage) => void;
  clip: Promise<string | undefined>;
  pause: () => Promise<unknown>;
  hold?: () => boolean;
}) {
  const now = Date.now();
  /** A file of `kind`. Footage and pictures get a picture at `hue`, or one that can't be drawn. */
  const item = (
    kind: LibraryKind,
    name: string,
    bytes: number,
    days: number,
    hue?: number,
  ): LibraryItem => {
    const seen = kind === "footage" || kind === "pictures";
    const thumb = hue === undefined ? "data:image/jpeg;base64," : (still({ hue }) ?? "");
    return {
      kind,
      name,
      bytes,
      at: now - days * DAY,
      url: kind === "music" ? SILENCE : kind === "pictures" ? thumb : "",
      ...(seen && { thumb }),
      // ponytail: a made-up length, a second for each megabyte.
      ...((kind === "footage" || kind === "music") && { seconds: Math.max(1, bytes / 1e6) }),
    };
  };
  const video = (name: string, days: number, bytes: number, hue: number) => ({
    name,
    title: "Interview",
    url: "",
    thumb: still({ hue, caption: "So here's the thing" }) ?? "",
    at: now - days * DAY,
    bytes,
  });
  const libraries = new Map<string, Library>([
    [
      "p1",
      {
        items: [
          item("footage", "interview.mov", 4.2e9, 6, 200),
          item("footage", "tram on the hill.mp4", 3.1e8, 5, 50),
          item("footage", "rooftop at dusk, second take with the long name.mp4", 7.6e8, 5, 320),
          // A voiceover brought in as footage has no picture.
          item("footage", "voiceover.wav", 2.4e7, 2),
          item("pictures", "logo.png", 8.4e4, 6, 140),
          item("pictures", "map of the city.jpg", 2.3e6, 3, 90),
          item("music", "soft piano.mp3", 5.8e6, 4),
          item("music", "street ambience.wav", 3.2e7, 4),
          item("fonts", "Inter-Bold.ttf", 4.1e5, 6),
          item("fonts", "PlayfairDisplay-Italic.otf", 2.9e5, 6),
        ],
        finished: [
          {
            ...video("t1/videos/Interview/project-render-2.mp4", 0.1, 9.4e7, 200),
            from: "Short for Instagram",
          },
          video("videos/Interview/project-render-1.mp4", 1, 8.8e7, 170),
        ],
      },
    ],
  ]);
  const of = (project: string) => {
    const l = libraries.get(project) ?? { items: [], finished: [] };
    libraries.set(project, l);
    return l;
  };

  return {
    library: async (project: string): Promise<Library> => {
      const clip = (await o.clip) ?? "";
      const l = of(project);
      // A browser test sets window.manyFake to that many more clips, for a long list.
      const more = Array.from(
        { length: (globalThis as { manyFake?: number }).manyFake ?? 0 },
        (_, n) =>
          item(
            "footage",
            `clip ${String(n + 1).padStart(3, "0")}.mp4`,
            6e6 + n * 1e6,
            1,
            (n % 12) * 30,
          ),
      );
      return structuredClone({
        items: [...l.items, ...more].map((i) => (i.kind === "footage" ? { ...i, url: clip } : i)),
        finished: l.finished.map((f) => ({ ...f, url: clip })),
      });
    },
    /** As the server does: each file on its own, by what its name ends in, and every page told. */
    addFiles: async (project: string, files: string[]): Promise<Imported[]> => {
      // A held import waits here, so its progress can be looked at.
      do await o.pause();
      while (o.hold?.());
      const l = of(project);
      const out = files.map((file): Imported => {
        // As the server does, a name loses its first dot so the file isn't hidden.
        const name = fileName(file).replace(/^\.+/, "");
        const kind = kindOf(name);
        if (!kind) {
          return {
            file,
            error: `mockingbird can't use ${name}. It takes video, sound, pictures and fonts.`,
          };
        }
        if (l.items.some((i) => i.kind === kind && i.name === name)) {
          return { file, kind, name, already: true };
        }
        l.items.push(item(kind, name, 3.4e6, 0, 120));
        return { file, kind, name };
      });
      if (out.some((f) => "name" in f && !f.already)) o.emit({ type: "library", project });
      return out;
    },
    /** As the server does, the interview's footage is used by a video, so it stays as it is. */
    changeFile: async (project: string, what: "remove" | "rename", f: LibraryFile) => {
      const l = of(project);
      const i = l.items.find((x) => x.kind === f.kind && x.name === f.name);
      if (!i) throw new Error("That file isn't in this project's library.");
      if (i.name === "interview.mov") {
        const done = what === "remove" ? "removed" : "renamed";
        throw new Error(`interview.mov can't be ${done} while Interview uses it.`);
      }
      if (what === "remove") l.items.splice(l.items.indexOf(i), 1);
      else {
        const ending = i.name.match(/\.[^.]+$/)?.[0] ?? "";
        const to = f.to?.trim() ?? "";
        i.name = to.toLowerCase().endsWith(ending.toLowerCase()) ? to : to + ending;
      }
      o.emit({ type: "library", project });
    },
  };
}
