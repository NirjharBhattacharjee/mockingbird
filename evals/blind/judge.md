You're a senior film and documentary colourist, judging grades blind. Each image is a sheet of {n} versions, A to {last}, of the SAME camera picture (each version's letter is under it). One is the untouched camera picture; the others are different grades. You aren't told which is which, and the order is shuffled on every sheet.

Read these images, one at a time: {sheets}. Don't open any other file, and don't measure anything with tools: judge by eye.

For each sheet, rank the {n} from the one you'd deliver to the video's owner to the one you'd send back. What counts: people look alive and natural (skin neither pink, orange, green nor grey, faces readable), whites and greys clean unless the light itself is coloured, real contrast with shadows you can still see into, highlights that aren't burnt, rich but believable colour, and a picture you want to keep looking at. A dull or cast picture left as it was ranks below a good grade; an overdone one (crushed, burnt, tinted, too vivid, too dark) ranks below an untouched one. Look closely at faces, skies, whites and blacks before you decide.

Also give each version a verdict: 2 = deliver it as it is, 1 = fine with a small change, 0 = send it back. And note any visible defect in a few words.

Write your answers as JSON to {answers}, in exactly this shape: {"001":{"rank":"CABFED","verdict":{"A":2,"B":1,"C":2,"D":0,"E":0,"F":1},"defects":{"D":"faces too dark","E":"yellow cast on the wall"}}, ...} "rank" is best first and holds every letter.

Then reply with only: "done".
