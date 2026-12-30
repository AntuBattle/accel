import type { AppDatabase } from "./db";

/**
 * The tables of upstream's card links, which this build does not offer. They are still created so the schema and its
 * migration numbers stay upstream's (accel/README.md).
 */
export function addCardLinks(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_links (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      owner TEXT NOT NULL,
      link_key TEXT NOT NULL,
      title TEXT NOT NULL,
      choices_json TEXT NOT NULL,
      shared_digest TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      version INTEGER NOT NULL,
      show_decision INTEGER NOT NULL DEFAULT 0,
      decided TEXT,
      decide_pending INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS card_links_card ON card_links (card_id);
    CREATE TABLE IF NOT EXISTS card_link_fingerprint (
      one INTEGER PRIMARY KEY CHECK (one = 1),
      fingerprint TEXT NOT NULL,
      first_link_at INTEGER
    );
  `);
}

export function addCardLinkInput(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_link_shared (
      link_id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      text TEXT NOT NULL,
      ballots_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS card_link_shared_card ON card_link_shared (card_id);
    CREATE TABLE IF NOT EXISTS card_link_votes (
      link_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      guest INTEGER NOT NULL,
      q TEXT NOT NULL,
      o TEXT NOT NULL,
      PRIMARY KEY (link_id, guest, q)
    );
    CREATE INDEX IF NOT EXISTS card_link_votes_card ON card_link_votes (card_id);
    CREATE TABLE IF NOT EXISTS card_link_notes (
      link_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      id TEXT NOT NULL,
      guest INTEGER NOT NULL,
      parent TEXT,
      at INTEGER NOT NULL,
      text TEXT NOT NULL,
      name TEXT,
      place_json TEXT,
      version INTEGER NOT NULL,
      PRIMARY KEY (link_id, id)
    );
    CREATE INDEX IF NOT EXISTS card_link_notes_card ON card_link_notes (card_id);
  `);
}
