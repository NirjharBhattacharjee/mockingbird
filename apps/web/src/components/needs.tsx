import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { Button } from "./ui/button";

const OPENED = "Apple's installer is open on this Mac. This goes away when it's done.";
/** As long as the server refuses a second one. Then the button is back, for whoever closed Apple's window. */
const OPEN_MS = 2 * 60_000;

/**
 * The bar at the top of the page while this computer has no git that projects and versions can be
 * kept with (#1361). The server says what's missing and how to mend it, and takes the bar away.
 */
export function Needs() {
  const { state, link, run, t } = useWorkspace();
  const said = useRef<HTMLParagraphElement>(null);
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!opened) return;
    said.current?.focus(); // the button that had the keyboard is gone
    const back = setTimeout(() => setOpened(false), OPEN_MS);
    return () => clearTimeout(back);
  }, [opened]);

  const needs = state.needs;
  if (!needs || link !== "up") return null;
  const install = async () => {
    setOpening(true);
    if (await run(() => t.installTools().then(() => true))) setOpened(true);
    setOpening(false);
  };
  const waiting = opened && needs.install;
  return (
    <div
      data-needs={needs.reason}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-warning/10 px-4 py-2 text-sm"
    >
      <p
        ref={said}
        role="status"
        tabIndex={-1}
        className="flex min-w-0 flex-1 basis-64 items-start gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <span className="min-w-0 wrap-anywhere">
          {waiting ? OPENED : needs.said.split("`").map((text, i) => (i % 2 ? code(text) : text))}
        </span>
      </p>
      {needs.install && !waiting && (
        <Button
          size="sm"
          className="max-lg:h-10 pointer-coarse:h-10"
          disabled={opening}
          onClick={install}
        >
          Install them
        </Button>
      )}
    </div>
  );
}

/** A command to type, easy to pick up whole. */
const code = (command: string) => (
  <code key={command} className="rounded bg-muted px-1 py-0.5 text-xs select-all">
    {command}
  </code>
);
