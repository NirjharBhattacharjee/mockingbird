import { framesOf, type MaskJob, maskFile, subjectMask } from "../effects/subject.ts";
import { hit } from "../install/cache.ts";
import { type Fraction, part } from "./progress.ts";

/** How many of a render's own frames take as long as one of a mask's: about 300 ms against 18 at 1080p (MODELS.md §10). */
const FRAME_COST = 16;

/**
 * The mask of each of `jobs`, for a render of `frames` frames (#743). The
 * masks not cached yet get the first of `progress`, as much of it as they
 * take of the work; the `progress` given back is the rest, for the render.
 */
export async function subjectMasks(
  jobs: MaskJob[],
  frames: number,
  log: (m: string) => void,
  progress?: Fraction,
): Promise<{ files: string[]; progress?: Fraction }> {
  // By file, so two clips of one stretch count its mask once.
  const todo = new Map(
    jobs.map((job) => [maskFile(job), framesOf(job)] as const).filter(([file]) => !hit(file)),
  );
  const total = [...todo.values()].reduce((sum, n) => sum + n, 0);
  const masks = total ? (total * FRAME_COST) / (total * FRAME_COST + frames) : 0;
  const heard = part(progress, 0, masks);
  const files: string[] = [];
  let done = 0;
  for (const job of jobs) {
    const file = maskFile(job);
    const n = todo.get(file) ?? 0;
    todo.delete(file);
    await subjectMask(
      job,
      file,
      log,
      n ? part(heard, done / total, (done + n) / total) : undefined,
    );
    done += n;
    files.push(file);
  }
  return { files, progress: part(progress, masks, 1) };
}
