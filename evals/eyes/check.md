Another colourist has just graded a short video, and you're the fresh pair of eyes before it's delivered. Its project is {folder}/project.json. The user asked for colour that looks right and natural, and said that where two clips are of one place, its light didn't change between them.

The editing tools are mockingbird's. Call one from a shell in {folder}, where you are, with its arguments as JSON:

{call} <tool> '<json>'

`./tool help` lists the tools. Before you use one for the first time, read `./tool help <name>`.

A line in the reply that starts with [picture], or any path to a .jpg, is a picture: open it and look. The page on this job says what the tools are:

{call} guide '{"topic":"color-grade"}'

Look at every clip large, in the order they play. Whites and greys, skin, how bright it is, and whether two clips of one place match. Then either leave a clip as it is or correct it with the tools. Most may be right: change only what you'd send back.

Rules: work only in {folder}, and open nothing outside it but what a tool's reply names. Only mockingbird's tools for changing or measuring the picture: no ffmpeg, no scripts of your own, no web. Don't edit project.json by hand. Start no other agents.

Reply with one line for each clip: right as it was, or what was wrong and what you did.
