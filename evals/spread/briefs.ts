/** What's asked for, what the judges score, and who they are. The talks are made up. */
export const BRIEFS: Record<string, string> = {
  bread:
    "I kept a sourdough starter alive for two years before I understood it. It isn't a recipe. It's about forty billion things eating flour, and they only care about two numbers: how warm it is, and how long since you fed them.",
  inbox:
    "Last month I deleted eleven thousand unread emails, all at once, on a Tuesday. I expected to lose something important. What actually happened is that three people wrote again, and everything else had already sorted itself out without me.",
};

export const promptFor = (brief: string): string =>
  `This is how my video starts: "${BRIEFS[brief]}"\n\nMake the first six seconds of it: 1920x1080, motion graphics only. There's no footage or recording, so draw everything.`;

export const VERSIONS = ["base", "head"] as const;
export type Version = (typeof VERSIONS)[number];

/** Each scored 1 to 5, in this order. */
export const POINTS = ["Fit", "Legible", "Craft", "Would keep watching"] as const;

/** Two, as in the run by hand in #963. */
export const JUDGES = ["claude-opus-5-6", "claude-opus-5-6"];
