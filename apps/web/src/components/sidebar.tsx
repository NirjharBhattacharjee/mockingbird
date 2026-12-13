import { Archive, Bot, FolderOpen, PanelLeftClose, Plus, Settings2, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { desktop, useWorkspace } from "@/lib/context";
import { lastUsed } from "@/lib/last";
import { nameHint } from "@/lib/names";
import { AgentsView } from "./agents";
import { Brand } from "./brand";
import { Confirm, failed } from "./confirm";
import { NameDialog } from "./name-dialog";
import { type Ask, ProjectSection, Toggle } from "./project-section";
import { Settings } from "./settings";
import { Settled } from "./settled";
import { Button } from "./ui/button";

/** What opening a folder does to it, said before it's picked in either way (#410). */
const FOLDER =
  "A folder that already holds an edit. Its versions are kept in a hidden folder inside it.";

const FOLD = "(⌘B or Ctrl+B)";

/**
 * The list of projects and threads. `rail` folds it to a 48 px column of
 * buttons at 1024 px and wider; `onRail` folds and unfolds it.
 */
export function Sidebar({
  onClose,
  rail,
  onRail,
}: {
  onClose: () => void;
  rail?: boolean;
  onRail?: () => void;
}) {
  const w = useWorkspace();
  const [ask, setAsk] = useState<Ask>();
  const [agents, setAgents] = useState(false);
  const [archived, setArchived] = useState(false);
  const [settled, setSettled] = useState(false);
  const [settings, setSettings] = useState(false);
  const projects = w.state.projects.filter((p) => !p.archived);
  const put = w.state.projects.filter((p) => p.archived);
  const close = (o: boolean) => !o && setAsk(undefined);

  /** Opens a folder; one that's open already is gone to, and said so (#410). */
  const openFolder = (folder: string) =>
    failed(async () => {
      const { project, already } = await w.t.newProject({ folder });
      const p = w.state.projects.find((x) => x.id === project);
      if (!already || !p) return;
      const last = lastUsed([p]);
      if (last) w.open(last);
      w.say(`${p.name} is already open. It's in the list.`);
    });
  const addFolder = () => setAsk({ kind: desktop() ? "pick" : "folder" });
  const makeProject = (name: string) =>
    failed(async () => {
      const made = await w.t.newProject({ name });
      await w.newThread(made.project);
    });

  return (
    <div className="flex h-full flex-col">
      {rail ? (
        <Rail
          onRail={onRail}
          off={w.link !== "up"}
          onProject={() => setAsk({ kind: "project" })}
          onFolder={addFolder}
          onSettled={() => {
            setSettled(true);
            onRail?.();
          }}
          onAgents={() => setAgents(true)}
          onSettings={() => setSettings(true)}
        />
      ) : (
        <>
          <div className="flex h-14 items-center gap-2 px-4">
            <Brand />
            {onRail && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto max-lg:hidden"
                onClick={onRail}
                aria-label="Fold the list"
                title={`Fold the list ${FOLD}`}
              >
                <PanelLeftClose />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto md:hidden"
              onClick={onClose}
              aria-label="Close the list"
            >
              <X />
            </Button>
          </div>
          <div className="grid gap-1 px-3 pb-3">
            <Button
              className="justify-start"
              disabled={w.link !== "up"}
              onClick={() => setAsk({ kind: "project" })}
            >
              <Plus /> New project
            </Button>
            <Button
              variant="ghost"
              className="justify-start"
              disabled={w.link !== "up"}
              onClick={addFolder}
            >
              <FolderOpen /> Open a folder
            </Button>
          </div>
          <nav aria-label="Projects" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
            {projects.map((p) => (
              <ProjectSection key={p.id} project={p} onAsk={setAsk} onFind={addFolder} />
            ))}
            {put.length > 0 && (
              <section className="mt-3" aria-label="Archived projects">
                <Toggle open={archived} onClick={() => setArchived((a) => !a)}>
                  Archived projects ({put.length})
                </Toggle>
                {archived && (
                  <ul className="ml-2 grid gap-0.5 border-l pl-2">
                    {put.map((p) => (
                      <li key={p.id} className="flex min-w-0 items-center gap-1 pl-2 text-sm">
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {p.name}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Bring back ${p.name}`}
                          onClick={() => w.run(() => w.t.changeProject(p.id, { archived: false }))}
                        >
                          Bring back
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </nav>
          <div className="grid gap-1 border-t p-3">
            <Settled open={settled} onToggle={() => setSettled((s) => !s)} onAsk={setAsk} />
            <div className="flex gap-1">
              <Button
                variant="ghost"
                className="flex-1 justify-start"
                onClick={() => {
                  setAgents(true);
                  // On a phone the list is a drawer, and the view opens over the page, not over it.
                  onClose();
                }}
              >
                <Bot /> Agents
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Settings"
                title="Settings"
                onClick={() => setSettings(true)}
              >
                <Settings2 />
              </Button>
            </div>
          </div>
        </>
      )}
      {agents && <AgentsView onClose={() => setAgents(false)} />}
      {settings && <Settings open onOpenChange={setSettings} />}
      <NameDialog
        open={ask?.kind === "project"}
        onOpenChange={close}
        title="New project"
        description="A project holds one video or several, with their footage and renders."
        label="Name"
        placeholder="Summer trip"
        submit="Create"
        hint={nameHint}
        onSubmit={makeProject}
      />
      <NameDialog
        open={ask?.kind === "folder"}
        onOpenChange={close}
        title="Open a folder"
        description={`${FOLDER} Type where it is on this computer.`}
        label="Folder"
        placeholder="/Users/you/Movies/My edit"
        submit="Open"
        onSubmit={openFolder}
      />
      <NameDialog
        open={ask?.kind === "rename"}
        onOpenChange={close}
        title="Rename thread"
        label="Name"
        initial={ask?.kind === "rename" ? ask.thread.title : ""}
        submit="Rename"
        onSubmit={async (title) =>
          ask?.kind === "rename"
            ? failed(() => w.t.changeThread(ask.thread.id, { title }))
            : undefined
        }
      />
      <NameDialog
        open={ask?.kind === "renameProject"}
        onOpenChange={close}
        title="Rename project"
        description="Only its name in this list changes. Its folder keeps its name."
        label="Name"
        initial={ask?.kind === "renameProject" ? ask.project.name : ""}
        submit="Rename"
        onSubmit={async (name) =>
          ask?.kind === "renameProject"
            ? failed(() => w.t.changeProject(ask.project.id, { name }))
            : undefined
        }
      />
      <Confirm
        open={ask?.kind === "pick"}
        onOpenChange={close}
        title="Open a folder"
        action="Choose a folder"
        onConfirm={async () => {
          let folder: string | undefined;
          const no = await failed(async () => {
            folder = await desktop()?.pickFolder();
          });
          return no ?? (folder ? openFolder(folder) : undefined);
        }}
      >
        {FOLDER}
      </Confirm>
      <Confirm
        open={ask?.kind === "archive"}
        onOpenChange={close}
        title={`Archive ${ask?.kind === "archive" ? ask.project.name : ""}?`}
        action="Archive"
        onConfirm={async () =>
          ask?.kind === "archive"
            ? failed(() => w.t.changeProject(ask.project.id, { archived: true }))
            : undefined
        }
      >
        It leaves this list and its threads close. Its folder and everything in it stay on this
        computer. Bring it back from Archived projects at the end of the list.
      </Confirm>
      <Confirm
        open={ask?.kind === "settle"}
        onOpenChange={close}
        title={`Settle ${ask?.kind === "settle" ? ask.thread.title || "this thread" : ""} without keeping its edit?`}
        action="Settle"
        onConfirm={async () => {
          if (ask?.kind !== "settle") return;
          const { id } = ask.thread;
          const no = await failed(() => w.t.changeThread(id, { archived: true }));
          if (!no) w.close(id);
          return no;
        }}
      >
        This thread's edit isn't the video's current one. Settled, it stays with the thread: bring
        the thread back from Settled threads to keep it.
      </Confirm>
      <Confirm
        open={ask?.kind === "delete"}
        onOpenChange={close}
        title={`Delete ${ask?.kind === "delete" ? ask.thread.title : ""}?`}
        action="Delete"
        danger
        onConfirm={async () => {
          if (ask?.kind !== "delete") return;
          const { id } = ask.thread;
          const no = await failed(() => w.t.deleteThread(id));
          if (!no) w.close(id);
          return no;
        }}
      >
        Its messages, its versions and its renders are deleted for good, and so is its edit if it
        was never kept. The project's own edit and its library stay.
      </Confirm>
    </div>
  );
}

/** The folded list: the bird, which unfolds it, the two ways to start, and at the foot Settled, Agents and Settings. */
function Rail(props: {
  onRail?: () => void;
  off: boolean;
  onProject: () => void;
  onFolder: () => void;
  onSettled: () => void;
  onAgents: () => void;
  onSettings: () => void;
}) {
  const icon = (
    label: string,
    onClick: (() => void) | undefined,
    child: ReactNode,
    off = false,
  ) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      disabled={off}
      onClick={onClick}
    >
      {child}
    </Button>
  );
  return (
    <nav aria-label="List" className="flex h-full flex-col items-center gap-1 bg-dock py-2">
      <Button
        variant="ghost"
        size="icon"
        className="mb-1"
        aria-label="Unfold the list"
        title={`Unfold the list ${FOLD}`}
        onClick={props.onRail}
      >
        <Brand bird />
      </Button>
      {icon("New project", props.onProject, <Plus />, props.off)}
      {icon("Open a folder", props.onFolder, <FolderOpen />, props.off)}
      <div className="mt-auto grid gap-1">
        {icon("Settled threads", props.onSettled, <Archive />)}
        {icon("Agents", props.onAgents, <Bot />)}
        {icon("Settings", props.onSettings, <Settings2 />)}
      </div>
    </nav>
  );
}
