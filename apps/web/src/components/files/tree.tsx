import {
  ChevronRight,
  Clapperboard,
  Film,
  ImageIcon,
  type LucideIcon,
  Music,
  Type,
  Video,
} from "lucide-react";
import { type KeyboardEvent, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRefocus } from "@/lib/layout";
import { type Entry, type FileGroup, type GroupKey, length, size, when } from "@/lib/library";
import { cn } from "@/lib/utils";

const GROUP_ICONS: Record<GroupKey, LucideIcon> = {
  footage: Video,
  pictures: ImageIcon,
  music: Music,
  fonts: Type,
  finished: Clapperboard,
};
const iconOf = (f: Entry) =>
  f.sound ? Music : f.group === "footage" ? Film : GROUP_ICONS[f.group];

/** A file's small picture, or an icon for a sound, a font or a picture that won't load. */
export function Thumb({ file, className }: { file: Entry; className?: string }) {
  const [broken, setBroken] = useState<string>();
  const Icon = iconOf(file);
  return file.thumb && !file.sound && broken !== file.thumb ? (
    <img
      src={file.thumb}
      alt=""
      loading="lazy"
      decoding="async"
      className={cn("size-full", className)}
      onError={() => setBroken(file.thumb)}
    />
  ) : (
    <Icon className="size-4" aria-hidden />
  );
}

const ROW = "flex h-9 items-center gap-2 pr-2 text-sm select-none max-lg:h-10 pointer-coarse:h-10";
const ITEM = '[role="treeitem"]';

/**
 * A project's files in their groups, as a tree with one tab stop. The arrows,
 * Home and End move through the rows in sight and show the file they land on;
 * Right opens a group, Left shuts it or goes to it, and Enter opens a file.
 */
