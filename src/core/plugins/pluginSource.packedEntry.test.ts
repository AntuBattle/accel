import { describe, expect, it } from "vitest";
import { packedEntry } from "./pluginSource";

// What `npm pack ./probe-pkg --json` printed for a one-file package, by npm version.
const ENTRY = {
  id: "probe-pkg@1.0.0",
  name: "probe-pkg",
  version: "1.0.0",
  integrity:
    "sha512-/8DkNGytCkhCgfPLXow1TGf3h4URRMKUqRL3FTpUXrfc1rjqH3I1czIWt9A6PH+71EaAUK33xFdqWbUX0tx9jw==",
  filename: "probe-pkg-1.0.0.tgz",
  files: [{ path: "package.json", size: 38, mode: 420 }],
};
const NPM_11 = JSON.stringify([ENTRY], null, 2);
const NPM_12 = JSON.stringify({ "probe-pkg": ENTRY }, null, 2);

describe("what npm pack --json says it packed", () => {
  it("reads npm 11's array of entries", () => {
    expect(packedEntry(NPM_11)).toMatchObject({ name: "probe-pkg", version: "1.0.0" });
  });

  // npm 12 prints an object keyed by package name; reading it as an array
  // found the file list's `[` and refused every npm plugin.
  it("reads npm 12's object keyed by package name", () => {
    expect(packedEntry(NPM_12)).toMatchObject({
      name: "probe-pkg",
      version: "1.0.0",
      filename: "probe-pkg-1.0.0.tgz",
    });
  });

  it("reads past a line npm printed before its JSON", () => {
    expect(packedEntry(`npm notice packing\n${NPM_12}`)?.name).toBe("probe-pkg");
  });

  it("refuses output that is not npm's JSON", () => {
    expect(packedEntry("npm error code E404")).toBeUndefined();
    expect(packedEntry("[]")).toBeUndefined();
  });
});
