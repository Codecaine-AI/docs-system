// OutlineRows: a story of its one fact (whether comments sit under their rows), and the rows
// it draws for each flavor, mounted in the test document.
import { afterEach, describe, expect, test } from "bun:test"
import type { OutlineRow } from "@codecaine-ai/docs-model"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { mountComponent } from "../../effect-ui/testing/mount"
import { OutlineRows } from "./OutlineRows"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const ROWS: OutlineRow[] = [
  {
    text: "runRound(brief)",
    comment: "reads `brief.md` once",
    source: "packages/kernel/src/round.ts:40",
    children: [
      { text: "for (const job of jobs)", kind: "branch", children: [{ text: "await spawn(job)", change: "added", children: [] }] },
    ],
  },
]

const mounted: Array<{ unmount: () => Promise<void> }> = []
afterEach(async () => {
  for (const mount of mounted.splice(0)) await mount.unmount()
})

describe("OutlineRows", () => {
  test("story: the rows report whether the comments fit beside them", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(OutlineRows, { id: "o", blockType: "call-stack", rows: ROWS, flavor: "call-stack" })
      expect(s.model.notesBelow).toBe(false)
      s.send({ _tag: "MeasuredNotesBelow", below: true })
      expect(s.model.notesBelow).toBe(true)
      s.send({ _tag: "MeasuredNotesBelow", below: false })
      expect(s.model.notesBelow).toBe(false)
    })))

  test("draws a call stack: guides, a loop mark, a diff gutter, the callee, code in comments and the source", async () => {
    const mount = await mountComponent(OutlineRows, { id: "o", blockType: "call-stack", rows: ROWS, flavor: "call-stack" })
    mounted.push(mount)
    const root = mount.container
    expect(root.querySelector("section")?.getAttribute("data-docs-block-type")).toBe("call-stack")
    expect(root.querySelector("figcaption")?.textContent).toBe("Call stack")
    const rows = [...root.querySelectorAll<HTMLElement>('[role="listitem"]')]
    expect(rows.map((row) => [row.getAttribute("aria-level"), row.getAttribute("data-outline-row")])).toEqual([
      ["1", "row"],
      ["2", "branch"],
      ["3", "row"],
    ])
    expect(root.querySelector(".docs-tree__rows")?.getAttribute("data-outline-diff")).toBe("true")
    expect(rows[2]?.getAttribute("data-outline-change")).toBe("added")
    expect(rows[2]?.querySelector(".docs-tree__mark")?.textContent).toBe("+added")
    expect(rows[0]?.querySelector('[data-outline-token="callee"]')?.textContent).toBe("runRound")
    expect(rows[1]?.querySelector('[data-branch-mark="loop"]')?.textContent).toBe("loop")
    expect(rows[0]?.querySelector(".docs-tree__note code")?.textContent).toBe("brief.md")
    expect(rows[0]?.querySelector(".docs-tree__src")?.textContent).toBe("packages/kernel/src/round.ts:40")
    expect(rows[2]?.querySelectorAll(".docs-tree__guides > i").length).toBe(2)
  })

  test("draws a component tree with words that wrap between props, and no rows as a placeholder", async () => {
    const tree: OutlineRow[] = [{ text: '<Panel title="a b" open>', children: [{ text: "useDoc(id)", children: [] }] }]
    const mount = await mountComponent(OutlineRows, { id: "c", blockType: "component-tree", rows: tree, flavor: "component" })
    mounted.push(mount)
    const words = [...mount.container.querySelectorAll(".docs-tree__word")].map((word) => word.textContent)
    expect(words).toEqual(["<Panel", 'title="a b"', "open>", "useDoc(id)"])
    expect(mount.container.querySelector('[data-outline-token="hook"]')?.textContent).toBe("useDoc")
    expect(mount.container.querySelector('[data-outline-token="type"]')?.textContent).toBe("Panel")

    const empty = await mountComponent(OutlineRows, { id: "e", blockType: "call-stack", rows: [], flavor: "call-stack" })
    mounted.push(empty)
    expect(empty.container.querySelector(".docs-tree__empty")?.textContent).toBe("(no rows)")
  })
})
