// Puts the parts of a line with Arabic, Hebrew or another right-to-left script
// in the order they're read (#1158). It's done in the text, not with the
// canvas's `direction`: that would turn `textAlign` "start" round, and miss the
// styles that letter on a canvas of their own.
import { direction, type Look, RTL, type Style } from "../look.ts";

/**
 * `s` marked to run the way `line`, the whole title it's from, does. Its
 * spaces don't break, so a style that places words one by one has only one to
 * place: from the left they'd come out in reverse. Between two numbers such a
 * space would make them one, and swap them; an empty isolate after it doesn't.
 * A line that's all left to right is as it was, whatever title it's from.
 */
export function inOrder(s: string, line = s) {
  if (!RTL.test(s)) return s;
  const [from, to] = direction(line) === "rtl" ? ["\u2067", "\u2069"] : ["\u2066", "\u2069"];
  const joined = s
    .replace(/(?<=\p{N}) (?=\p{N})/gu, "\u00A0\u2066\u2069")
    .replaceAll(" ", "\u00A0");
  return `${from}${joined}${to}`;
}

/** `style`, reading right in every script. Text that's all left to right reaches it as it was. */
export const ordered = (style: Style): Style => ({
  ...style,
  make(ctx, t, m) {
    const look = style.make(ctx, t, m);
    const { title, titleBox, label, stat } = look;
    /** The title `s` is a line of. */
    const whole = (s: string, o: Parameters<Look["title"]>[1]) => o?.line?.[1].join(" ") || s;
    return {
      ...look,
      title: (s, o) => title(inOrder(s, whole(s, o)), o),
      ...(titleBox && { titleBox: (s, o) => titleBox(inOrder(s, whole(s, o)), o) }),
      label: (s, ...at) => label(inOrder(s), ...at),
      // Not the number: some styles set it a digit at a time, on cards or in thread.
      stat: (s, x, y, o) => stat(s, x, y, o?.sub ? { ...o, sub: inOrder(o.sub) } : o),
    };
  },
});
