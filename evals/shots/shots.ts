/** The ten shots, drawn by a seed from the thirty of the test in #982, and what each row asks for. */
export const SHOTS: Record<string, string> = {
  s04: "A hot-air balloon with coloured panels lifts off from a green valley between hills in morning light.",
  s05: "Honey pours from a wooden spoon onto a stack of pancakes and runs down the side.",
  s06: "A glass marble rolls down a curved wooden track and drops into a cup of other marbles.",
  s12: "A mechanical keyboard seen up close as three keys are pressed in a row, their switches showing underneath.",
  s16: "An espresso machine fills a small glass cup, the crema forming on top.",
  s17: "A toy car drives through a loop on an orange plastic track and lands on a rug.",
  s19: "A stack of gold coins is knocked over and the coins spin and settle on a stone surface.",
  s23: "A bee lands on a sunflower and walks across its centre.",
  s27: "A small satellite unfolds its solar panels above a bright blue Earth.",
  s30: "A flock of birds wheels over a wheat field towards a red barn.",
};

/** What the judges score, and what the third row's user writes besides. */
export const POINTS = [
  "light and materials",
  "form and detail",
  "motion: weight, timing, nothing sliding or popping",
  "composition and camera",
  "whether a demanding director would put it in a film",
];
export const numbered = POINTS.map((p, i) => `${i + 1}. ${p}`).join("\n");

/** Who judges: the same three as in the test. */
export const JUDGES = ["claude-opus-5-6", "claude-opus-5-6", "claude-sonnet-5-6"];

export const ROWS = ["before", "after", "after-bar"] as const;
export type Row = (typeof ROWS)[number];

export const promptFor = (row: Row, shot: string): string => {
  const ask = `Make a 3-second 3D shot: ${SHOTS[shot]}`;
  return row === "after-bar" ? `${ask}\n\nIt will be judged on:\n${numbered}` : ask;
};
