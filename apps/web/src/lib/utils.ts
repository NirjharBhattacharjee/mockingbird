import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** The last part of a path, so the page never shows where a file sits on disk. */
export const fileName = (path: string) => path.split(/[\\/]/).pop() || path;