export function FileTree(props: {
  groups: FileGroup[];
  /** The key of the file whose preview shows. */
  picked?: string;
  /** A viewer is open over the tree, and has the keyboard until it's closed. */
  covered: boolean;
  isOpen: (group: GroupKey) => boolean;
  toggle: (group: GroupKey) => void;
  pick: (key: string) => void;
  /** Shows a file full size, or plays a sound. */
  open: (file: Entry) => void;
}) {
  const { groups, picked, isOpen, toggle, pick } = props;
  const id = useId();
  const tree = useRef<HTMLDivElement>(null);
  /** The row the keyboard was last on, and how far down the picked file is, or that row with none in sight. */
  const [at, setAt] = useState<string>();
  const place = useRef(0);
  const rows = useCallback(
    () => Array.from(tree.current?.querySelectorAll<HTMLElement>(ITEM) ?? []),
    [],
  );

  const seen = groups.flatMap((g) => [g.key, ...(isOpen(g.key) ? g.files.map((f) => f.key) : [])]);
  const stop = [at, picked].find((k) => k && seen.includes(k)) ?? seen[0];
  const tab = (key: string) => (key === stop ? 0 : -1);

  // Looked at after every draw: the rows move under a picked file that's renamed, or when a group shuts above it.
  useLayoutEffect(() => {
    const n = picked ? seen.indexOf(picked) : -1;
    if (n >= 0) place.current = n;
  });
  // The picked file went, and the keyboard with it: it goes to the row that took its place.
  const next = useCallback(
    () => (picked ? null : (rows()[Math.min(place.current, rows().length - 1)] ?? null)),
    [picked, rows],
  );
  useRefocus(!!picked || props.covered, next);

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const row = e.target as HTMLElement;
    const all = rows();
    const n = all.indexOf(row);
    const key = row.dataset.key;
    const group = groups.find((g) => g.key === key);
    const go = (to?: HTMLElement | null) => {
      if (!to) return;
      to.focus();
      if (to.dataset.file !== undefined && to.dataset.key) pick(to.dataset.key);
    };
    if (e.key === "ArrowDown") go(all[n + 1]);
    else if (e.key === "ArrowUp") go(all[n - 1]);
    else if (e.key === "Home") go(all[0]);
    else if (e.key === "End") go(all.at(-1));
    else if (e.key === "ArrowRight") {
      if (group && !isOpen(group.key)) toggle(group.key);
      else if (group?.files.length) go(all[n + 1]);
    } else if (e.key === "ArrowLeft") {
      if (!group) go(row.parentElement?.closest<HTMLElement>(ITEM));
      else if (isOpen(group.key)) toggle(group.key);
    } else if (e.key === "Enter" || e.key === " ") {
      const file = groups.flatMap((g) => g.files).find((f) => f.key === key);
      if (group) toggle(group.key);
      else if (file) {
        // Drawn at once, so that a sound not picked until now has its player to start.
        flushSync(() => pick(file.key));
        props.open(file);
      }
    } else if (e.key.length !== 1) return;
    // A letter too: the timeline's S would split a clip from here (lib/keys.ts).
    e.preventDefault();
  };

  return (
    <div
      ref={tree}
      role="tree"
      aria-label="Files"
      onKeyDown={keys}
      onFocus={(e) => {
        setAt((e.target as HTMLElement).dataset.key);
        place.current = rows().indexOf(e.target as HTMLElement);
      }}
    >
      {groups.map((g) => {
        const Icon = GROUP_ICONS[g.key];
        const open = isOpen(g.key);
        const name = `${id}-${g.key}`;
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the tree has the keys.
          <div
            key={g.key}
            role="treeitem"
            aria-level={1}
            aria-expanded={open}
            aria-labelledby={name}
            aria-describedby={open && !g.files.length ? `${name}-empty` : undefined}
            tabIndex={tab(g.key)}
            data-key={g.key}
            data-group={g.title}
            className="outline-none [&:focus-visible>.row]:shadow-[0_0_0_2px_var(--ring)]"
            onClick={(e) => {
              // A screen reader presses the item itself, and a hand its row; its files and its empty words aren't it.
              const at = e.target as HTMLElement;
              if (at.closest(ITEM) === e.currentTarget && !at.closest("p")) toggle(g.key);
            }}
          >
            <div className={cn("row pl-1 font-medium", ROW)}>
              <ChevronRight
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)",
                  open && "rotate-90",
                )}
                aria-hidden
              />
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span id={name} className="flex min-w-0 flex-1 justify-between gap-2">
                <span className="truncate">{g.title}</span>{" "}
                <span data-count className="font-normal text-muted-foreground tabular-nums">
                  {g.files.length}
                </span>
              </span>
            </div>
            {open && !g.files.length && (
              <p id={`${name}-empty`} className="py-1.5 pr-2 pl-7 text-sm text-muted-foreground">
                {g.empty}
              </p>
            )}
            {open && g.files.length > 0 && (
              // biome-ignore lint/a11y/useSemanticElements: a tree's group of rows, not a form's fields.
              <div role="group" aria-labelledby={name}>
                {g.files.map((f) => (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the tree has the keys.
                  <div
                    key={f.key}
                    role="treeitem"
                    aria-level={2}
                    aria-selected={f.key === picked}
                    tabIndex={tab(f.key)}
                    data-key={f.key}
                    data-file
                    data-picked={f.key === picked}
                    className={cn("row pl-7", ROW)}
                    onClick={() => pick(f.key)}
                  >
                    <span className="flex h-6 w-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted text-muted-foreground">
                      <Thumb file={f} className="object-cover" />
                    </span>
                    {/* The full name, for a cut one: on the row it would be read out a second time. */}
                    <span className="min-w-0 flex-1 truncate" title={f.name}>
                      {f.name}
                      {f.from && <span className="text-muted-foreground"> · {f.from}</span>}
                    </span>{" "}
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {f.group === "finished"
                        ? `${when(f.at)} · ${size(f.bytes)}`
                        : f.seconds
                          ? length(f.seconds)
                          : size(f.bytes)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
