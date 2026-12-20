import { describe, expect, it } from "vitest";
import { foldForSearch, matchesEveryWord, searchWords } from "./searchText";

/** Task search's one fold (FI3-930): case, and typographic quotes, never matter. */
describe("foldForSearch", () => {
  const finds = (field: string, typed: string) =>
    foldForSearch(field).includes(foldForSearch(typed));

  it("reads every curly apostrophe and quote as the plain one, and ignores case", () => {
    expect(foldForSearch("What’s new in 0.1.28")).toBe("what's new in 0.1.28");
    expect(foldForSearch("‘a’ ‚b‛ ʼc")).toBe("'a' 'b' 'c");
    expect(foldForSearch("“Later” „x‟")).toBe('"later" "x"');
    expect(foldForSearch("Plain 'one' \"two\"")).toBe("plain 'one' \"two\"");
  });

  it("finds a curly title from straight typing, and a straight title from curly text", () => {
    expect(finds("What’s new in 0.1.28", "what's new")).toBe(true);
    expect(finds("Rename the “Later” group", '"later"')).toBe(true);
    expect(finds("Don't rename it", "Don’t")).toBe(true);
    // An apostrophe stays an apostrophe: it never matches a double quote.
    expect(finds("What’s new", 'what"s')).toBe(false);
  });
});

/** Task search's one rule: every typed word, in any order, in some field (task INA-29, word search). */
describe("matchesEveryWord", () => {
  const fields = [
    "MAGI-5",
    "Herder terminal rows",
    null,
    "Pin the key S01-800 to the board",
    "Shipped.",
  ];

  it("finds the same task for the words in either order", () => {
    expect(matchesEveryWord(searchWords("terminal Herder"), fields)).toBe(true);
    expect(matchesEveryWord(searchWords("Herder terminal"), fields)).toBe(true);
  });

  it("takes each word from any field, and fails when one word is missing everywhere", () => {
    expect(matchesEveryWord(searchWords("magi-5 s01-800 shipped"), fields)).toBe(true);
    expect(matchesEveryWord(searchWords("terminal herdr"), fields)).toBe(false);
  });

  it("matches nothing without words", () => {
    expect(matchesEveryWord(searchWords("   "), fields)).toBe(false);
  });

  it("agrees with the plain rule for every order of every word set", () => {
    const pool = ["alpha", "Beta", "gamma-3", "what’s", "delta"];
    const records = [
      ["Alpha beta", "gamma-3 done", null],
      ["WHAT'S new", "delta", "alpha"],
      ["", "beta gamma-3", "nothing here"],
    ];
    for (let mask = 1; mask < 1 << pool.length; mask += 1) {
      const picked = pool.filter((_, index) => mask & (1 << index));
      for (const record of records) {
        const expected = picked.every((word) =>
          record.some((field) => foldForSearch(field ?? "").includes(foldForSearch(word))),
        );
        for (const order of [picked, [...picked].reverse()]) {
          expect(matchesEveryWord(searchWords(order.join("  ")), record)).toBe(expected);
        }
      }
    }
  });
});
