import logo from "@/assets/logo.png";
import { cn } from "@/lib/utils";

/** The logo's bird. It's 64 px tall in the bundle: draw it at 32 or less, so it's sharp on a 2x screen. */
export function Bird({ alt = "", className }: { alt?: string; className?: string }) {
  return (
    <img src={logo} alt={alt} className={cn("w-auto shrink-0", className)} draggable={false} />
  );
}

/** The bird, and the name beside it as live text, so it takes the theme's colour. `bird` draws the bird alone. */
export function Brand({ bird, className }: { bird?: boolean; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <Bird
        alt={bird ? "mockingbird" : ""}
        className="h-7 origin-bottom-left transition-transform duration-(--dur-3) ease-(--ease-out) motion-safe:hover:-translate-y-0.5 motion-safe:hover:-rotate-6"
      />
      {!bird && (
        <span className="truncate text-[17px] leading-none font-semibold tracking-[-0.02em]">
          mockingbird
        </span>
      )}
    </span>
  );
}
