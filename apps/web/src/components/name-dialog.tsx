import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Input, Label } from "./ui/input";

/** A dialog that asks for one line of text: a project's name, a thread's, a folder's path. */
export function NameDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  label: string;
  placeholder?: string;
  initial?: string;
  submit: string;
  /** A note under the field about what was typed, such as what will be taken out of it. */
  hint?: (value: string) => string | undefined;
  /**
   * Why it didn't work, or nothing if it did. If it didn't, the dialog stays
   * open with what was typed, and the reason shows under the field (#412).
   */
  onSubmit: (value: string) => Promise<string | undefined>;
}) {
  const [value, setValue] = useState(props.initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const id = useId();
  useEffect(() => {
    if (props.open) setValue(props.initial ?? "");
    setError(undefined);
  }, [props.open, props.initial]);
  const note = error ?? props.hint?.(value.trim());
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        // It stays until the answer is in, so a slow one can't close a dialog opened after it.
        if (!busy) props.onOpenChange(open);
      }}
    >
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!value.trim() || busy) return;
            setBusy(true);
            const failed = await props.onSubmit(value.trim());
            setBusy(false);
            if (failed) setError(failed);
            else props.onOpenChange(false);
          }}
        >
          <div className="grid gap-1.5 pr-6">
            <DialogTitle>{props.title}</DialogTitle>
            {props.description && <DialogDescription>{props.description}</DialogDescription>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id}>{props.label}</Label>
            <Input
              id={id}
              value={value}
              placeholder={props.placeholder}
              onChange={(e) => {
                setValue(e.target.value);
                setError(undefined);
              }}
              aria-invalid={!!error}
              aria-describedby={note ? `${id}-note` : undefined}
              autoFocus
            />
            {note && (
              <p
                id={`${id}-note`}
                role={error ? "alert" : undefined}
                className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")}
              >
                {note}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!value.trim() || busy}>
              {props.submit}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
