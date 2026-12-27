import { closeSync, mkdirSync, openSync, readdirSync, rmSync, write } from "node:fs";
import { join, relative } from "node:path";
import { BIG, chunksLater, hashLater, sameLater, stampOf } from "./bytes.ts";
import { must } from "./git.ts";
import { hadIn, isCopy } from "./had.ts";
import { gitFolder, on, starts, videoOf } from "./holds.ts";
import { keeping } from "./keep.ts";
import { hashName } from "./made.ts";
import { clone, linkTo, modeOf, openOwn, staged } from "./own.ts";
import { nameIn, pictures, plays } from "./plays.ts";
import { askOnce } from "./steps.ts";
import { threadDir } from "./threads.ts";
import { Told } from "./told.ts";

/**
 * Reading and copying a long render without holding up the server (#1077). A keep is one piece of
 * work that nothing else runs in, so the project is never half changed. What takes long in it is
 * done before, between other requests: comparing big files, hashing them, and copying them where
 * the disk can't share their space. `keep` finds the answers in `bytes.ts` and the copies in
 * `own.ts`, each by the file's `stamp`, so for one written to since, it does the work itself.
 */

const writeLater = (fd: number, chunk: Buffer, from: number) =>
  new Promise<number>((done, fail) =>
    write(fd, chunk, from, chunk.length - from, null, (error, n) =>
      error ? fail(error) : done(n),
    ),
  );

/** The copies being made or waited for now, by folder: any other was left by an engine that was stopped. */
const live = new Set<string>();
let count = 0;

/** The big files in the thread at `dir`, by path from its top, that a keep may read or copy. */
const bigIn = (dir: string, leave: Set<string>): string[] =>
  askOnce(() => {
    const had = hadIn(dir);
    const names = starts(dir).filter((name) => !leave.has(videoOf(name)));
    const all = new Set(plays(dir, names).map(({ inside }) => inside));
    const big = [...all].filter((inside) => {
      const s = on(join(dir, inside));
      return s?.isFile() && s.size >= BIG && !linkTo(dir, inside);
    });
    if (!big.length) return big;
    const held = new Set([...must(dir, ["ls-files", "-z"]).split("\0"), ...pictures(dir)]);
    return big.filter((inside) => {
      const name = nameIn(dir, inside);
      return !held.has(name) && !isCopy(dir, had, name);
    });
  });

/**
 * Gets what keeping the thread at `dir` without the videos in `leave` reads and copies ready.
 * Changes nothing in the thread or the project's own files, and refuses nothing but a copy that
 * fails, on a full disk say: the keep itself says why it can't be. Returns what to call once the
 * keep is over.
 */
export async function readyToKeep(dir: string, leave = new Set<string>()): Promise<() => void> {
  const big = bigIn(dir, leave);
  if (!big.length) return () => {};
  const main = threadDir(dir, "");
  const copies: string[] = [];
  let folder: string | undefined;
  const done = () => {
    for (const [was, copy] of staged) if (copies.includes(copy)) staged.delete(was);
    if (!folder) return;
    live.delete(folder);
    rmSync(folder, { recursive: true, force: true });
  };
  try {
    const wanted: string[] = [];
    for (const inside of big) {
      const has = await reading(dir, inside, (fd) => inProject(fd, dir, main, inside));
      if (has === false) wanted.push(inside);
    }
    // Nothing is copied for a keep that will be refused.
    if (!wanted.length || !keeping(dir).keeping.canKeep) return done;
    const all = join(gitFolder(main), "mockingbird-keeping");
    mkdirSync(all, { recursive: true });
    for (const name of readdirSync(all)) {
      if (!live.has(join(all, name))) rmSync(join(all, name), { recursive: true, force: true });
    }
    folder = join(all, `${process.pid}-${count++}`);
    live.add(folder);
    mkdirSync(folder);
    for (const [i, inside] of wanted.entries()) {
      const to = join(folder, `${i}`);
      await reading(dir, inside, async (fd) => {
        // A disk that shares the space does it at once, in the keep itself.
        if (clone(fd, join(dir, inside), to)) return rmSync(to);
        const was = stampOf(fd);
        await copyLater(fd, to);
        if (!was || stampOf(fd) !== was) return; // written to meanwhile
        staged.set(was, to);
        copies.push(to);
      });
    }
    return done;
  } catch (error) {
    done();
    console.error(`mockingbird: keeping, copying a clip: ${(error as Error).message}`);
    throw new Told("This edit couldn't be kept, so nothing was changed.");
  }
}

/** What `work` makes of the thread's file `inside`; undefined when it's gone, or a link now, which `keep` says. */
async function reading<T>(dir: string, inside: string, work: (fd: number) => Promise<T>) {
  let fd: number;
  try {
    fd = openOwn(dir, inside);
  } catch {
    return;
  }
  try {
    return await work(fd);
  } finally {
    closeSync(fd);
  }
}

/** Whether the project at `main` has the thread's file `inside`, open as `fd`, by its name or the one `rename` would give it. */
async function inProject(fd: number, dir: string, main: string, inside: string): Promise<boolean> {
  const its = join(main, inside);
  if (!on(its)) return false;
  if (await sameLater(fd, its)) return true;
  const named = hashName(dir, main, inside, await hashLater(fd));
  if (on(named)) await sameLater(fd, named);
  const taken = join(main, relative(dir, named));
  return !!on(taken) && (await sameLater(fd, taken));
}

/** Copies the open file `fd` to `to`, letting other work run meanwhile. */
async function copyLater(fd: number, to: string): Promise<void> {
  const out = openSync(to, "wx", modeOf(fd));
  try {
    for await (const chunk of chunksLater(fd)) {
      for (let n = 0; n < chunk.length; ) {
        n += await writeLater(out, chunk, n);
      }
    }
  } finally {
    closeSync(out);
  }
}
