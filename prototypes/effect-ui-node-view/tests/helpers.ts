import { expect, type Page, test } from "@playwright/test"

export type Counts = {
  domNodes: number
  editorNodes: number
  nodeViews: number
  listeners: { total: number; connected: number }
  fibers: { started: number; ended: number; live: number }
  openScopes: number
  mounts: number
  liveViews: number
}

export const t = <A>(page: Page, f: string, ...args: Array<unknown>): Promise<A> =>
  page.evaluate(([f, args]) => (globalThis as any).__t[f as string](...(args as Array<unknown>)), [f, args] as const)
export const counts = (page: Page) => t<Counts>(page, "counts")
export const card = (page: Page) => page.locator("[data-type='effectCounter']")
export const callout = (page: Page) => page.locator("[data-type='effectCallout']")

// Every test fails on a page error or a console error it did not expect.
export const watchErrors = (path = "/") => {
  const errors: Array<string> = []
  test.beforeEach(async ({ page }) => {
    errors.length = 0
    page.on("pageerror", (error) => errors.push(String(error)))
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()))
    await page.goto(path)
    await page.waitForFunction(() => (globalThis as any).__t !== undefined)
  })
  test.afterEach(() => {
    expect(errors).toEqual([])
  })
}

export const ctrl = "ControlOrMeta"
