import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** The last part of a path, so the page never shows where a file sits on disk. */
export const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Whether `path` is inside the folder `dir`, on either kind of computer. */
export const within = (dir: string, path: string) => {
  const sep = dir.includes("\\") ? "\\" : "/";
  return path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
};

/**
 * Whether a key event is an input method confirming a word, not the user pressing a key.
 * 229: Safari says the Enter that picks a composed word isn't composing.
 */
export const composing = (e: { isComposing: boolean; keyCode: number }) =>
  e.isComposing || e.keyCode === 229;
