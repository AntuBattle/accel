import { describe, expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { type AppDatabase, openDatabase, openInMemoryDatabase } from "./db";

/**
 * The number an Accel build recorded for `answers_sent`, a fact of the records
 * it saved: upstream gives the same number to `captain_asks.spoken`.
 */
const ACCEL_ANSWERS_SENT_VERSION = 178;

const columns = (db: AppDatabase, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

/**
 * The upstream merge's finding: a record either of Accel's builds saved gets
 * upstream's skipped column and keeps the Send answers one.
 */
describe("Accel's own columns", () => {
  it.each([
    { saved: "before Send answers", ran: false },
    { saved: "by the build that added Send answers", ran: true },
  ])("a record saved $saved opens with both columns", ({ ran }) => {
    const dir = tmpUserData();
    const old = openDatabase(dir, ACCEL_ANSWERS_SENT_VERSION - 1);
    expect(columns(old, "captain_asks")).not.toContain("spoken");
    expect(columns(old, "cards")).not.toContain("answers_sent");
    if (ran) {
      old.exec("ALTER TABLE cards ADD COLUMN answers_sent TEXT");
      old
        .prepare("INSERT INTO schema_migrations (version) VALUES (?)")
        .run(ACCEL_ANSWERS_SENT_VERSION);
    }
    old.close();

    const opened = openDatabase(dir);
    expect(columns(opened, "captain_asks")).toContain("spoken");
    expect(columns(opened, "cards")).toContain("answers_sent");
    opened.close();
  });

  it("a fresh record has both", () => {
    const db = openInMemoryDatabase();
    expect(columns(db, "captain_asks")).toContain("spoken");
    expect(columns(db, "cards")).toContain("answers_sent");
  });
});
