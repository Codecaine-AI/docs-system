import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPreflight } from "./preflight";
import { checkSource, repo } from "./preflight-scan";

test("each source environment read has a reviewed class", () => {
  expect(() => checkSource()).not.toThrow();
  const fixture = mkdtempSync(join(tmpdir(), "env-scan-"));
  try {
    const reads = [
      "env?.FUTURE_DIRECT", "Bun.env['FUTURE_BRACKET']", "const { FUTURE_ALIAS: f } = process.env",
      'newHelper("FUTURE_HELPER")', 'const key = "FUTURE_CONST"; process.env[key]',
      'os.environ.get("FUTURE_PYTHON")', "env.FUTURE_BAML", 'echo "${FUTURE_SHELL}"',
      // GET already has a not-env classification as an HTTP method.
      "process.env.GET", "const settings = Bun.env; settings.FUTURE_SETTING",
      'process.env["FUTURE_" + suffix]',
    ];
    writeFileSync(join(fixture, "reads.sh"), reads.join("\n"));
    let report = "";
    try { checkSource(fixture); } catch (error) { report = String(error); }
    for (const name of ["FUTURE_DIRECT", "FUTURE_BRACKET", "FUTURE_ALIAS", "FUTURE_HELPER",
      "FUTURE_CONST", "FUTURE_PYTHON", "FUTURE_BAML", "FUTURE_SHELL", "GET", "FUTURE_SETTING", 'unresolved env["FUTURE_" + suffix]']) {
      expect(report).toContain(`reads.sh: ${name}`);
    }
  } finally { rmSync(fixture, { recursive: true }); }
});

// Simulate the TCP boundary. The tests never bind a port or connect to a service.
function simulatedProbe(answers: boolean) {
  return spyOn(net, "createConnection").mockImplementation(() => {
    const socket = new net.Socket();
    queueMicrotask(() => {
      if (answers) socket.emit("connect");
      else socket.emit("error", Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));
    });
    return socket;
  });
}

test("the Bun child sees isolated defaults and cannot load inherited or dotenv credentials", async () => {
  const run = createPreflight();
  const entry = join(run.root, "probe.ts");
  const previous = process.env.PREFLIGHT_PARENT_CANARY;
  const probe = simulatedProbe(false);
  try {
    process.env.PREFLIGHT_PARENT_CANARY = "fake-parent-secret";
    writeFileSync(join(run.root, ".env"), "TOKEN_GATEWAY_API_KEY=fake-dotenv-secret\n");
    writeFileSync(entry, `
      const env = process.env;
      console.log(JSON.stringify({
        cwd: process.cwd(), home: env.HOME, tmp: env.TMPDIR, docs: env.DOCS_ROOT,
        xdgState: env.XDG_STATE_HOME, state: env.CODECAINE_DOCS_STATE_DIR, envFile: env.CODECAINE_ENV_FILE,
        url: env.TOKEN_GATEWAY_BASE_URL, port: env.DOCS_PORT,
        inherited: env.PREFLIGHT_PARENT_CANARY, credential: env.TOKEN_GATEWAY_API_KEY
      }));
    `);
    const child = await run.spawn(entry);
    const output = await new Response(child.stdout).json();
    expect(await child.exited).toBe(0);
    expect(output).toEqual({
      cwd: run.root, home: join(run.root, "tmp/home"), tmp: join(run.root, "tmp"), docs: join(run.root, "docs"),
      xdgState: join(run.root, "tmp/state"), state: join(run.root, "tmp/state", "codecaine-docs"), envFile: join(run.root, "disabled.env"), url: "http://127.0.0.1:65534", port: "0",
    });
    expect(probe).toHaveBeenCalledWith({ host: "127.0.0.1", port: 65534 });
  } finally {
    if (previous === undefined) delete process.env.PREFLIGHT_PARENT_CANARY;
    else process.env.PREFLIGHT_PARENT_CANARY = previous;
    probe.mockRestore();
    run.close();
  }
});

test("unsafe capture requests fail before launch", async () => {
  const run = createPreflight();
  const entry = join(run.root, "probe.ts");
  const cli = join(repo, "packages/docs-cli/src/index.ts");
  const probe = simulatedProbe(true);
  try {
    writeFileSync(entry, "throw new Error('should never start')");
    await expect(run.spawn(cli, ["serve", "--standalone", "--root", run.root])).rejects.toThrow("--port 0");
    await expect(run.spawn(entry, ["--port", "4820"])).rejects.toThrow("unsafe");
    await expect(run.spawn(entry, ["--root", repo])).rejects.toThrow("unsafe");
    await expect(run.spawn(entry, ["--host", "0.0.0.0"])).rejects.toThrow("unsafe");
    const envFile = join(run.root, "disabled.env");
    writeFileSync(envFile, "TYPESAFE_API_KEY=fake");
    await expect(run.spawn(entry)).rejects.toThrow("Credential or env file");
    unlinkSync(envFile);
    expect(probe).not.toHaveBeenCalled();
    await expect(run.spawn(entry)).rejects.toThrow("Dead URL answered");
    symlinkSync(repo, join(run.root, "docs", "escape"));
    await expect(run.spawn(entry)).rejects.toThrow("Unsafe symlink");
    expect(probe).toHaveBeenCalledTimes(1);
  } finally { probe.mockRestore(); run.close(); }
});
