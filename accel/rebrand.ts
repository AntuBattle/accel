/**
 * Accel's visible-brand rename over Infinitary's desktop sources. It rewrites
 * the word "Infinitary" to "Accel" only inside string literals, template
 * text and JSX text - what a person reads and the names the system keeps,
 * such as secret store entries and process names - and never in code names,
 * comments, "Infinitary Labs" (the copyright holder), a path's segment
 * (`ios/Infinitary/`, `Programs\\Infinitary\\`), a hyphenated name (a commit trailer such as
 * `Infinitary-Outside-Pull-Request`, or Infinitary's published file names) or
 * lowercase ids, so
 * Accel still speaks Infinitary's protocols. The catalog's words are renamed
 * in its JSON (accel/README.md, "Upstream updates").
 *
 * Idempotent: run it after each upstream merge.
 *
 *   node accel/rebrand.ts           rewrite in place, print the files changed
 *   node accel/rebrand.ts --check   exit 1 naming each file still to rewrite
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// A path separator is `/` or, in source text, an escaped backslash (`\\\\`);
// a lone backslash escapes a quote (`Infinitary\\'s`).
const BRAND = /(?<![/-]|\\\\)\bInfinitary\b(?! Labs|[/-]|\\\\)/g;

/** The desktop app's sources and their tests; the phone apps keep Infinitary's name. */
const PATHSPECS = [
  // Plain pathspecs: a `*` matches across folders. The tests' own subfolders
  // (journeys, browser tests, helpers) follow the app; the top-level tests
  // check Infinitary's release, Mac and phone packaging, which Accel does not ship.
  "src/*.ts",
  "src/*.tsx",
  "tests/*/*.ts",
  "tests/*/*.tsx",
  ":!*.generated.ts",
  ":!src/shared/i18n/**",
  // The iPhone app's process is still named Infinitary, and these helpers find
  // it by that name in the simulator's logs.
  ":!tests/helpers/phone*",
  // It reads the design skill's own title, and the skill keeps Infinitary's name.
  ":!src/core/personal/workspaceSkills.test.ts",
  // Managed policy keeps Infinitary's places (registry key, ProgramData folder)
  // and its published Group Policy templates, so one policy manages both apps.
  ":!src/core/policy/readPolicy*",
  // The panel frame's script is code in a string, its text pinned by the frame's policy.
  ":!src/shared/plugins/frameScript.ts",
  ":!src/core/policy/policySamples.test.ts",
  ":!src/core/policy/policyReadHold.bounded.test.ts",
  // They read the iPhone app's own log, under Infinitary's name.
  ":!tests/helpers/phoneStacks.ts",
  ":!tests/helpers/phoneWebStacks.ts",
  ":!tests/helpers/phoneGuestLaunches.ts",
  ":!tests/helpers/phoneKeyboard.ts",
  ":!tests/helpers/phoneWebContent.ts",
];

const TEXT_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.JsxText,
  // A test's expected words, such as `/quits Infinitary/`, follow the words they match.
  ts.SyntaxKind.RegularExpressionLiteral,
]);

/** The file's text with the brand renamed in its text nodes, or itself when there is none. */
export function rebrandSource(path: string, text: string): string {
  if (!text.includes("Infinitary")) return text;
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const spans: Array<[number, number]> = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      // Only the pattern between its slashes, so its closing slash reads as no path.
      const start = node.getStart(source);
      spans.push([start + 1, start + node.getText(source).lastIndexOf("/")]);
    } else if (TEXT_KINDS.has(node.kind)) spans.push([node.getStart(source), node.getEnd()]);
    // A JSX attribute's string value is a StringLiteral too; nothing else carries text.
    ts.forEachChild(node, visit);
  };
  visit(source);
  let out = "";
  let at = 0;
  for (const [start, end] of spans) {
    out += text.slice(at, start) + text.slice(start, end).replace(BRAND, "Accel");
    at = end;
  }
  return out + text.slice(at);
}

/**
 * A task command's name, `infinitary-<tool>-axi` or the person's own
 * `infinitary-axi`, as a whole word: never inside a header such as
 * `x-infinitary-axi-key`. In source text a command that starts a line follows the
 * two characters of an escaped newline, whose `n` is no part of a word. Accel
 * names them `accel-<tool>-axi`; the app still reads an older name
 * (src/core/axi/names.ts).
 */
