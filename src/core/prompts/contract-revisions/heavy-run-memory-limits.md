# Heavy-run memory limits

A crew's runs filled a computer's memory until its screen corrupted, and the line only reported what they used. The captain chose to stop a run over a memory limit, so a crewmate is told the limits before it declares.

The one served home remains `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`. A crewmate is now told that Accel stops a run over its declaration by 3072 MiB and, when memory runs short, one crew program at a time, and what to do after its own is stopped. This adds about 65 tokens by the app's characters-per-four estimate on a load-enabled crewmate; the first mate's fixed prompt is unchanged.

## Served sentence ledger

- Added: Accel stops a run whose processes use 3072 MiB more than it declared, and, when the computer's memory runs short, one crew program at a time, counting a program that never asked the line as declaring none; if yours is stopped, declare more or fix what leaks before running it again.

No served sentence is removed or altered.
