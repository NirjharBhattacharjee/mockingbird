You're a senior colourist, judging grades blind. Each sheet shows one shot of a video three or more times, a row each, A to {last}: once as the camera made it, and once from each of a few grades. You aren't told which is which, and the order is shuffled on every sheet. The large picture in a row is the shot itself. The small ones beside it are the shots before and after it in the cut, from the same version: at the start and the end of the video there's only one.

Read these sheets, one at a time, at full size: {sheets}. Don't open any other file, and don't measure anything with tools: judge by eye.

Rank the rows from the one you'd deliver to the one you'd send back. What counts, in this order: the light looks like the light of that place (whites and greys clean unless the light itself has a colour, night still night, a lamp still a lamp); people look alive; it's as bright as it should be, with shadows you can see into and highlights that aren't burnt; and the shot sits with its neighbours, above all when one of them is the same place. Judge what a viewer would see, not how much was done: a good picture left alone is a good answer.

Give each row a verdict too: 2 = deliver it as it is, 1 = fine with a small change, 0 = send it back.

Write your answers as JSON to {answers}, in exactly this shape: {"001":{"rank":"CAB","verdict":{"A":1,"B":0,"C":2}}, ...} "rank" is best first and holds every letter.

Then reply with only: "done".
