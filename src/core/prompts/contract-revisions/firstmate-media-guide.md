# The first mate's cards carry pictures, recordings and scripts, read from a media guide

INA-37, part firstmate-media of INA-28's approved plan, which the captain picked on INA-22: "I want the video and the interaction to be in the card itself... I want to be able to play the video." A recording a crewmate made could play on that crewmate's card; the first mate's own cards were static SVG, and every file path in them was refused because it has no working copy.

What the first mate is now told:

- Its own evidence folder is `firstmate/evidence` in the data folder, named when it reads the new `media` guide. Its shell (INA-20) writes there, and its `emit_card` may name a file in it, or in any task's evidence folder on the home, by absolute path. A relative path stays refused, since it has no working copy.
- The prompt's line "Your own cards carry static SVG figures, and you draw them" drops "static", and the GUIDES line names one more guide: `media` - before a card with a picture, recording, sound clip, data file or script.
- The guide holds the crewmate's script and motion passages word for word (they now name `media` as a reader beside `crewmate`), then says where the first mate's files are, the markup of a picture, a recording (an MP4, which plays in the card), a sound clip, a font, a data file, the 64 MB a card holds, that a web video is a link, and that live reads, sql and files for the captain stay a crewmate's.

What the host does: the same checks as for a crewmate (`verifyCardImages`), with kept copies under the reserved owner `firstmate`, served by the frame hosts that serve every owner and removed by the Settings purge. A recording follows a crewmate's card rules: one over 16 MB is kept where it is on the home and read by range.

Each rule's one home: the prompt line and the GUIDES line are the core's; every other rule is in the media guide, so the fixed context grows by the words naming the guide (about 30 tokens) and the on-demand guide carries the rest.

The replay part and the rule that picks a demo, a whole video or a replay (which names the task browser's recording commands) stay a crewmate's: the first mate has no browser to record and its guide would carry the replay file's shape for no use.
