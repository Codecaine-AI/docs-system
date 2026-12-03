// The harness of a browser check. A browser check is a `<file>.browser.test.ts` beside the
// file it covers: a bun test that bundles one page module, serves it on a local port and
// drives it in Chromium through Playwright. A Mount never runs on the test host, so a file
// with a Mount is covered only by a check like this.
//
//   const check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/disclosure.page.ts") })
//   await check.page.locator("summary").click()
//   await check.close()
//
// The page module sets `globalThis.__t`, an object of functions the test calls with `call`.
// The probes (probes.ts) load first, so the page can count listeners, timers and fibers.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Data } from "effect"
import { chromium, type Browser, type Locator, type Page } from "playwright"

/** A browser check could not start, or a wait ran out of time. */
class BrowserCheckFailure extends Data.TaggedError("BrowserCheckFailure")<{
  readonly message: string
  readonly cause?: unknown
}> {}

const failed = (message: string, options?: { readonly cause?: unknown }): Promise<never> =>
  Promise.reject(new BrowserCheckFailure({ message, ...options }))

const here = dirname(fileURLToPath(import.meta.url))
// Under node_modules, so the generated entry's bare imports resolve from the workspace and git ignores it.
const workRoot = join(here, "../../../node_modules/.docs-viewer-browser-check")

/** The ports a browser check may listen on. */
const PORTS = [4860, 4861, 4862, 4863, 4864, 4865, 4866, 4867, 4868, 4869] as const

export interface BrowserCheckOptions {
  /** The absolute path of the page module. It runs in the browser and sets `globalThis.__t`. */
  readonly page: string
  /** The `<body>` markup. The default is one `<div id="root"></div>`. */
  readonly body?: string | undefined
  /** CSS for the page. */
  readonly css?: string | undefined
  /** Builds as a production bundle: React and Effect UI without their development checks. */
  readonly production?: boolean | undefined
}

export interface BrowserCheck {
  readonly page: Page
  /** Every page error and console error so far. A check ends with `expect(check.errors).toEqual([])`. */
  readonly errors: Array<string>
  /** Calls `globalThis.__t[name](...args)` in the page and returns its result. */
  readonly call: <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => Promise<A>
  /** Loads the page again, for a test that needs a fresh document. */
  readonly reload: () => Promise<void>
  readonly close: () => Promise<void>
}

const listen = (server: Server, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const onError = () => resolve(false)
    server.once("error", onError)
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError)
      resolve(true)
    })
  })

// Playwright's own Chromium when it is installed. Otherwise a Chromium build already in the
// Playwright cache, so the check never downloads a browser.
const cachedChromium = (): string | undefined => {
  if (existsSync(chromium.executablePath())) return undefined
  const cache = join(homedir(), ".cache/ms-playwright")
  const candidates = [
    "chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell",
    "chromium-1248/chrome-linux64/chrome",
  ].map((path) => join(cache, path))
  return candidates.find((path) => existsSync(path))
}

/** Builds the page, serves it on a port from 4860 to 4869 and opens it in Chromium. */
export const openBrowserCheck = async (options: BrowserCheckOptions): Promise<BrowserCheck> => {
  const name = basename(options.page).replace(/\.[a-z]+$/, "")
  const mode = options.production === true ? "production" : "development"
  // One build folder per page and mode, so a development check never deletes a production build.
  const work = join(workRoot, `${name}-${mode}`)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  // Its own package.json: a package's "sideEffects": false would drop the probes import.
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: `browser-check-${name}`, private: true, sideEffects: true }))
  writeFileSync(
    join(work, "entry.ts"),
    `import ${JSON.stringify(join(here, "probes.ts"))};\nimport ${JSON.stringify(options.page)};\n`,
  )
  const built = await Bun.build({
    entrypoints: [join(work, "entry.ts")],
    outdir: join(work, "dist"),
    target: "browser",
    define: { "process.env.NODE_ENV": JSON.stringify(mode) },
    conditions: options.production === true ? ["production"] : [],
  })
  if (!built.success) {
    return failed(`the browser check page ${name} did not build:\n${built.logs.map(String).join("\n")}`)
  }
  const script = readFileSync(join(work, "dist/entry.js"), "utf8")
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>${name}</title><style>${options.css ?? ""}</style></head><body>${options.body ?? '<div id="root"></div>'}<script type="module" src="/entry.js"></script></body></html>`
  // node:http, not Bun.serve: the happy-dom preload replaces the global Response.
  const server = createServer((request, response) => {
    const js = request.url === "/entry.js"
    response.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" })
    response.end(js ? script : html)
  })
  let port: number | undefined
  for (const candidate of PORTS) {
    if (await listen(server, candidate)) {
      port = candidate
      break
    }
  }
  if (port === undefined) return failed("no free port from 4860 to 4869 for the browser check")
  const executablePath = cachedChromium()
  let browser: Browser | undefined
  const close = async () => {
    await browser?.close()
    await new Promise((resolve) => server.close(resolve))
    rmSync(work, { recursive: true, force: true })
  }
  const open = async (): Promise<BrowserCheck> => {
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    const page = await browser.newPage()
    const errors: Array<string> = []
    page.on("pageerror", (error) => errors.push(String(error)))
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text())
    })
    const url = `http://127.0.0.1:${port}/`
    const load = async () => {
      await page.goto(url)
      await page.waitForFunction(() => (globalThis as { __t?: unknown }).__t !== undefined)
    }
    await load()
    return {
      page,
      errors,
      call: (fn, ...args) =>
        page.evaluate(
          ([fn, args]) => (globalThis as unknown as { __t: Record<string, (...args: Array<unknown>) => never> }).__t[fn]!(...args),
          [fn, args] as const,
        ),
      reload: load,
      close,
    }
  }
  // A page that did not open leaves no server and no browser behind.
  return open().catch((cause: unknown) => close().then(() => failed(`the browser check page ${name} did not open`, { cause })))
}

/** Waits until `read()` passes `check`, and returns the value. It fails with the last value after `timeout` ms. */
export const eventually = async <A>(
  read: () => Promise<A>,
  check: (value: A) => boolean,
  timeout = 5000,
): Promise<A> => {
  const deadline = Date.now() + timeout
  let value = await read()
  while (!check(value)) {
    if (Date.now() > deadline) return failed(`eventually: timed out with ${JSON.stringify(value)}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    value = await read()
  }
  return value
}

/** Waits until the locator's one element has exactly `text`. */
export const hasText = (locator: Locator, text: string, timeout = 5000): Promise<string | null> =>
  eventually(() => locator.textContent({ timeout }), (value) => value === text, timeout)

/** Waits until the locator matches `count` elements. */
export const hasCount = (locator: Locator, count: number, timeout = 5000): Promise<number> =>
  eventually(() => locator.count(), (value) => value === count, timeout)
