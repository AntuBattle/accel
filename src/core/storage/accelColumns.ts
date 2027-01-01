import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * Accel's own columns (accel/README.md, "Upstream updates"). A saved record
 * keeps a migration by its number in `MIGRATIONS`, and upstream's later steps
 * take the numbers after its last one, so a step of Accel's takes none: it
 * adds only what is missing, on every full open.
 */
export function addAccelColumns(db: AppDatabase): void {
  // The offer a Send answers press sent (docs/card-authoring.md, "Send
  // answers"): null on every other card. `CardStore` is the only writer; no
  // published view reads it. Dropping the column reverses it.
  addColumn(db, "cards", "answers_sent", "TEXT");
  // An Accel build recorded `answers_sent` under the number upstream gives
  // this column, so such a record never runs upstream's step.
  addColumn(db, "captain_asks", "spoken", "INTEGER");
}
