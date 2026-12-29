import type { Project } from "@mockingbird/wire";
import { useEffect, useRef } from "react";
import { overlayOpen, typing } from "@/lib/keys";
import { useWide } from "@/lib/layout";
import { KEYS, KINDS, type Kind, NAMES } from "@/lib/surfaces";
import { RecentChats } from "./recent-chats";
import { ICONS } from "./surface";

/**
 * What a new tab can be, shown in the side panel after + and when its last
 * tab is closed. While it shows, each kind's key opens it, wherever the
 * keyboard is but a field; Escape goes back to the tabs, if there are any.
 * Under the kinds, the project's side chats, to open one again.
 */
export function Picker(props: {
  project: Project;
  open: (k: Kind) => void;
  openChat: (thread: string) => void;
  back?: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // At 1024 px and wider the grading pages are in the dock.
  const wide = useWide();
  const kinds = wide ? KINDS.filter((k) => k !== "colour") : KINDS;
  const now = useRef({ ...props, kinds });
  now.current = { ...props, kinds };

  useEffect(() => {
    // The keyboard comes here, unless the person is typing.
    if (!typing(document.activeElement)) list.current?.querySelector("button")?.focus();
    // Ahead of the page's own keys, so S opens a chat and doesn't split a clip.
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || overlayOpen()) return;
      const kind = now.current.kinds.find((k) => KEYS[k] === e.key.toLowerCase());
      if (kind) now.current.open(kind);
      else if (e.key === "Escape" && now.current.back) now.current.back();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-(--pad)">
      <div ref={list} data-picker className="m-auto grid w-full max-w-xs gap-0.5">
        <h2 className="mb-2 text-center text-(length:--text-title) font-semibold">Open a tab</h2>
        {kinds.map((k) => {
          const Icon = ICONS[k];
          return (
            <button
              key={k}
              type="button"
              aria-keyshortcuts={KEYS[k].toUpperCase()}
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-(length:--text-panel) outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              // A double click's second click opens nothing: it made two side chats (#954).
              onClick={(e) => e.detail < 2 && props.open(k)}
            >
              <Icon className="size-4 text-muted-foreground" aria-hidden />
              {NAMES[k]}
              <kbd className="ml-auto rounded bg-muted px-2 py-0.5 font-sans text-xs text-muted-foreground">
                {KEYS[k].toUpperCase()}
              </kbd>
            </button>
          );
        })}
        <RecentChats project={props.project} open={props.openChat} />
      </div>
    </div>
  );
}
