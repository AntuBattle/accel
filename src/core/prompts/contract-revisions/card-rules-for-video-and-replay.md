# Card rules for video, recorded pages and replays

The captain asked, on INA-28, for video and its interaction inside the card itself: play it, comment on it, mark moments. The player, the page recorder and the replay part are built; this revision tells the crew when each beats a still.

`CARD_AUTHORING_PARTS` gains one crew-only rule (home: the card authoring text, crewmates only; the first mate's static cards do not carry it). It names five forms: a short demo for behavior over time, a whole video played in the card when the captain asked for a walkthrough or the behavior runs long, a page recorded with `accel-browser-axi record start` and `record stop <name>`, a replay part with a JSON data file for state across many steps, and a still figure otherwise. An outside video stays a link.

The `record` command's help says when to record a page. `crewmateEvidenceNote` (`piResources`) replaces the demo's 30 s and 16 MB ceiling with the in-card player's: a card plays up to 1 GB at any length, and a change story's demo keeps 30 s and 16 MB.

The crewmate's fixed context grows by about 330 tokens. The rule names nothing only this repository has.

## Served sentences altered

Crewmate prompt, 1 altered sentence, marked kept: "Use a demo when showing behavior over time helps: ... (max 30 s, 16 MB, 1920 × 1080 at 30 fps)" now reads "(max 1920 × 1080 at 30 fps; a card plays one up to 1 GB at any length, a change story's demo keeps 30 s and 16 MB)". It keeps every limit it named and adds the in-card player's. The 8 added sentences are the new form-choice rule. The first mate's served text is unchanged.
