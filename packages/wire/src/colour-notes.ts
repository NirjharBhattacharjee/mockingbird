/** What's kept about colour from one video to the next, as the workspace lists it (#1395). */
export type ColourNote = {
  id: number;
  /** When it was written down, or last said yes to. */
  at: number;
  /** The user's words. */
  said: string;
  /** A liked grade in the engine's words, and the name of the video it's from. Neither: a fact. */
  liked?: { grade: string; video: string };
  /** Whether the user said yes to it, or it's only an agent's word. */
  confirmed: boolean;
};

export type ColourNotes = { notes: ColourNote[] };
