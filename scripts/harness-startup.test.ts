import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");

test.each([
  { ready: false, status: 1, report: /docs serve failed to start:.*ENOENT/ },
  {
    ready: true,
    status: 0,
    report: /1 passed/,
  },
])("the docsServer fixture settles when the child starts or fails to spawn (%#)", ({ ready, status, report }) => {
  const scratch = mkdtempSync(join(tmpdir(), "docs-harness-"));
  const runId = basename(scratch);
  const bin = join(scratch, "bin");
  try {
    mkdirSync(bin);
    // A missing interpreter fails after the executable is found on PATH.
    const bunStub = ready
      ? "#!/bin/sh\nprintf '[docs-workbench] http://127.0.0.1:12345\\n'\n"
      : `#!${join(scratch, "missing-interpreter")}\n`;
    writeFileSync(join(bin, "bun"), bunStub, { mode: 0o755 });
    writeFileSync(join(scratch, "playwright.config.ts"), "export default { testDir: '.', workers: 1, reporter: 'line' };");
    writeFileSync(join(scratch, "harness.spec.ts"), `
      import { test, expect } from ${JSON.stringify(join(repo, "e2e/fixtures.ts"))};
      test("receives the fixture URL", ({ docsServer }) => {
        expect(docsServer.url).toBe("http://127.0.0.1:12345");
      });
    `);
    const run = spawnSync(process.execPath, [
      require.resolve("@playwright/test/cli", { paths: [join(repo, "packages/docs-workbench")] }),
      "test", "--config", join(scratch, "playwright.config.ts"),
    ], {
      cwd: repo,
      env: { ...process.env, PATH: bin, DOCS_E2E_RUN_ID: runId, NO_COLOR: "1" },
      encoding: "utf8",
    });
    expect(run.error).toBeUndefined();
    expect(run.stdout + run.stderr).toMatch(report);
    expect(run.status).toBe(status);
  } finally {
    rmSync(join(repo, "test-results/fixture-roots", runId), { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
});
