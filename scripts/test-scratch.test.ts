import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const docsTestEntries = (dir: string) => readdirSync(dir).filter((entry) => entry.startsWith("docs-test-")).sort();

test("a Bun test run keeps its logs in TMPDIR and removes them at exit", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-scratch-check-"));
  try {
    const temp = join(root, "temp");
    mkdirSync(temp);
    const fixture = join(root, "log-paths.test.ts");
    writeFileSync(fixture, `
      import { expect, test } from "bun:test";
      import { writeFileSync } from "node:fs";
      import { dirname } from "node:path";

      test("both test logs are writable under TMPDIR", () => {
        for (const path of [process.env.CODECAINE_ACTION_LOG, process.env.CODECAINE_DOCS_CALL_TIMINGS_FILE]) {
          expect(dirname(dirname(path))).toBe(process.env.TMPDIR);
          writeFileSync(path, "test log");
        }
      });
    `);
    const systemBefore = new Set(docsTestEntries("/tmp"));
    const run = Bun.spawnSync([process.execPath, "test", fixture], {
      cwd: resolve(import.meta.dir, ".."),
      env: { ...process.env, TMPDIR: temp },
      stdout: "pipe",
      stderr: "pipe",
    });

    const leftovers = {
      temp: docsTestEntries(temp),
      system: docsTestEntries("/tmp").filter((entry) => !systemBefore.has(entry)),
    };
    expect(leftovers).toEqual({ temp: [], system: [] });
    expect(run.stderr.toString()).toContain("1 pass");
    expect(run.exitCode).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