const COMMAND = /(?:(?<![\w-])|(?<=\\n))infinitary-((?:[a-z][a-z0-9]*-)*)axi(?![\w-])/g;

/** Where task command names are written: the desktop app, its launchers, scripts and pages. */
const COMMAND_PATHSPECS = [
  "src",
  "tests",
  "resources",
  "scripts",
  "docs",
  "packaging/linux",
  "electron-builder*.yml",
  ":!*.generated.*",
  ":!src/core/prompts/contract-revisions/**",
  ":!scripts/old-names.ts",
  // Upstream's record of its own rename, whose old-name rules quote it.
  ":!docs/infinitary-rename.md",
  // Frozen records: a study's hashed history, and the reading of recorded command lines by scripts/.
  ":!tests/fixtures/merge/**",
  ":!tests/claude-code-compare-readings.test.ts",
];

const LAUNCHERS = "resources/axi-bin/";

/** A launcher's line that prints to the shell; its comments keep Infinitary's name. */
const PRINTED = /^ *printf .*$/gm;

/** The file's text with task commands named as Accel names them. */
export function renameCommands(path: string, text: string): string {
  let out = text
    .replace(COMMAND, "accel-$1axi")
    .replaceAll("infinitary-<tool>-axi", "accel-<tool>-axi");
  if (path.startsWith(LAUNCHERS)) {
    // The person's own command finds Accel's data folder, and an older name still runs.
    out = out
      .replace(/(Application Support|\.config\})\/infinitary"/g, '$1/accel"')
      .replace("accel-axi | infinitary-*-axi |", "accel-axi | accel-*-axi | infinitary-*-axi |")
      // The app reads a launcher's failure by Accel's words (src/core/secrets/useFailure.ts).
      .replace(PRINTED, (line) => line.replace(BRAND, "Accel"));
  }
  return out;
}

function listed(pattern: string, pathspecs: readonly string[]): string[] {
  try {
    return execFileSync("git", ["grep", "-l", "-P", pattern, "--", ...pathspecs], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

function main(check: boolean): number {
  const changed = new Set<string>();
  const rewrite = (files: readonly string[], change: (file: string, text: string) => string) => {
    for (const file of files) {
      const path = resolve(ROOT, file);
      const before = readFileSync(path, "utf8");
      const after = change(file, before);
      if (after === before) continue;
      changed.add(file);
      if (!check) writeFileSync(path, after);
    }
  };
  rewrite(listed("Infinitary", PATHSPECS), rebrandSource);
  // The catalog's words, in every language ("Infinitary" is never translated);
  // the phone's keep Infinitary's name, as the phone apps do.
  rewrite(
    listed("Infinitary", ["src/shared/i18n/messages/*.json", ":!*/phone.json"]),
    (_file, text) => text.replace(BRAND, "Accel"),
  );
  rewrite(
    listed(`${COMMAND.source}|infinitary-<tool>-axi|/infinitary"`, COMMAND_PATHSPECS),
    renameCommands,
  );
  rewrite(listed("^ *printf .*Infinitary", [LAUNCHERS]), renameCommands);
  // Each launcher copy takes its command's new name.
  const copies = execFileSync("git", ["ls-files", "--", `${LAUNCHERS}infinitary-*axi*`], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  for (const file of copies) {
    changed.add(file);
    if (check) continue;
    execFileSync("git", ["mv", file, file.replace(`${LAUNCHERS}infinitary-`, `${LAUNCHERS}accel-`)], {
      cwd: ROOT,
    });
  }
  const formattable = [...changed].filter(
    (file) => /\.(tsx?|mts|mjs|json)$/.test(file) && !file.startsWith(LAUNCHERS),
  );
  // A shorter name can let Biome join a wrapped line, so the files changed are formatted again.
  if (!check && formattable.length > 0)
    execFileSync("pnpm", ["exec", "biome", "format", "--write", ...formattable], {
      cwd: ROOT,
      stdio: "ignore",
    });
  for (const file of changed) console.log(file);
  return check && changed.size > 0 ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main(process.argv.includes("--check"));
}
