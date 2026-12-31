/**
 * Who takes part in a blind comparison: ways to grade a clip. Each gives the
 * picture at the middle of every clip, 640x360, drawn by its own code.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { toSdrFor } from "../../apps/daemon/src/inspect/hdr.ts";
import { probe, SQUARE } from "../../apps/daemon/src/inspect/probe.ts";
import { samples } from "../../apps/daemon/src/inspect/samples.ts";
import { FILM_MOODS, type Mood } from "../../packages/grade/src/film.ts";

export const [W, H] = [640, 360];
/** RGB24, a picture for each clip; none for one it wouldn't grade. */
export type Pictures = (Uint8Array | undefined)[];
export type Version = (clips: string[], cache: string) => Promise<Pictures>;

const LOOKS = "plugin/skills/color-grade/luts";
const ROOT = join(import.meta.dir, "../..");

export async function run(cmd: string[], stdin?: Uint8Array): Promise<Uint8Array> {
  const proc = Bun.spawn(cmd, { stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, why, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code) throw new Error(`${cmd[0]}: ${why.trim().slice(-500)}`);
  return new Uint8Array(out);
}
export const ffmpeg = (args: string[], stdin?: Uint8Array) =>
  run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", ...args], stdin);

/** The middle of `clip`, cut to 16:9, through `filter`. */
export async function still(clip: string, filter = ""): Promise<Uint8Array> {
  const { transfer, seconds } = await probe(clip);
  const vf = [
    ...[toSdrFor(transfer) ?? "", SQUARE],
    `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=area,crop=${W}:${H}`,
    ...[filter, "scale=in_color_matrix=bt709,format=rgb24"],
  ];
  const at = seconds > 0.1 ? ["-ss", String(seconds / 2)] : [];
  return ffmpeg([
    ...[...at, "-i", clip, "-frames:v", "1", "-vf", vf.filter(Boolean).join(",")],
    ...["-f", "rawvideo", "-"],
  ]);
}

/** The `color_grade` of the checkout at `root`, on a project of all the clips, as an agent would call it. */
const film =
  (mood: Mood, root = ROOT): Version =>
  async (clips, cache) => {
    const from = (file: string) => import(join(root, file));
    const [{ gradeProject }, { bakeInto, graded }, { checkGrade }] = (await Promise.all([
      from("apps/daemon/src/colour/project.ts"),
      from("packages/grade/src/bake.ts"),
      from("packages/grade/src/index.ts"),
    ])) as [
      typeof import("../../apps/daemon/src/colour/project.ts"),
      typeof import("../../packages/grade/src/bake.ts"),
      typeof import("../../packages/grade/src/index.ts"),
    ];
    bakeInto(join(cache, "luts"));
    const dir = mkdtempSync(join(tmpdir(), "mb-blind-"));
    try {
      const file = join(dir, "project.json");
      const lengths = await Promise.all(clips.map(async (c) => (await probe(c)).seconds || 3));
      const project = {
        ...{ version: 1, size: "1280x720" },
        clips: clips.map((path, i) => ({ id: `c${i}`, path, from: 0, to: lengths[i] })),
      };
      await Bun.write(file, JSON.stringify(project));
      await gradeProject(file, { film: mood });
      const { clips: after } = await Bun.file(file).json();
      return await Promise.all(
        clips.map(async (clip, i) => {
          const effects = after[i].effects ?? [];
          const { name, ...raw } = effects.find((e: { name: string }) => e.name === "grade") ?? {};
          if (!name) return;
          const g = checkGrade(raw);
          if (!g.ok) throw new Error(g.error);
          return still(clip, graded(g.grade, join(root, LOOKS), { width: W }));
        }),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

/**
 * The grade another commit makes, by its own code: `filmGrade`, or before
 * there was one the automatic balance and the clean look, which is what its
 * playbook asked for.
 */
const commit =
  (ref: string): Version =>
  async (clips, cache) => {
    const git = (...args: string[]) => run(["git", "-C", ROOT, ...args]);
    const sha = new TextDecoder().decode(await git("rev-parse", `${ref}^{commit}`)).trim();
    const dir = join(cache, "versions", sha);
    if (!existsSync(dir)) {
      const tar = await git("archive", sha, "packages/grade/src", LOOKS);
      mkdirSync(dir, { recursive: true });
      await run(["tar", "-x", "-C", dir], tar);
    }
    const src = (file: string) => join(dir, "packages/grade/src", file);
    const [bake, { GRADE_DEFAULTS }] = await Promise.all([
      import(src("bake.ts")),
      import(src("index.ts")),
    ]);
    bake.bakeInto(join(cache, "luts"));
    const made = existsSync(src("film.ts")) ? (await import(src("film.ts"))).filmGrade : undefined;
    const balance = made ? undefined : (await import(src("balance.ts"))).balance;
    return Promise.all(
      clips.map(async (clip) => {
        const s = await samples(clip);
        const g = made
          ? made(s).grade
          : { ...GRADE_DEFAULTS, ...balance(s).settings, look: "clean" };
        return still(clip, bake.graded(g, join(dir, LOOKS), { width: W }));
      }),
    );
  };

/** Apple's auto-enhance, on the still: a Mac only. */
const apple: Version = async (clips) => {
  const dir = mkdtempSync(join(tmpdir(), "mb-blind-"));
  try {
    const files = clips.map((_, i) => [join(dir, `${i}.png`), join(dir, `${i}-out.png`)] as const);
    const raw = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`];
    for (const [i, [file]] of files.entries())
      await ffmpeg([...raw, "-i", "-", file], await still(clips[i] as string));
    await run([
      ...["osascript", "-l", "JavaScript", join(import.meta.dir, "apple.js")],
      ...files.flat(),
    ]);
    const back = ["-pix_fmt", "rgb24", "-f", "rawvideo", "-"];
    return await Promise.all(files.map(([, out]) => ffmpeg(["-i", out, ...back])));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * `camera`, `apple`, one of the films, a commit (`staging=2803cb20` calls it staging), or another
 * checkout, by a path with a `/` in it: its whole `color_grade`, faces and all, where a commit is
 * only its fit.
 */
export function version(text: string): [string, Version] {
  const [name = "", ref] = text.split("=");
  if (ref?.includes("/")) {
    const root = resolve(ref);
    if (!existsSync(join(root, "node_modules"))) throw new Error(`${root}: run bun install in it.`);
    return [name, film("natural", root)];
  }
  if (ref) return [name, commit(ref)];
  if (name === "camera") return [name, (clips) => Promise.all(clips.map((c) => still(c)))];
  if (name === "apple") return [name, apple];
  if ((FILM_MOODS as string[]).includes(name)) return [name, film(name as Mood)];
  throw new Error(`${text} is none of camera, apple, ${FILM_MOODS.join(", ")} or name=commit.`);
}
