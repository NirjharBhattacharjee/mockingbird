/** A packet of an MPEG-TS that starts a picture at `time` seconds. */
const packet = (time: number) => {
  const p = Buffer.alloc(188, 0xff);
  const t = Math.round(time * 90_000);
  p.set([0x47, 0x41, 0, 0x10, 0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5]);
  p.set([0x21, (t >> 29) & 0x0e, (t >> 14) | 1, t >> 7, (t << 1) | 1], 13);
  return p;
};

/** An MPEG-TS whose clock starts again after ten seconds, with `mb` MB of nothing before that. There's no picture in it to draw. */
export function restarted(mb = 0): Buffer {
  const ten = Buffer.concat(Array.from({ length: 250 }, (_, i) => packet(1 + i / 25)));
  const empty = Buffer.alloc(188, 0xff);
  empty.set([0x47, 0x1f, 0xff, 0x10]);
  return Buffer.concat([ten, Buffer.alloc(188 * Math.ceil((mb * 1e6) / 188), empty), ten]);
}
