# The first mate reads the person's global instructions and skills

The captain asked for the global instruction files, `AGENTS.md` and `CLAUDE.md`, to reach the first mate as well as crewmates, on every provider's seat, behind the existing Global instructions and skills switch (INA-5, part first-mate-personal-set).

What changed for the first mate:

- With the switch on, the served instructions after the prompt gain a section: the person's instruction files, framed with a short ranking (its own instructions and tools win on safety, credentials, approvals and what it may do; the files win on style and judgment), and a skill index of one line per skill with its description.
- `app_state` gains the read `personal.skill`, which answers one skill's SKILL.md whole by the name the index gives. The first mate has no file read, so this is the only way it reads a skill; it puts what a crewmate needs from it in the crewmate's brief.
- The section is read when the seat's conversation opens and held, so an edit to a file renews nothing mid-conversation; the next conversation reads it again. With the switch off, or under an administrator's `disablePersonalResources`, the section is empty and the read answers that the skills are not served.

Homes: the section's ranking words (`firstmatePersonal.ts`) and the read's `about` line, which are the one home of the rules they state. The core is unchanged.
With the switch on, the fixed context grows by the person's instruction files (at most 32 KiB) and a skill index of at most 12 KiB; with it off, by the read's one `about` line, about 50 tokens (characters / 4).

Served sentences removed or altered (`node scripts/served-sentences.ts`): none.
