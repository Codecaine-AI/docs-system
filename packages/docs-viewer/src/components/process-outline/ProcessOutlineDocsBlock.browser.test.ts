// The browser check of ProcessOutlineDocsBlock.ts: the EqualizeOutlineWidth mount puts one
// shared stylesheet in the head, gives every outline in a run of adjacent outlines the
// widest natural width of the run (with real layout), measures again when the run changes,
// and leaves no listener or node behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "__browser__/ProcessOutlineDocsBlock.page.ts"),
    css: "body { margin: 24px; width: 900px; }",
  })
}, 60_000)
afterAll(() => check?.close())

const SHORT = "Run\n  -> Step"
const LONG = "Run the whole build and every check before the release\n  -> Step with a much longer description than the others"
const widths = () => check.call<Record<string, string>>("widths")

test("a run of outlines shares its widest width, a lone outline sizes itself, and unmount leaves nothing", async () => {
  const base = await check.call("counts")
  await check.call("mount", {
    blocks: [
      { id: "a", notation: SHORT },
      { id: "b", notation: LONG },
      { id: "p", notation: null },
      { id: "c", notation: SHORT },
    ],
  })
  const run = await eventually(widths, (value) => value["a"] !== "" && value["a"] === value["b"])
  expect(Number.parseInt(run["a"]!, 10)).toBeGreaterThan(200)
  expect(run["c"]).toBe("")
  expect(await check.call("styles")).toBe(1)

  // The long outline goes: the run is the two short ones now, and shrinks to them.
  await check.call("setProps", { blocks: [{ id: "a", notation: SHORT }, { id: "c", notation: SHORT }] })
  const shrunk = await eventually(widths, (value) => value["a"] !== run["a"] && value["a"] === value["c"])
  expect(Number.parseInt(shrunk["a"]!, 10)).toBeLessThan(Number.parseInt(run["a"]!, 10))
  expect(await check.call("styles")).toBe(1)

  await check.call("unmount")
  expect(await check.call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)
