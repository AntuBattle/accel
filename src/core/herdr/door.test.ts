import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PANE_KEY_HEADER, PaneDoor } from "./door";

// The rules are the task-command channel's (docs/axi-commands.md, "The
// channel"), which the pane's endpoint repeats (docs/herdr.md, "The pane's
// view"): loopback, a key in a private file, and a refused Host or Origin.

let dir: string;
let door: PaneDoor;
const LINE_MAX = 40;
const sent: { name: string; text: string }[] = [];

beforeEach(async () => {
  dir = join(mkdtempSync(join(tmpdir(), "herdr-door-")), "keys");
  sent.length = 0;
  door = new PaneDoor(dir, {
    read: async (name, fresh) => {
      if (name === "INA-5")
        return {
          title: "Accel · INA-5 · \u001b]52;c;eA==\u0007Plan\nsecond",
          text: "● \u001b[2Jhi\u009b0m\u007f\tthere\r\n",
        };
      return name === "INA-4"
        ? { title: "Accel · INA-4 · Plan", text: fresh ? "● hello\n" : "" }
        : null;
    },
    lineMax: (name) => (name === "INA-4" ? LINE_MAX : null),
    send: async (name, text) => {
      sent.push({ name, text });
      return text === "stop" ? { ok: false, text: "Not now." } : { ok: true };
    },
  });
  await door.open();
});

afterEach(() => {
  door.close();
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

function call(
  grantAddress: string,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; text: string }> {
  const [host, port] = grantAddress.split(":");
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host,
        port: Number(port),
        method: options.method ?? "GET",
        path: options.path,
        headers: options.headers,
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          text += chunk;
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, text }));
      },
    );
    req.on("error", reject);
    req.end(options.body);
  });
}

const keyOf = (file: string) => readFileSync(file, "utf8").trim().split(": ")[1] ?? "";

