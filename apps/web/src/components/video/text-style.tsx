import type { LibraryItem } from "@mockingbird/wire";
import { useEffect, useId, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { fileOf } from "@/lib/fonts";
import { cn } from "@/lib/utils";
import { Label } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

/** The list's first line when the library has no fonts. No font is named this: names are trimmed. */
const LIBRARY = " library";

/** The page's own font, behind every name while its font loads, or if it can't. */
const FALLBACK = "ui-sans-serif, system-ui, sans-serif";

/**
 * The fonts a text can be set in (#463), each name drawn in its own font: a
 * library font from its file, as the library draws it, and a pinned family
 * by its name. With no font in the library, the list says where they come
 * from and opens the library. Picking one is one change through `onFont`.
 */
export function FontList(props: {
  /** The text's font, if it has one. */
  font?: string;
  /** What the server says a text can be set in: the pinned families, then the library's. */
  fonts: string[];
  project: string;
  disabled: boolean;
  /** The class the inspector's fields share, so the list stands as tall as they do. */
  className?: string;
  onFont: (font: string) => void;
}) {
  const w = useWorkspace();
  const id = useId();
  const files = useFontFiles(props.project);
  const family = (name: string) => {
    const n = fileOf(name, files ?? []);
    // Quotes would end the family's name in the style.
    return `"${n < 0 ? name.replace(/["\\]/g, "") : `text-font-${n}`}", ${FALLBACK}`;
  };
  // A font gone from the list since it was set is still shown as the text's.
  const names =
    props.font && !props.fonts.includes(props.font) ? [...props.fonts, props.font] : props.fonts;

  return (
    <div className="grid min-w-0 gap-1 in-[.dock]:flex in-[.dock]:items-center in-[.dock]:gap-2">
      {files && files.length > 0 && (
        <style>
          {files
            .map((f, n) => `@font-face{font-family:"text-font-${n}";src:url("${f.url}")}`)
            .join("")}
        </style>
      )}
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        Font
      </Label>
      <Select
        value={props.font ?? ""}
        disabled={props.disabled}
        onValueChange={(v) => (v === LIBRARY ? w.library(props.project) : props.onFont(v))}
      >
        <SelectTrigger
          id={id}
          data-hand="Font"
          className={cn(
            "h-9 w-48 border border-input bg-background px-3 text-sm text-foreground shadow-xs in-[.dock]:h-7 in-[.dock]:w-40 in-[.dock]:shadow-none",
            props.className,
          )}
        >
          <SelectValue placeholder="As the captions" />
        </SelectTrigger>
        <SelectContent>
          {files?.length === 0 && (
            <SelectItem
              value={LIBRARY}
              hint="Fonts added to the library show up here."
              className="mb-1 border-b pb-2"
            >
              Open the library
            </SelectItem>
          )}
          {names.map((name) => (
            <SelectItem key={name} value={name} data-font={name}>
              <span style={{ fontFamily: family(name) }}>{name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * The project library's font files, fetched again when the library changes.
 * Undefined until the library answers, or if it can't, so nothing is said
 * about it then.
 */
function useFontFiles(project: string): LibraryItem[] | undefined {
  const w = useWorkspace();
  const [files, setFiles] = useState<LibraryItem[]>();
  useEffect(() => {
    let alive = true;
    let asked = 0;
    // Another project's files aren't this one's, even until it answers.
    setFiles(undefined);
    const load = async () => {
      // Only the newest answer is used: an older one can come back after it.
      const mine = ++asked;
      try {
        const l = await w.t.library(project);
        if (alive && mine === asked) setFiles(l.items.filter((i) => i.kind === "fonts"));
      } catch {
        if (alive && mine === asked) setFiles(undefined);
      }
    };
    load();
    const off = w.t.subscribe((m) => {
      if (m.type === "library" && m.project === project) load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [w.t, project]);
  return files;
}
