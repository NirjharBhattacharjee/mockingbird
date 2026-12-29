/**
 * The clips, the faults planted in them, and a project for every arm to grade
 * (evals/README.md). What was planted, and the clips without it, are kept in
 * a folder of their own that no brief names.
 */
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { toSdrFor } from "../../apps/daemon/src/inspect/hdr.ts";
import { is601 } from "../../apps/daemon/src/inspect/matrix.ts";
import { even, probe, quoted, SQUARE } from "../../apps/daemon/src/inspect/probe.ts";
import { ffmpeg } from "../blind/versions.ts";
import { cube, type Fault, NONE } from "./fault.ts";
import { clipFile, readLabels } from "./labels.ts";
import { faulty as hasFault, type Project, plant, projects, type SetName } from "./plan.ts";
import { isBright, startOf } from "./still.ts";

/** The longer side of a clip, at most. */
const SIDE = 1920;

/**
 * `from` with `fault` in it, as `to`. A clip with none goes the same way, so
 * neither its file nor its picture says which it is: 10 bits, so stretching a
 * dark one leaves no steps, no sound, and no tags.
 */
export async function encode(from: string, fault: Fault, to: string): Promise<void> {
  const { transfer, matrix, size, seconds } = await probe(from);
  const [w = 2, h = 2] = size.split("x").map(Number);
  const k = Math.min(1, SIDE / Math.max(w, h));
  const lut = `${to}.cube`;
  await Bun.write(lut, cube(fault));
  const vf = [
    ...[toSdrFor(transfer) ?? "", SQUARE],
    `scale=${even(w * k)}:${even(h * k)}:in_color_matrix=${is601(matrix) && !transfer ? "bt601" : "bt709"}:flags=lanczos+accurate_rnd+full_chroma_int`,
    ...["format=gbrp16le", `lut1d=file=${quoted(lut)}:interp=linear`],
    "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int",
    "format=yuv420p10le",
    "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv",
  ];
  try {
    await ffmpeg([
      ...[
        "-ss",
        String(startOf(seconds)),
        "-i",
        from,
        "-map",
        "0:v:0",
        "-map_metadata",
        "-1",
        "-vf",
        vf.filter(Boolean).join(","),
      ],
      ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-movflags", "+faststart", to],
    ]);
  } finally {
    rmSync(lut, { force: true });
  }
}

/** What was planted where: only the scorer reads it. An arm's folder has a number, so its agent isn't told which it is. */
export type Key = {
  set: SetName;
  seed: number;
  arms: { name: string; engine: string; folder: string }[];
  projects: Project[];
};
/** Beside the test's folder, not in it. */
export const keyFolder = (folder: string) => `${folder}-key`;
export const readKey = (folder: string): Promise<Key> =>
  Bun.file(join(keyFolder(folder), "key.json")).json();
/** A copy that takes no room where the disk can share it. */
export const copy = (from: string, to: string) =>
  copyFileSync(from, to, constants.COPYFILE_FICLONE);

/** `p` as a project file in `folder`, its clips' files beside it. */
export async function writeProject(p: Project, clipsIn: string, folder: string): Promise<string> {
  mkdirSync(folder, { recursive: true });
  const clips = await Promise.all(
    p.clips.map(async ({ id }) => {
      copy(join(clipsIn, `${id}.mp4`), join(folder, `${id}.mp4`));
      const { seconds } = await probe(join(folder, `${id}.mp4`));
      return { id, path: `${id}.mp4`, from: 0, to: Number(seconds.toFixed(3)) };
    }),
  );
  const file = join(folder, "project.json");
  await Bun.write(file, JSON.stringify({ version: 1, size: "1920x1080", clips }, null, 2));
  return file;
}

const CALL = join(import.meta.dir, "call.ts");
const sh = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
/** The one command an agent in `folder` needs, `./tool`: it calls the engine that `link`, which has no name in it, leads to. */
export async function writeTool(folder: string, link: string) {
  const file = join(folder, "tool");
  const line = `exec bun ${sh(CALL)} --engine ${sh(link)} --in ${sh(folder)} "$@"`;
  await Bun.write(file, `#!/bin/sh\n${line}\n`);
  chmodSync(file, 0o755);
}
async function brief(name: "agent" | "check", folder: string, to: string) {
  const text = await Bun.file(join(import.meta.dir, `${name}.md`)).text();
  await Bun.write(to, text.replaceAll("{call}", "./tool").replaceAll("{folder}", folder));
}

export async function make(
  folder: string,
  labels: string[],
  arms: Record<string, string>,
  set: SetName,
  seed: number,
) {
  const some = projects(await readLabels(labels))[set];
  for (const c of some.flatMap((p) => p.clips)) c.bright = await isBright(clipFile(c.from));
  await build(folder, plant(some, set, seed), arms, set, seed);
}

/** The clips, projects and briefs of `all` in `folder`, one lot an arm, and the key beside it. */
export async function build(
  folder: string,
  all: Project[],
  arms: Record<string, string>,
  set: SetName,
  seed: number,
) {
  if (existsSync(folder) || existsSync(keyFolder(folder)))
    throw new Error(`${folder} or its key is there already: name a new folder.`);
  const secret = keyFolder(folder);
  const key: Key = {
    ...{ set, seed, projects: all },
    arms: Object.entries(arms).map(([name, engine], i) => ({
      ...{ name, engine: resolve(engine), folder: join(folder, `${i + 1}`) },
    })),
  };
  const links = join(folder, "engines");
  mkdirSync(links, { recursive: true });
  for (const { engine, folder: arm } of key.arms) symlinkSync(engine, join(links, basename(arm)));
  for (const p of all) {
    const [clean, faulty] = ["clean", "faulty"].map((d) => join(secret, d, p.name)) as [
      string,
      string,
    ];
    for (const d of [clean, faulty]) mkdirSync(d, { recursive: true });
    for (const c of p.clips) {
      const from = clipFile(c.from);
      const [to, good] = [join(faulty, `${c.id}.mp4`), join(clean, `${c.id}.mp4`)];
      await encode(from, NONE, good);
      if (hasFault(c)) await encode(from, c.fault, to);
      else copy(good, to);
    }
    for (const { folder: arm } of key.arms) {
      const at = join(arm, p.name);
      await writeProject(p, faulty, at);
      await writeTool(at, join(links, basename(arm)));
      const briefs = join(folder, "briefs", basename(arm));
      mkdirSync(briefs, { recursive: true });
      await brief("agent", at, join(briefs, `${p.name}.md`));
      await brief("check", at, join(briefs, `${p.name}-check.md`));
    }
    console.error(`${p.name}: ${p.clips.length} clips`);
  }
  await Bun.write(join(secret, "key.json"), JSON.stringify(key, null, 2));
  const which = key.arms.map((a, i) => `${i + 1} is ${a.name}`).join(", ");
  console.log(
    `${all.length} projects an arm in ${folder} (${which}). Give each brief in ${join(folder, "briefs")} to an agent of its own.`,
  );
}
