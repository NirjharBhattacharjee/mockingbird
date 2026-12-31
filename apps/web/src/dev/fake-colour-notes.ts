import type { ColourNote } from "@mockingbird/wire";
import type { Transport } from "@/lib/transport";

const DAY = 86_400_000;

/** The fake's colour notes: a fact the user said yes to, one an agent wrote down, and a liked grade. */
export function fakeColourNotes(now: number): Pick<Transport, "colourNotes" | "changeColourNote"> {
  let notes: ColourNote[] = [
    { id: 1, at: now - 40 * DAY, said: "My phone goes blue indoors", confirmed: true },
    { id: 2, at: now - 9 * DAY, said: "The studio walls are a warm grey", confirmed: false },
    {
      id: 3,
      at: now - 2 * DAY,
      said: "I love how this one looks",
      liked: { grade: "film warm at strength 0.8, grain 0.2", video: "Interview" },
      confirmed: true,
    },
  ];
  const listed = async () => {
    // A browser test sets window.colourNote to have one more, in its own words.
    const g = globalThis as { colourNote?: string };
    if (g.colourNote) notes.push({ id: 4, at: now, said: g.colourNote, confirmed: false });
    delete g.colourNote;
    return { notes: structuredClone(notes) };
  };
  return {
    colourNotes: listed,
    changeColourNote: (what, { id }) => {
      notes =
        what === "forget"
          ? notes.filter((n) => n.id !== id)
          : notes.map((n) => (n.id === id ? { ...n, confirmed: true, at: now } : n));
      return listed();
    },
  };
}
