# Heavy-run memory limits

A crew's runs filled a computer's memory until its screen corrupted, and the line only reported what they used. The person chose to be warned past a memory limit and to decide any stop, so a crewmate is told the limits before it declares.

The one served home remains `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`. A crewmate is now told that Accel warns the person past either memory limit, that the person may stop a run, and what to do after its own is stopped. This adds about 60 tokens by the app's characters-per-four estimate on a load-enabled crewmate; the first mate's fixed prompt is unchanged.

## Served sentence ledger

- Added: When a run's processes use 3072 MiB more than it declared, or the computer's memory runs short, Accel warns the person, who may stop a run; if yours is stopped, declare more or fix what leaks before running it again.

No served sentence is removed or altered.
