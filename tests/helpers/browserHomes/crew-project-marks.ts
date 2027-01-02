// Projects with a given number of active crewmates each, for the project marks
// window test (tests/browser/crew-project-marks.test.tsx).
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import { seedHostedOrigins, seedProject } from "../../e2e/projectSeed";
import type { HomeRead } from "../browserFreshHome";

type Input = { projects: { name: string; crew: number }[] };
export const asked: HomeRead[] = [];

function repo(dir: string): string {
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" });
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "init");
  return dir;
}

export default function seed(userDataDir: string, { projects }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const now = Date.now();
    projects.forEach((project, p) => {
      seedProject(db, {
        id: `repo-${p}`,
        path: repo(join(userDataDir, project.name)),
        name: project.name,
        setupKind: "clone",
        origin: `https://github.com/o/${project.name}.git`,
        runsOn: null,
        delivery: "direct-pr",
        addedAt: now + p,
        key: `P${String.fromCharCode(65 + p)}`,
      });
    });
    seedHostedOrigins(db, userDataDir);
    const tasks = new TaskService({ db, strict: true });
    projects.forEach((project, p) => {
      for (let i = 0; i < project.crew; i++) {
        const id = `c-${p}-${i}`;
        const worktreeDir = join(userDataDir, "worktrees", id);
        mkdirSync(worktreeDir, { recursive: true });
        seedTask(tasks, {
          id,
          title: `${project.name} work ${i + 1}`,
          repoId: `repo-${p}`,
          status: "completed",
          worktreeDir,
          model: { provider: "fm-mock", id: "mock-1" },
          createdAt: now + p * 100 + i,
        });
      }
    });
  } finally {
    db.close();
  }
}
