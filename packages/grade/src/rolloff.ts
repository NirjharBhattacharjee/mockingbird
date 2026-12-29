/**
 * A camera's curve flattens colour toward white: a cast that shows whole in the
 * mid tones is three quarters there at 0.87, and under half from 0.94. What takes
 * a cast out has to fade the same way, or a white banner the cast hardly touched
 * comes out the other colour. The same goes for light: pulled down, burnt white
 * goes grey, and lifted, what was white already burns.
 */

/** The display level it starts at, and how much of a change in light is left at white: 12 clips no one graded (docs/COLOUR_FILM.md). */
const [KNEE, LEFT] = [0.65, 0.3];

/** Each channel's display level through most cameras' roll-off, `amount` of it, and back out of it. Nothing for none. */
export function rolloffOf(amount: number) {
  if (!amount) return;
  // What's left of a change falls in a straight line from the knee, a - b × v, and these are that line solved.
  const b = (amount * (1 - LEFT)) / (1 - KNEE);
  const a = 1 + b * KNEE;
  return {
    on(x: number): number {
      if (x <= KNEE) return x;
      const u = KNEE * (x / KNEE) ** a;
      return (a * u) / (1 + b * u);
    },
    off: (v: number): number => (v <= KNEE ? v : KNEE * (v / (a - b * v) / KNEE) ** (1 / a)),
  };
}
