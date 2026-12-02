import { defineConfig, devices } from "@playwright/test";
import { Config, Effect } from "effect";

// One id per `playwright test` run: globalSetup writes it to a file keyed by
// the runner's pid, and each worker reads it (see e2e/fixtures.ts). The next
// run gets a new id and fresh copies. DOCS_E2E_RUN_ID, when set, wins.
// Playwright loads this file itself, so the one runner here is a sync read of the Config.
const { ci } = Effect.runSync(Effect.all({ ci: Config.option(Config.String("CI")) }));

// No `webServer`: `docs serve` binds one `--root` per process and writes
// `.index/` into it, so every worker starts its own server on its own copy of
// the fixture corpus. globalSetup builds the shared SPA cache once first.
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  globalSetup: "./e2e/support/global-setup.ts",
  fullyParallel: true,
  forbidOnly: ci._tag === "Some" && ci.value !== "",
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
