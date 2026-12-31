import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SPEC_MAX_BYTES } from "@shared/features";
import type { PlanChain } from "@shared/planParts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CardStore } from "../storage/cardStore";
import { type AppDatabase, openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { git } from "../workspace/git";
import { type FeatureSources, featureSpec, featuresView } from "./view";

/**
 * The approved Features panel plan (INA-91): the panel lists each task with a
 * spec in the state its tasks and cards give it, and opens its spec from the
 * default branch, else the card holding it, and no other path. Real task and
 * card records and a real repository; the rows are a sign-in feature's.
 */

const PATH = "docs/specs/login.md";
const CHAIN: PlanChain = {
  parts: [
    { id: "spec", title: "Save the spec", goal: "Save the spec card's files.", needs: [] },
    { id: "build-consent", title: "Ask for consent", goal: "Ask before tracking.", needs: [] },
  ],
  stepNeeds: {},
};

let db: AppDatabase;
let tasks: TaskService;
let cards: CardStore;
let repo: string;
let sources: FeatureSources;

const run = (...args: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);

function commit(path: string, text: string): void {
  mkdirSync(join(repo, "docs/specs"), { recursive: true });
  writeFileSync(join(repo, path), text);
  run("add", "-A");
  run("commit", "-qm", "docs: spec");
}

const read = (id = "epic") =>
  featureSpec(
    {
      ...sources,
      repos: { get: () => ({ path: repo }) as never },
      head: (dir) => git(dir, ["rev-parse", "main"]),
    },
    id,
  );

const state = () => featuresView(sources).features.map((feature) => feature.state);

function declareSpecCard(): void {
  cards.upsert({
    id: "spec-login",
    taskId: "interview",
    title: "Spec: sign-in consent",
    author: "crewmate",
    meta: "crewmate",
    priority: 30,
    createdAt: 1,
    status: "ready",
    body: "<article><h1>Sign-in consent</h1></article>",
    actions: [
      { id: "accept", label: "Accept and merge", default: true },
      { id: "later", label: "Keep for later" },
    ],
  });
  seedDelivery(tasks, "interview", {
    requiredActionOffer: { cardId: "spec-login", offerId: "offer", actions: [], chain: CHAIN },
  });
}

beforeEach(() => {
  db = openDatabase(tmpUserData());
  tasks = new TaskService({ db, now: () => 1_000 });
  cards = new CardStore(db);
  repo = scratchDir("features-view-");
  run("init", "-q", "-b", "main");
  commit("README.md", "# meterlab\n");
  seedTask(tasks, {
    id: "epic",
    title: "Sign-in consent",
    status: "queued",
    repoId: null,
    shape: { kind: "unclear", kind_source: "none", spec_path: PATH },
  });
  // The parent is filed without a repository, so the read takes its interview's.
  seedTask(tasks, {
    id: "interview",
    title: "Interview",
    status: "idle",
    parentId: "epic",
    repoId: "repo",
  });
  sources = {
    tasks,
    cards: {
      has: (id) => !!db.prepare("SELECT 1 FROM cards WHERE id = ? AND resolved_at IS NULL").get(id),
      past: (id) => cards.past(id),
    },
  };
});

afterEach(() => {
  db.close();
  rmSync(repo, { recursive: true, force: true });
});

describe("the features list", () => {
  it("follows the spec card and the filed parts with no state of its own", () => {
    expect(state()).toEqual(["interview"]);
    declareSpecCard();
    expect(state()).toEqual(["spec_ready"]);
    cards.resolve("spec-login", "accept");
    expect(state()).toEqual(["spec_ready"]);
    seedDelivery(tasks, "interview", {
      requiredActionOffer: {
        cardId: "spec-login",
        offerId: "offer",
        actions: [],
        chain: { ...CHAIN, filed: { at: 2, parts: { spec: "spec-task" } } as never },
      },
    });
    seedTask(tasks, {
      id: "spec-task",
      title: "Save the spec",
      status: "queued",
      parentId: "epic",
    });
    seedTask(tasks, {
      id: "consent",
      title: "Ask for consent",
      status: "queued",
      parentId: "epic",
    });
    expect(featuresView(sources).features[0]).toMatchObject({
      state: "building",
      done: 0,
      total: 2,
      path: PATH,
    });
    tasks.close("spec-task", { status: "done", reason: "merged", actor: "host" });
    expect(featuresView(sources).features[0]).toMatchObject({ done: 1, total: 2 });
    tasks.close("epic", { status: "done", reason: "merged", actor: "host" });
    expect(state()).toEqual(["built"]);
  });

  it("keeps a spec the captain put off and drops an abandoned feature", () => {
    declareSpecCard();
    cards.resolve("spec-login", "later");
    tasks.close("interview", { status: "done", reason: "answered", actor: "host" });
    expect(state()).toEqual(["kept"]);
    tasks.close("epic", { status: "dropped", reason: "cancelled", actor: "host" });
    expect(state()).toEqual([]);
  });
});

describe("a feature's spec", () => {
  it("is the card holding it until the file is on the default branch", async () => {
    expect(await read()).toEqual({ source: "none", path: PATH });
    declareSpecCard();
    expect(await read()).toEqual({ source: "card", path: PATH, cardId: "spec-login" });
  });

  it("is the committed text of the default branch, never the working folder's or another branch's", async () => {
    declareSpecCard();
    run("checkout", "-qb", "inf/spec");
    commit(PATH, "# A branch's draft\n");
    run("checkout", "-q", "main");
    expect((await read())?.source).toBe("card");
    commit(PATH, "# Sign-in consent\n\nStatus: Accepted\n");
    writeFileSync(join(repo, PATH), "# An uncommitted edit\n");
    expect(await read()).toEqual({
      source: "file",
      path: PATH,
      text: "# Sign-in consent\n\nStatus: Accepted\n",
    });
  });

  it("is never followed through a link, nor drawn past its bound", async () => {
    mkdirSync(join(repo, "docs/specs"), { recursive: true });
    symlinkSync("../../README.md", join(repo, PATH));
    run("add", "-A");
    run("commit", "-qm", "docs: link");
    expect(await read()).toEqual({ source: "none", path: PATH });
    rmSync(join(repo, PATH));
    commit(PATH, "x".repeat(SPEC_MAX_BYTES + 1));
    expect(await read()).toEqual({ source: "large", path: PATH });
  });

  it("is not read for a task that holds no spec path", async () => {
    expect(await read("interview")).toBeUndefined();
  });
});
