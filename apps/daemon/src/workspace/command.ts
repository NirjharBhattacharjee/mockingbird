import { parseArgs } from "node:util";
import { adoptProject } from "./adopt.ts";
import { importFile, KINDS, type Kind, library } from "./library.ts";
import { createProject, findProject, videos, workspaceDb } from "./projects.ts";

const USAGE = `Usage: mockingbird projects [command]

  (nothing)                    the projects mockingbird knows
  new <name> [--in <folder>]   a new project folder, with its first video
  add <folder>                 a folder that already holds an edit, as it is
  show <project>               a project's videos and what's in its library
  import <project> <file...>   copy footage, sound, pictures or fonts in
      --link                   leave each file where it is, and link to it
      --as <kind>              ${KINDS.join(", ")}: a voiceover is footage

A project is named by its name, its id or its folder.`;

const size = (bytes: number) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : `${(bytes / 1e6).toFixed(1)} MB`;

/** `mockingbird projects`: the workspace's projects from a terminal (#372). */
export async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      in: { type: "string" },
      link: { type: "boolean" },
      as: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  const [command, first, ...rest] = positionals;
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const ws = workspaceDb();
  try {
    switch (command) {
      case undefined: {
        const all = ws.projects();
        if (!all.length)
          console.log('No projects yet. `mockingbird projects new "My video"` makes one.');
        for (const p of all) console.log(`${p.id}  ${p.name}  ${p.dir}`);
        return 0;
      }
      case "new": {
        if (!first) break;
        const p = createProject(ws, first, values.in);
        console.log(`Made ${p.name} in ${p.dir}`);
        return 0;
      }
      case "add": {
        if (!first) break;
        const p = adoptProject(ws, first);
        console.log(`Added ${p.name} (${p.dir}), ${videos(p.dir).length} video(s)`);
        return 0;
      }
      case "show": {
        if (!first) break;
        const p = findProject(ws, first);
        console.log(`${p.name}  ${p.dir}`);
        for (const v of videos(p.dir)) console.log(`  video    ${v.name}  ${v.file}`);
        for (const i of library(p.dir))
          console.log(`  ${i.kind.padEnd(8)} ${i.path}  ${size(i.bytes)}`);
        return 0;
      }
      case "import": {
        if (!first || !rest.length) break;
        if (values.as && !KINDS.includes(values.as as Kind)) break;
        const p = findProject(ws, first);
        for (const file of rest) {
          const done = await importFile(p.dir, file, { as: values.as as Kind, link: values.link });
          console.log(`${done.kind}  ${done.path}`);
        }
        return 0;
      }
    }
    console.error(USAGE);
    return 2;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  } finally {
    ws.close();
  }
}
