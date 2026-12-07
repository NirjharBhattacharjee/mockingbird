import { useEffect, useId, useState } from "react";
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
  /** Whether it worked. The dialog stays open, with what was typed, if it didn't. */
  onSubmit: (value: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(props.initial ?? "");
  const [busy, setBusy] = useState(false);
  const id = useId();
  useEffect(() => {
    if (props.open) setValue(props.initial ?? "");
  }, [props.open, props.initial]);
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
            const ok = await props.onSubmit(value.trim());
            setBusy(false);
            if (ok) props.onOpenChange(false);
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
              onChange={(e) => setValue(e.target.value)}
              autoFocus
            />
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
