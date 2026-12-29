Grade the colour of a short video. Its project is {folder}/project.json: six clips, in the order they play. The user says: "These came off a few cameras. Make the colour look right and natural, like a good colourist would. Some clips may be fine as they are. Where two clips are of one place, its light didn't change between them."

The editing tools are mockingbird's. Call one from a shell in {folder}, where you are, with its arguments as JSON:

{call} <tool> '<json>'

`./tool help` lists the tools. Before you use one for the first time, read `./tool help <name>`: what it does and every argument it takes.

A call prints the tool's reply. A line that starts with [picture], or any path to a .jpg in it, is a picture: open it and look. Start with the page on this job, which says what the tools are and how to use them:

{call} guide '{"topic":"color-grade"}'

Then grade the project. It's done when it's saved in {folder}/project.json by the tools and you'd deliver it. Don't render it: the grades in the project are what's wanted.

Rules: work only in {folder}, and open nothing outside it but what a tool's reply names. Use mockingbird's tools for everything you do to the picture and everything you measure: no ffmpeg, no scripts of your own, no web. Don't edit project.json by hand. Nobody can answer a question, so where you'd ask the user, decide and say what you assumed. Start no other agents.

Reply with one line for each clip: what you saw and what you did about it.
