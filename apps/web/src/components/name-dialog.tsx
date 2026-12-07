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
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState(props.initial ?? "");
  const id = useId();
  useEffect(() => {
    if (props.open) setValue(props.initial ?? "");
  }, [props.open, props.initial]);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!value.trim()) return;
            props.onSubmit(value.trim());
            props.onOpenChange(false);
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
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button type="submit" disabled={!value.trim()}>
              {props.submit}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
