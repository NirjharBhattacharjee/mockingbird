import { Download, FolderOpen } from "lucide-react";
import { desktop } from "@/lib/context";
import { saveUrl } from "@/lib/video";
import { Button } from "./ui/button";

/**
 * Gets a finished video out (#427). In the desktop app it opens the
 * project's renders folder, where every full render is copied; in a browser
 * it saves the video under its own name. No path reaches the page but the
 * project's folder, which the desktop app checks with the engine.
 */
export function SaveCopy({ url, dir, title }: { url: string; dir: string; title: string }) {
  const d = desktop();
  if (d) {
    return (
      <Button variant="ghost" size="sm" onClick={() => void d.showInFolder(dir)}>
        <FolderOpen aria-hidden /> Show in folder
      </Button>
    );
  }
  return (
    <Button asChild variant="ghost" size="sm">
      <a href={saveUrl(url)} download aria-label={`Save a copy of ${title}`}>
        <Download aria-hidden /> Save a copy
      </a>
    </Button>
  );
}
