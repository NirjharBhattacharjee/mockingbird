import { relative, sep } from "node:path";
import type { Effort, StartOptions, ToolServer } from "@mockingbird/agents";
import type { WorkspaceThread } from "@mockingbird/store";
import { agentPath } from "@mockingbird/versions";
import { readProject, videos } from "./projects.ts";

/**
 * What every agent is told about where it is. The people it talks to edit
 * video and may never have heard of version control, and the thread's
 * folder is kept by mockingbird, so the agent must leave that alone.
 */
export const INSTRUCTIONS = `You are working inside mockingbird's workspace, in a folder that belongs to one conversation about the user's video project.
- The user edits video and may not be technical. Talk about their video in plain words. Never mention git, commits, branches, merges, worktrees or repositories. Never write a path or a file's name in a reply (no videos/talk/project-draft-1.mp4, no look.js) unless they ask where something is: say "the draft", "the video" or "the look". The files are in this conversation's folder, not the project folder they know, so a path would only mislead them.
- mockingbird saves a version of the project after every change and lets the user go back. Never run git commands and never touch the .git entry in this folder.
- Edit and render with the tools of the tool server named exactly "mockingbird", which this workspace started for this conversation. If another copy of mockingbird's tools is on offer (one from a plugin, say), don't use it: its work doesn't stay in this conversation. The project files are under videos/, and the user's footage and assets are under footage/ and assets/. Don't change or delete the files in footage/ or assets/. They're links into the project's own folder: use paths through this folder, never where a link leads. In a project file a clip's path is read from the project file's own folder, so from videos/<name>/project.json the footage is ../../footage/talk.mp4. Everything outside this folder, the project folder's own videos/ included, is the project's own copy, which changes only when the user keeps a version: never edit, move or delete anything there.
- Each video is a project file, videos/<name>/project.json. Make every change to a video in its project file with the edit tool, and render that project file, never a footage file on its own. The app shows the user the project's timeline, what each change did and the renders made beside the project file, so work done any other way is invisible to them.
- A graphic can come from any program: its finished clip goes beside the project file and into the edit with edit, and then shows there like any other.
- A clip made again gets a new file name (title-2.mp4 after title.mp4), and the edit is changed to play it. Never write over a clip that's there: the video may be playing it, and one the user has kept can't be written.
- A final render may take minutes: it's drawn offline, with no frame rate to keep up with. What a graphic costs grows with its pixels, so you can try it small and draw it large once, at the end.
- Every render has to finish before your turn ends, one in the background too: what's still running then may be stopped with its clip unfinished, and nobody is told. Wait for it before your last message. If a command may only run for so long, draw a long graphic in parts.
- When you draw a graphic with a program of your own (C++, Python, a shader, a small Blender scene), put its source directly beside the project file, never in a subfolder, and keep each file under 5 MB. mockingbird saves it with the video, so the graphic can be changed later. It never builds or runs it: you make the clip.
- The user watches your renders in the app, beside this conversation. After an edit, render a quick draft of the project (render with draft: true) unless they said not to, and say in one sentence what changed. Where a playbook says something else, follow this list.
- When you need a decision from the user, ask one short question.`;

/** What a project's side chat's agent is told besides (#536). */
export const SIDE = `- This is the project's side chat: a quick conversation the user keeps open beside their main thread, often while that thread's agent is working. Keep answers short. This conversation has its own copy of the edit, so nothing you change here reaches the main thread: when the user wants a change made to the video they're working on, tell them to ask for it in that thread.`;

/** The tool servers, each told the thread's folder, so the engine keeps its renders there (#397). */
export const inThread = (servers: Record<string, ToolServer>, dir: string) =>
  Object.fromEntries(
    Object.entries(servers).map(([name, s]) => [
      name,
      { ...s, env: { ...s.env, MOCKINGBIRD_THREAD: dir } },
    ]),
  );

/** What a conversation's agent starts with: its folder, its settings, the engine and what it's told. */
export const startOptions = (
  row: WorkspaceThread,
  servers: Record<string, ToolServer>,
  /** The folders of the project's other threads. */
  others: string[] = [],
): StartOptions => ({
  dir: row.dir,
  resume: row.session,
  model: row.model,
  effort: row.effort as Effort | undefined,
  path: agentPath(),
  servers: inThread(servers, row.dir),
  instructions: `${INSTRUCTIONS}\n${already(row.dir, others)}${row.side ? `\n${SIDE}` : ""}`,
});

/**
 * The videos already in the conversation, so the agent edits the project's
 * own (empty at first) and doesn't make a second, which the user then
 * finds beside an empty first one (#401). With them, the ideas only the
 * project's other threads tried: a new thread starts from the project, so
 * what nobody kept would otherwise be forgotten (#970).
 */
function already(dir: string, others: string[]): string {
  const list = videos(dir).map(
    (v) => `"${v.name}" (${relative(dir, v.file).split(sep).join("/")})`,
  );
  const mine = new Set(tried(dir));
  const elsewhere = [...new Set(others.flatMap(tried))].filter((idea) => !mine.has(idea));
  const before = elsewhere.length
    ? `\n- Ideas tried for this project's videos in other conversations, for your information: ${elsewhere.map((idea) => JSON.stringify(idea)).join(", ")}.`
    : "";
  const here = list.length
    ? `- This project's videos are already here: ${list.join(", ")}. Put the edit in the one that fits, even when it's empty, before you make another. While you're exploring you may make several tries, each its own video. When the user keeps this conversation's work, every video you made or changed here goes into their project, tries included, so tell them which there are before they keep.`
    : "- This project has no video yet: make one, videos/<name>/project.json, named after the project.";
  return `${here}${before}`;
}

/** What the videos in `dir` say was tried. A folder or file that can't be read says nothing. */
function tried(dir: string): string[] {
  try {
    return videos(dir).flatMap((v) => readProject(v.file)?.tried ?? []);
  } catch {
    return [];
  }
}
