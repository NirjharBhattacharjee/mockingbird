/** How many threads' last answers a page keeps, to show again at once when one is opened. */
const KEPT = 20;

/** Keeps `value` as `key`'s newest, dropping the one used longest ago past `KEPT`. */
export function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > KEPT) map.delete(map.keys().next().value as string);
}
