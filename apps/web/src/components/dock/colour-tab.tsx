import { Palette } from "lucide-react";

/** The Colour tab. The grading controls come here; until then it says what it's for. */
export function ColourTab() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
      <Palette className="size-5 text-muted-foreground" aria-hidden />
      <h3 className="text-(length:--text-title) font-semibold">Colour</h3>
      <p className="max-w-sm text-(length:--text-panel) text-muted-foreground">
        Grade each clip here: exposure, white balance, wheels and a look, with scopes beside the
        picture.
      </p>
    </div>
  );
}
