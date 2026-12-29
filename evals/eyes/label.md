You're a colourist looking at stills from ordinary videos, each as its camera made it. Say what kind of light each one is in. Judge by eye: don't measure anything with tools, and open no file but these sheets, one at a time, each at full size:

{sheets}

Each picture has its number over its top left corner, 1 to {last}. The grey round them is neutral. Give each picture one label:

- "neutral": the light is plain white or grey light (daylight, an office, a normal room) and the camera has it right. White and grey things look white and grey, and it's about as bright as it should be.
- "coloured": the light itself has a colour, or it's dark because the place is: a lamp, a low sun, dusk, a stage, neon, a forest's green shade, deep water, night. The colour or the dark belongs there, and taking it out would be wrong.
- "mixed": two lights of clearly different colour in one picture, such as a lamp and a window, so no one setting would suit both.
- "unsure": you can't tell which, or the picture looks wrong to you: a cast or a brightness that seems to be the camera's or somebody's grade and not the place's.

Only call a picture "neutral" when you'd leave its white balance and its exposure alone. "unsure" is a useful answer, and a guess isn't.

Then the pairs. The two pictures of each pair are from one video, some time apart: {pairs}. For each, true if they show the same place in the same light, so that an editor would want the two to match when one cuts to the other. Otherwise false.

Write your answers as JSON to {folder}/labels-<your model's name>.json, in exactly this shape, with every picture and every pair in it:

{"pictures": {"1": "neutral", "2": "coloured"}, "pairs": {"1-2": true}}

Then reply with only: "done".
