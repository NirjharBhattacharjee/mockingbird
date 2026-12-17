import { useEffect, useState } from "react";

/** The time now, ticking each minute, so every "2 minutes ago" stays true while it shows. */
export function useNow(every = 60_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}
