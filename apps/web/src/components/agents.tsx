import type { AgentStatus, AgentsReport } from "@mockingbird/wire";
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { limitSentence } from "@/lib/usage";
import { cn } from "@/lib/utils";
import { AgentLogo } from "./agent-logo";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { ModelSection, ProjectSection, UsageSection } from "./usage";

const SECTIONS = ["Your agents", "Usage", "By model", "By project"] as const;
type Section = (typeof SECTIONS)[number];

/** One section at a time, so the view isn't one long page of everything (#668). */
function Switch({ now, set }: { now: Section; set: (s: Section) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Agents sections"
      className="flex shrink-0 gap-1 overflow-x-auto border-b px-4 py-2 sm:px-6"
    >
      {SECTIONS.map((s) => (
        <button
          key={s}
          type="button"
          role="tab"
          id={`agents-tab-${s}`}
          aria-selected={now === s}
          aria-controls="agents-panel"
          tabIndex={now === s ? 0 : -1}
          data-section={s}
          onClick={() => set(s)}
          onKeyDown={(ev) => {
            const i = SECTIONS.indexOf(s);
            const to =
              ev.key === "ArrowRight"
                ? (i + 1) % SECTIONS.length
                : ev.key === "ArrowLeft"
                  ? (i + SECTIONS.length - 1) % SECTIONS.length
                  : ev.key === "Home"
                    ? 0
                    : ev.key === "End"
                      ? SECTIONS.length - 1
                      : undefined;
            if (to === undefined) return;
            ev.preventDefault();
            const next = SECTIONS[to] as Section;
            set(next);
            ev.currentTarget.parentElement
              ?.querySelector<HTMLElement>(`[data-section="${next}"]`)
              ?.focus();
          }}
          className={cn(
            "h-8 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-[background-color,color,box-shadow] duration-(--dur-2) ease-(--ease-out) focus-visible:ring-2 focus-visible:ring-ring",
            now === s ? "bg-muted text-foreground" : "hover:bg-muted/60 hover:text-foreground",
          )}
        >
          {s}
        </button>
      ))}
    </div>
  );
}

/**
 * The agents view (#394), shown over the page so the thread underneath keeps
 * its conversation and its video: which of the user's agents are installed, what
 * each said about the user's plan, and what they used. Every agent is shown
 * the same way.
 */
export function AgentsView({ onClose }: { onClose: () => void }) {
  const w = useWorkspace();
  const [report, setReport] = useState<AgentsReport>();
  const [failed, setFailed] = useState<string>();
  // What the view was opened from, which gets the focus back when it closes.
  const opener = useRef(document.activeElement);
  const asked = useRef(0);
  const [section, setSection] = useState<Section>("Your agents");

  const load = useCallback(async () => {
    // Only the newest answer is shown: an older one can come back after it.
    const mine = ++asked.current;
    try {
      const r = await w.t.agents();
      if (mine !== asked.current) return;
      setReport(r);
      setFailed(undefined);
    } catch (e) {
      if (mine === asked.current) setFailed(e instanceof Error ? e.message : String(e));
    }
  }, [w.t]);

  useEffect(() => {
    load();
    // A turn that ends has used more, and the server says a thread changed when one does.
    const off = w.t.subscribe((m) => {
      if (m.type === "state") load();
    });
    return () => void off();
  }, [w.t, load]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-agents
        className="flex h-dvh max-w-none flex-col gap-0 rounded-none border-0 p-0 max-sm:w-full sm:h-[85vh] sm:max-w-2xl sm:rounded-lg sm:border"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const from = opener.current as HTMLElement | null;
          from?.focus();
          // On a phone the list it was opened from is hidden again by now and can't take the
          // focus, so the button that shows the list does.
          if (document.activeElement !== from)
            document.querySelector<HTMLElement>('button[aria-label="Show projects"]')?.focus();
        }}
      >
        <header className="shrink-0 border-b py-3 pr-12 pl-4 sm:pl-6">
          <DialogTitle className="text-base">Agents</DialogTitle>
          <DialogDescription className="text-xs">
            Which of your agents are installed, and what they used on your videos.
          </DialogDescription>
        </header>
        <Switch now={section} set={setSection} />
        {/* Nothing in here is pressed, so the part that scrolls takes the keyboard itself. */}
        <section
          id="agents-panel"
          role="tabpanel"
          aria-labelledby={`agents-tab-${section}`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and not every section has something inside to tab to.
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-6"
        >
          {failed && (
            <p role="alert" className="mb-4 text-sm">
              {failed}{" "}
              <Button variant="outline" size="sm" onClick={load}>
                Try again
              </Button>
            </p>
          )}
          {!report && !failed && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Looking at your agents
            </p>
          )}
          {report && section === "Your agents" && (
            <ul className="grid gap-2">
              {report.agents.map((a) => (
                <Agent key={a.id} agent={a} />
              ))}
            </ul>
          )}
          {report && section === "Usage" && <UsageSection usage={report.usage} />}
          {report && section === "By model" && <ModelSection usage={report.usage} />}
          {report && section === "By project" && <ProjectSection usage={report.usage} />}
        </section>
      </DialogContent>
    </Dialog>
  );
}

function Agent({ agent: a }: { agent: AgentStatus }) {
  return (
    <li className="rounded-lg border bg-card px-3 py-2.5 text-sm" data-agent={a.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-2 font-medium">
          <AgentLogo id={a.id} /> {a.name}
        </span>
        {a.ready ? (
          <span className="flex items-center gap-1">
            <CircleCheck className="size-4 text-success" aria-hidden /> Installed
          </span>
        ) : (
          <span className="flex items-center gap-1">
            <CircleAlert className="size-4 text-destructive" aria-hidden /> Not installed
          </span>
        )}
        {a.version && (
          <span className="ml-auto text-xs text-muted-foreground">Version {a.version}</span>
        )}
      </div>
      {a.why && <p className="mt-1">{a.why}</p>}
      {a.limit && <p className="mt-1">{limitSentence(a.limit, a.name)}</p>}
      <p className="mt-1 text-xs text-muted-foreground">{a.pointer}</p>
    </li>
  );
}