describe("PaneDoor", () => {
  it("keeps an agent's key in a file only its owner can read, in a folder only they can open", () => {
    const grant = door.grant("INA-4");
    expect(statSync(grant.keyFile).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(readFileSync(grant.keyFile, "utf8")).toMatch(
      new RegExp(`^${PANE_KEY_HEADER}: [0-9a-f]{64}\\n$`),
    );
  });

  it("answers a pane that holds its agent's key with its transcript, and sends a typed line", async () => {
    const grant = door.grant("INA-4");
    const headers = { [PANE_KEY_HEADER]: keyOf(grant.keyFile) };
    const read = await call(grant.address, { path: "/read?fresh=1", headers });
    expect(read).toEqual({ status: 200, text: "Accel · INA-4 · Plan\n● hello\n" });
    const sentLine = await call(grant.address, {
      method: "POST",
      path: "/send",
      headers,
      body: "what are you doing?",
    });
    expect(sentLine).toEqual({ status: 200, text: "sent\n" });
    expect(sent).toEqual([{ name: "INA-4", text: "what are you doing?" }]);
  });

  it("strips the control characters a terminal obeys from what a pane prints, keeping tabs and newlines", async () => {
    const grant = door.grant("INA-5");
    const read = await call(grant.address, {
      path: "/read?fresh=1",
      headers: { [PANE_KEY_HEADER]: keyOf(grant.keyFile) },
    });
    expect(read).toEqual({
      status: 200,
      text: "Accel · INA-5 · ]52;c;eA==Plan second\n● [2Jhi0m\tthere\n",
    });
  });

  it("refuses a line over the agent's own limit, saying how long it may be", async () => {
    const grant = door.grant("INA-4");
    const headers = { [PANE_KEY_HEADER]: keyOf(grant.keyFile) };
    const long = await call(grant.address, {
      method: "POST",
      path: "/send",
      headers,
      body: "x".repeat(LINE_MAX + 1),
    });
    expect(long).toEqual({
      status: 413,
      text: `That line is too long: this agent takes at most ${LINE_MAX} characters.\n`,
    });
    const fits = await call(grant.address, {
      method: "POST",
      path: "/send",
      headers,
      body: "x".repeat(LINE_MAX),
    });
    expect(fits.status).toBe(200);
  });

  it("tells a pane what to print for its prompt and for its end, as Accel words them", async () => {
    const grant = door.grant("INA-4");
    const words = await call(grant.address, {
      path: "/words",
      headers: { [PANE_KEY_HEADER]: keyOf(grant.keyFile) },
    });
    expect(words).toEqual({
      status: 200,
      text: "Type a line and press Enter to send it to this agent.\nAccel ended this pane.\n",
    });
  });

  it("refuses a request that names another host or carries an origin before it reads the key", async () => {
    const grant = door.grant("INA-4");
    const headers = { [PANE_KEY_HEADER]: keyOf(grant.keyFile) };
    expect(
      (await call(grant.address, { path: "/read", headers: { ...headers, host: "evil.example" } }))
        .status,
    ).toBe(403);
    expect(
      (await call(grant.address, { path: "/read", headers: { ...headers, origin: "http://x" } }))
        .status,
    ).toBe(403);
  });

  it("refuses a request from a program Accel started before it reads the key, as accel-axi's door does", async () => {
    const own = join(dir, "..", "crew-keys");
    const asked: number[] = [];
    const guarded = new PaneDoor(
      own,
      {
        read: async () => ({ title: "t", text: "secret" }),
        lineMax: () => 40,
        send: async () => ({ ok: true }),
      },
      async (ends) => {
        asked.push(ends.serverPort);
        return "Accel's agents cannot use this pane: it is for you.";
      },
    );
    await guarded.open();
    try {
      const grant = guarded.grant("INA-4");
      const refused = {
        status: 403,
        text: "Accel's agents cannot use this pane: it is for you.\n",
      };
      // A wrong key would read 401 if the key were read first.
      expect(
        await call(grant.address, {
          path: "/read?fresh=1",
          headers: { [PANE_KEY_HEADER]: "0".repeat(64) },
        }),
      ).toEqual(refused);
      expect(
        await call(grant.address, {
          path: "/read?fresh=1",
          headers: { [PANE_KEY_HEADER]: keyOf(grant.keyFile) },
        }),
      ).toEqual(refused);
      expect(asked).toHaveLength(2);
    } finally {
      guarded.close();
    }
  });

  it("refuses a request whose caller could not be read", async () => {
    const guarded = new PaneDoor(
      join(dir, "..", "unread-keys"),
      {
        read: async () => ({ title: "t", text: "secret" }),
        lineMax: () => 40,
        send: async () => ({ ok: true }),
      },
      async () => {
        throw new Error("lsof failed");
      },
    );
    await guarded.open();
    try {
      const grant = guarded.grant("INA-4");
      const refused = await call(grant.address, {
        path: "/read",
        headers: { [PANE_KEY_HEADER]: keyOf(grant.keyFile) },
      });
      expect(refused).toEqual({
        status: 403,
        text: "Accel could not tell which program asked, so it answered nothing.\n",
      });
    } finally {
      guarded.close();
    }
  });

  it("refuses an unknown key, and a key after its agent's pane is gone", async () => {
    const grant = door.grant("INA-4");
    const headers = { [PANE_KEY_HEADER]: keyOf(grant.keyFile) };
    expect(
      (await call(grant.address, { path: "/read", headers: { [PANE_KEY_HEADER]: "0".repeat(64) } }))
        .status,
    ).toBe(401);
    door.revoke("INA-4");
    expect((await call(grant.address, { path: "/read", headers })).status).toBe(401);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("tells a pane its agent has ended and passes on why a line was not sent", async () => {
    const gone = door.grant("INA-9");
    expect(
      (
        await call(gone.address, {
          path: "/read",
          headers: { [PANE_KEY_HEADER]: keyOf(gone.keyFile) },
        })
      ).status,
    ).toBe(410);
    const grant = door.grant("INA-4");
    const refused = await call(grant.address, {
      method: "POST",
      path: "/send",
      headers: { [PANE_KEY_HEADER]: keyOf(grant.keyFile) },
      body: "stop",
    });
    expect(refused).toEqual({ status: 409, text: "Not now.\n" });
    const late = await call(gone.address, {
      method: "POST",
      path: "/send",
      headers: { [PANE_KEY_HEADER]: keyOf(gone.keyFile) },
      body: "hello",
    });
    expect(late).toEqual({ status: 410, text: "This agent has ended.\n" });
  });

  it("empties its folder when it closes", () => {
    door.grant("INA-4");
    door.close();
    expect(readdirSync(dir)).toEqual([]);
  });
});
