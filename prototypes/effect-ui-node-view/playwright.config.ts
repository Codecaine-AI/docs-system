import { defineConfig } from "@playwright/test"
import { existsSync } from "node:fs"
import { homedir } from "node:os"

// Use a Chromium that is already on disk when there is one (PLAYWRIGHT_CHROMIUM, or the
// pinned build in the Playwright cache), so the check never downloads a browser.
const pinned = `${homedir()}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`
const executablePath = process.env["PLAYWRIGHT_CHROMIUM"] ?? (existsSync(pinned) ? pinned : undefined)

export default defineConfig({
  testDir: "tests",
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4701",
    browserName: "chromium",
    ...(executablePath === undefined ? {} : { launchOptions: { executablePath } })
  },
  webServer: {
    command: "bun --bun vite --port 4701 --strictPort",
    url: "http://127.0.0.1:4701",
    reuseExistingServer: false,
    timeout: 60_000
  }
})
