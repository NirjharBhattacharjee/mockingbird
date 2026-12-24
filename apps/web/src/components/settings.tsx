import { Check, CircleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { onSave, type SaveState } from "@/lib/prefs";
import {
  FONTS,
  installed,
  type Look,
  lookOf,
  quoted,
  saveLook,
  THEMES,
  type Theme,
} from "@/lib/theme";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

/** The look of the page: a theme and the type it's set in, each applied the moment it's picked. */
export function Settings({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [look, setLook] = useState(lookOf);
  // What the engine said of the last save, and a count so each one replays the note.
  const [saved, setSaved] = useState<{ state: SaveState; n: number }>();
  useEffect(() => {
    if (!open) return setSaved(undefined);
    setLook(lookOf());
    return onSave((state) => setSaved((s) => ({ state, n: (s?.n ?? 0) + 1 })));
  }, [open]);
  const put = (to: Partial<Look>) => {
    // Built on the latest look, not the one the dialog opened with: another window may
    // have changed the font since, and that stays (#558).
    const next = { ...lookOf(), ...to };
    setLook(next);
    saveLook(next);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] max-w-2xl gap-6 overflow-y-auto">
        <div className="grid gap-1">
          <div className="flex items-center gap-2">
            <DialogTitle>Settings</DialogTitle>
            <span
              key={saved?.n}
              aria-live="polite"
              data-saved={saved?.state}
              className="saved flex items-center gap-1 text-xs text-muted-foreground"
            >
              {saved?.state === "saved" && (
                <>
                  <Check className="size-3.5 text-success" aria-hidden /> Saved
                </>
              )}
              {saved?.state === "failed" && (
                <>
                  <CircleAlert className="size-3.5 text-destructive" aria-hidden /> Not saved:
                  mockingbird didn't answer. Trying again.
                </>
              )}
              {saved?.state === "refused" && (
                <>
                  <CircleAlert className="size-3.5 text-destructive" aria-hidden /> Not saved:
                  mockingbird couldn't save these settings.
                </>
              )}
            </span>
          </div>
          <DialogDescription>
            How the workspace looks on this computer. A change shows at once.
          </DialogDescription>
        </div>
        <fieldset className="grid gap-3">
          <legend className="mb-3 text-sm font-semibold">Theme</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {THEMES.map((t) => (
              <Choice
                key={t.id}
                name="theme"
                checked={look.theme === t.id}
                onPick={() => put({ theme: t.id })}
              >
                <Swatch theme={t.id} />
                <span className="flex items-baseline justify-between gap-2 px-1">
                  <span className="text-sm font-medium">{t.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{t.note}</span>
                </span>
              </Choice>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Latte, Frappé, Macchiato and Mocha are Catppuccin's flavours (MIT licence).
          </p>
        </fieldset>
        <FontPicker look={look} put={put} />
      </DialogContent>
    </Dialog>
  );
}

function FontPicker({ look, put }: { look: Look; put: (to: Partial<Look>) => void }) {
  const id = useId();
  const has = look.custom.trim() !== "" && installed(look.custom);
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-3 text-sm font-semibold">Font</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {FONTS.map((f) => (
          <Choice
            key={f.id}
            name="font"
            checked={look.font === f.id}
            onPick={() => put({ font: f.id })}
          >
            <span className="grid place-items-center gap-1 py-2">
              <span
                className="text-2xl leading-none"
                style={{ fontFamily: f.id === "custom" && has ? quoted(look.custom) : f.stack }}
                aria-hidden
              >
                Aa
              </span>
              <span className="text-xs">{f.name}</span>
            </span>
          </Choice>
        ))}
      </div>
      {look.font === "custom" && (
        <div className="grid gap-1.5">
          <label htmlFor={id} className="text-sm">
            A font installed on this computer
          </label>
          <Input
            id={id}
            value={look.custom}
            placeholder="Avenir Next"
            maxLength={100}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => put({ custom: e.target.value })}
          />
          <p role="status" className="text-xs text-muted-foreground">
            {!look.custom.trim()
              ? "Type its name as it shows in your font list. Nothing is downloaded."
              : has
                ? `The workspace is set in ${look.custom.trim()}.`
                : `${look.custom.trim()} isn't installed on this computer, so the workspace stays in System.`}
          </p>
        </div>
      )}
    </fieldset>
  );
}

/** One option of a set, as a card: a real radio button underneath, so the keyboard and a screen reader work. */
function Choice(props: {
  name: string;
  checked: boolean;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <label className="tile relative grid cursor-pointer grid-cols-[minmax(0,1fr)] gap-2 p-1.5">
      <input
        type="radio"
        name={props.name}
        className="sr-only"
        checked={props.checked}
        onChange={props.onPick}
      />
      {props.children}
      {props.checked && (
        <span className="absolute top-2.5 right-2.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground transition-transform duration-(--dur-2) ease-(--ease-out) starting:scale-0">
          <Check className="size-3" strokeWidth={3} aria-hidden />
        </span>
      )}
    </label>
  );
}

/** A small workspace in a theme's own colours: its list, a conversation and the picture's dark surround. */
function Swatch({ theme }: { theme: Theme }) {
  if (theme === "system") {
    return (
      <span className="grid h-20 grid-cols-2 overflow-hidden rounded-md">
        <Mini theme="latte" />
        <Mini theme="mocha" />
      </span>
    );
  }
  return (
    <span className="grid h-20 overflow-hidden rounded-md">
      <Mini theme={theme} />
    </span>
  );
}

function Mini({ theme }: { theme: Exclude<Theme, "system"> }) {
  return (
    <span
      data-theme={theme}
      className="flex h-full min-w-0 overflow-hidden bg-background"
      aria-hidden
    >
      <span className="grid w-1/4 min-w-5 content-start gap-1 bg-sidebar p-1.5">
        <span className="h-1.5 w-3/4 rounded-full bg-primary" />
        <span className="h-1 rounded-full bg-muted-foreground/50" />
        <span className="h-1 w-2/3 rounded-full bg-muted-foreground/50" />
      </span>
      <span className="flex flex-1 flex-col gap-1 p-1.5">
        <span className="h-1 w-4/5 rounded-full bg-foreground/80" />
        <span className="h-1 w-3/5 rounded-full bg-foreground/50" />
        <span className="mt-auto flex gap-0.5">
          {["bg-primary", "bg-chart-1", "bg-success", "bg-warning", "bg-destructive"].map((c) => (
            <span key={c} className={cn("size-1.5 rounded-full", c)} />
          ))}
        </span>
      </span>
      <span className="m-1.5 ml-0 w-2/5 rounded-sm bg-viewer" />
    </span>
  );
}
