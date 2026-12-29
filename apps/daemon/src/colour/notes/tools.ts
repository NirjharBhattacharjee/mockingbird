import { resolve } from "node:path";
import type { Tool } from "../../mcp/types.ts";
import { keepNote, likedIn, listNotes, removeNote } from "./notes.ts";

/** `color_notes`: what the user says about colour, kept from one video to the next. */
export const colourNotesTools: Tool[] = [
  {
    name: "color_notes",
    description:
      "What the user has said about colour and grades they liked, kept on this computer for every later video. `color_read` and `color_grade` show them when they're about a whole project. With nothing given, lists every note. `said` keeps a fact: something the user said, or said yes to, that stays true in another video, such as \"my phone goes blue indoors\". Not for what's true of this video only, or what an agent measured or worked out. `said` with `project` and `clip` keeps a grade the user liked: its film, finishing and look, never what was done about the camera or the light. `remove` forgets one, and only when the user asks. mockingbird shows the user the exact words and asks before it keeps them, if their app can; if it can't, the note is marked unconfirmed. At most 12 facts.",
    inputSchema: {
      type: "object",
      properties: {
        said: {
          type: "string",
          minLength: 1,
          maxLength: 160,
          description:
            "The user's own words, 1 to 160 characters, kept as one line. They're read in every later video, so they make sense without this one",
        },
        clip: {
          type: "string",
          description:
            "With `said` and `project`: the id of the clip or insert whose grade the user liked, as it's graded now",
        },
        project: {
          type: "string",
          description:
            "The project file `clip` is in, and only with `clip`: a note is for every video, never for one project",
        },
        remove: {
          type: "integer",
          minimum: 1,
          description:
            "The number of a note to forget, on its own, and only when the user asks. They aren't asked again",
        },
      },
    },
    run: async ({ said, clip, project, remove }, call) => {
      if (remove != null) {
        if (said != null || clip != null || project != null)
          throw new Error("`remove` goes on its own: a note's number and nothing else.");
        return removeNote(remove);
      }
      if (project != null && clip == null)
        throw new Error(
          "A note is for every video, so `project` is only to find a liked `clip`. Leave it out.",
        );
      if (clip == null) return said == null ? listNotes() : keepNote(said, undefined, call?.ask);
      if (project == null || said == null)
        throw new Error(
          "A liked `clip` needs its `project`, and what the user said of it in `said`.",
        );
      return keepNote(said, likedIn(resolve(String(project)), String(clip)), call?.ask);
    },
  },
];
