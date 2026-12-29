import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { getPriority } from "node:os";
import { join, resolve } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { LoadLine } from "./loadLine";

vi.setConfig({ testTimeout: 35_000 });

// The captain's choice on the plan for heavy runs, "They run slower, behind your own programs",
// and their ask for "a warning and not an automatic kill": on Linux a heavy run takes a systemd
// scope of its own that weighs a fifth of another program and limits no memory, or nice 10
// where no user systemd answers.
// Fixture: the real native wrapper, supervisor, task channel and line, with the recorded
// ordinary-use Mac reading (loadLine.integration.test.ts) for capacity; this computer's real
// systemd, or a stand-in answering what systemd-run prints where there is no user bus.
// Failure: a run left in the caller's scope or at the caller's priority, one a memory limit or
// a kernel kill elsewhere in it would end, arguments systemd rewrote, or a lost process group
// or exit status.

const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};
const stillClock = () => 0;
const bin = resolve(__dirname, "../../../resources/axi-bin");
const linux = process.platform === "linux";
const userSystemd =
  linux &&
  spawnSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "--", "true"], {
    env: hostEnv(),
  }).status === 0;
let entry: string;
const stops: (() => unknown)[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** Words a shell or systemd would rewrite if either read them again. */
const WORDS = ["$HOME", `\${HOME}`, "$$", "%h", "two words", "-p", ""];

/** Says where and how it runs, then ends with its own status. */
const PAYLOAD = `printf 'word:%s\\n' "$@"
cgroup=$(sed -n 's/^0:://p' /proc/self/cgroup)
echo "cgroup:$cgroup"
echo "weight:$(cat "/sys/fs/cgroup$cgroup/cpu.weight" 2>/dev/null)"
echo "memory:$(cat "/sys/fs/cgroup$cgroup/memory.max" 2>/dev/null)"
echo "oom:$(systemctl --user show "\${cgroup##*/}" -p OOMPolicy --value 2>/dev/null)"
echo "nice:$(ps -o ni= -p $$ | tr -d ' ')"
echo "parent:$PPID"
echo "group:$(ps -o pgid= -p $$ | tr -d ' ')"
exit 7
`;

async function run(path?: string) {
  const dir = scratchDir("infinitary-load-place-");
  writeFileSync(join(dir, "payload.sh"), PAYLOAD);
  const line = new LoadLine({
    stateFile: join(dir, "load.json"),
    now: stillClock,
    wallClock: stillClock,
  });
  stops.push(() => line.dispose());
  line.observe(reading, null);
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: bin,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
  });
  stops.push(() => channel.close());
  const shell: TaskShell = channel.grant("heavy", { load: line.forTask("heavy") });
  const env = hostEnv(shell.env);
  const child = spawn(
    join(bin, "accel-load-axi"),
    ["run", "--processors", "2", "--memory-mib", "1024", "--", "/bin/sh", "payload.sh", ...WORDS],
    {
      cwd: dir,
      env: path ? { ...env, PATH: `${path}:${env.PATH}` } : env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk.toString();
  });
  const [code] = await once(child, "close");
  const lines = output.split("\n");
  const said = (key: string) =>
    lines.filter((each) => each.startsWith(`${key}:`)).map((each) => each.slice(key.length + 1));
  const journal = join(dir, "journal.jsonl");
  return {
    code,
    errors,
    said,
    events: existsSync(journal) ? readFileSync(journal, "utf8") : "",
  };
}

describe.skipIf(!linux)("where a heavy run works on Linux", () => {
  it.skipIf(!userSystemd)(
    "takes a scope of its own that weighs less, limits no memory and outlives a kernel kill",
    async () => {
      const own = readFileSync("/proc/self/cgroup", "utf8").trim().replace("0::", "");
      const ran = await run();
      expect(ran.code, ran.errors).toBe(7);
      expect(ran.said("word")).toEqual(WORDS);
      expect(ran.said("cgroup")[0]).toMatch(/\.scope$/);
      expect(ran.said("cgroup")[0]).not.toBe(own);
      expect(ran.said("weight")).toEqual(["20"]);
      expect(ran.said("memory")).toEqual(["max"]);
      expect(ran.said("oom")).toEqual(["continue"]);
      expect(ran.said("nice")).toEqual([String(getPriority())]);
      // The supervisor still leads the group the line holds, and is the program's parent.
      expect(ran.said("group")).toEqual(ran.said("parent"));
      expect(ran.errors).toMatch(/peak memory/);
      expect(ran.events).toContain('"event":"release"');
    },
  );

  it("runs at nice 10 where no user systemd answers, and otherwise as before", async () => {
    const stand = scratchDir("infinitary-no-user-systemd-");
    mkdirSync(join(stand, "bin"));
    const systemdRun = join(stand, "bin", "systemd-run");
    writeFileSync(
      systemdRun,
      "#!/bin/sh\necho 'Failed to connect to user scope bus via local transport: No such file or directory' >&2\nexit 1\n",
    );
    chmodSync(systemdRun, 0o755);
    const ran = await run(join(stand, "bin"));
    expect(ran.code, ran.errors).toBe(7);
    expect(ran.said("word")).toEqual(WORDS);
    expect(ran.said("nice")).toEqual([String(Math.min(getPriority() + 10, 19))]);
    expect(ran.said("group")).toEqual(ran.said("parent"));
    expect(ran.errors).not.toContain("user scope bus");
    expect(ran.errors).toMatch(/peak memory/);
  });
});
