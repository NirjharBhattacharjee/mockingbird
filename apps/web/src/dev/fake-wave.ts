import { WAVE_RATE, type Wave } from "@mockingbird/wire";

/** The fake server's sound: made up from a file's name, the same each time it's asked. */

/** The address of a made-up file's wave: someone talking, or music. */
export const waveOf = (name: string, music = false) =>
  `fake-wave?file=${encodeURIComponent(name)}${music ? "&music" : ""}`;

/** Numbers from 0 to 1 that look random and are the same for the same name. */
function dice(name: string) {
  let n = 7;
  for (const c of name) n = Math.imul(n ^ c.charCodeAt(0), 0x9e3779b1);
  return () => {
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b) + 0x6d2b79f5;
    return ((n ^ (n >>> 13)) >>> 0) / 2 ** 32;
  };
}

/** How loud ten minutes of words are, a few to a breath with a pause after, over a quiet room. */
function talking(roll: () => number): Wave {
  const wave = Uint8Array.from({ length: 600 * WAVE_RATE }, () => 1 + roll() * 3);
  let at = 0.2 * WAVE_RATE;
  while (at < wave.length) {
    for (let words = 3 + roll() * 7; words > 0 && at < wave.length; words--) {
      const long = Math.round((0.12 + roll() * 0.35) * WAVE_RATE);
      const loud = 80 + roll() * 150;
      for (let i = 0; i < long && at + i < wave.length; i++) {
        // Loud at once and dying away, with the voice's own shake.
        const shape = Math.min(1, i / 3) * (1 - i / long) ** 0.6;
        wave[Math.floor(at + i)] = 4 + loud * shape * (0.6 + 0.4 * roll());
      }
      at += long + roll() * 6;
    }
    at += (0.25 + roll() * 0.9) * WAVE_RATE;
  }
  return wave;
}

/** 64 seconds with a beat every half second, the first of each four the loudest. */
function music(roll: () => number): Wave {
  return Uint8Array.from({ length: 64 * WAVE_RATE }, (_, i) => {
    const beat = WAVE_RATE / 2;
    const hit = (Math.floor(i / beat) % 4 ? 90 : 160) * Math.exp((-6 * (i % beat)) / beat);
    return 60 + hit + roll() * 25;
  });
}

/** The wave `waveOf`'s address asks for. With `?fake&nowaves`, no sound can be read. */
export async function fakeWave(address: string): Promise<Wave> {
  if (new URLSearchParams(globalThis.location?.search).has("nowaves"))
    throw new Error("That sound couldn't be read.");
  const file = new URLSearchParams(address.split("?")[1]);
  const loud = (file.has("music") ? music : talking)(dice(file.get("file") ?? ""));
  return loud.map((v) => Math.sqrt(v / 255) * 255);
}
