import logo from "@/assets/logo.png";
import { cn } from "@/lib/utils";

/** The bird, and the name beside it as live text, so it takes the theme's colour. `bird` draws the bird alone. */
export function Brand({ bird, className }: { bird?: boolean; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      {/* 64 px tall in the bundle, drawn at 28: sharp on a 2x screen. */}
      <img
        src={logo}
        alt={bird ? "mockingbird" : ""}
        className="h-7 w-auto shrink-0 origin-bottom-left transition-transform duration-(--dur-3) ease-(--ease-out) motion-safe:hover:-translate-y-0.5 motion-safe:hover:-rotate-6"
        draggable={false}
      />
      {!bird && (
        <span className="truncate text-[17px] leading-none font-semibold tracking-[-0.02em]">
          mockingbird
        </span>
      )}
    </span>
  );
}
