import { session } from "./grade-draft";

const VIEW = "mockingbird:colour-view";
type Store = Pick<Storage, "getItem" | "setItem">;

/** The Colour page used last, so the tab opens on it again. */
export function storedView(store: Store | undefined = session()): string | undefined {
  try {
    return store?.getItem(VIEW) ?? undefined;
  } catch {
    return undefined;
  }
}
export function storeView(view: string, store: Store | undefined = session()) {
  try {
    store?.setItem(VIEW, view);
  } catch {
    // As above.
  }
}
