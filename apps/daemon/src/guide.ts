/**
 * The plugin's playbooks, served over MCP (#140): every skill in
 * plugin/skills and the reviewer agent, so an agent without the Claude Code
 * plugin edits from the same know-how. The engine only reads these files;
 * nothing here imports from the plugin.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mockingbirdHome } from "./runtime.ts";

/** The plugin, beside the engine's code in a checkout or a release. */
export const PLUGIN = join(import.meta.dir, "..", "..", "..", "plugin");
/** The color-grade playbook's looks, one `.cube` each. */
export const LOOKS = join(PLUGIN, "skills", "color-grade", "luts");
/** The user's own LUTs, imported or made by a reference match: `<home>/luts/<name>.cube`. */
export const userLuts = (home = mockingbirdHome()) => join(home, "luts");

export type Playbook = { topic: string; description: string; folder: string; body: string };

/** A Markdown file's `name:` and `description:` front matter, and the text after it. */
function parse(text: string): { name?: string; description?: string; body: string } {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) return { body: text };
  const field = (key: string) => match[1]?.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1]?.trim();
  return {
    name: field("name"),
    description: field("description"),
    body: text.slice(match[0].length),
  };
}

/** Every playbook in `plugin`: its skills, then its agents, by name. */
export function playbooks(plugin = PLUGIN): Playbook[] {
  const read = (folder: string, file: string): Playbook[] => {
    const path = join(folder, file);
    if (!existsSync(path)) return [];
    const { name, description = "", body } = parse(readFileSync(path, "utf8"));
    return name ? [{ topic: name, description, folder, body }] : [];
  };
  const list = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);
  const skills = join(plugin, "skills");
  const agents = join(plugin, "agents");
  return [
    ...list(skills).flatMap((name) => read(join(skills, name), "SKILL.md")),
    ...list(agents)
      .filter((f) => f.endsWith(".md"))
      .flatMap((file) => read(agents, file)),
  ];
}

/** A playbook's headings, outside code blocks: each one's level, title and line. */
function headings(lines: string[]): { level: number; title: string; line: number }[] {
  let fence = ""; // the opening fence's character, while inside one
  return lines.flatMap((text, line) => {
    const marker = /^\s*(```|~~~)/.exec(text)?.[1]?.[0] ?? "";
    if (marker && (!fence || marker === fence)) fence = fence ? "" : marker;
    // A closing run of #s is dropped only after a space: "## Using C#" keeps its #.
    const match = fence || marker ? null : /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(text);
    return match ? [{ level: match[1]?.length ?? 1, title: match[2] ?? "", line }] : [];
  });
}

/**
 * One section of a playbook (#356): the first heading whose title contains
 * `section` (case ignored), down to the next heading at its level or above.
 */
function sectionOf(body: string, section: string, topic: string): string {
  const lines = body.split("\n");
  const all = headings(lines);
  const want = section.trim().toLowerCase();
  const at = all.findIndex((h) => h.title.toLowerCase().includes(want));
  const start = all[at];
  if (!want || !start) {
    const list = all.map((h) => `${"#".repeat(h.level)} ${h.title}`).join("; ");
    throw new Error(`No section "${section}" in ${topic}. Headings: ${list || "none"}.`);
  }
  const next = all.slice(at + 1).find((h) => h.level <= start.level);
  return lines.slice(start.line, next?.line).join("\n");
}

/**
 * What `guide(topic)` returns: the playbook, with where its files are. With
 * `section`, only that heading's part of it, for a playbook too long to read whole.
 */
export function guide(topic: string, plugin = PLUGIN, section?: string): string {
  const all = playbooks(plugin);
  const found = all.find((p) => p.topic === topic);
  if (!found) {
    const topics = all.map((p) => p.topic).join(", ") || "none: the plugin folder is missing";
    throw new Error(`No playbook "${topic}". Topics: ${topics}.`);
  }
  const body = found.body.trim();
  return [
    `Playbook: ${found.topic}. Its folder, for the scripts, kit and templates it names: ${found.folder}`,
    "Another playbook it mentions by name comes from `guide` too.",
    "",
    section === undefined ? body : sectionOf(body, section, found.topic).trim(),
  ].join("\n");
}

/** Sent to every client on connect: facts and limits, never an order of work (ARCHITECTURE.md §2). At most 150 words. */
export const INSTRUCTIONS = `mockingbird edits real footage on this computer. Its tools transcribe, cut, reframe, caption, grade and mix a video, render it at -14 LUFS, and draw motion graphics from code. How the video looks and sounds is up to you and the user. If they haven't said what feel they want, ask them.

You can check your own work: \`frames\` saves stills, \`scopes\` and \`audio_stats\` measure picture and sound, and \`render\` makes a quick draft of a project with \`draft: true\`. Look at a draft before you call the video done. A final \`render\` with titles or graphics needs the user's own yes.

\`guide\` has optional pages on kinds of video and single jobs, such as "brief" (working out what a video is) and "reviewer" (checking a finished one). The mockingbird plugin's skills are the same pages.`;
