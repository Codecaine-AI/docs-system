// Stories of FileExplorer: the folders a reader collapses and the fold they open. The rows it
// draws are covered through the descriptor in __tests__/FileExplorer.test.ts.
import { describe, expect, test } from "bun:test"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { FileExplorer } from "./FileExplorer"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const props = { id: "tree", entries: [{ path: "src/a.ts" }, { path: "src/lib/b.ts" }], title: undefined, maxRows: undefined }

describe("FileExplorer", () => {
  test("story: a folder toggles between collapsed and open, each on its own", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(FileExplorer, props)
      expect(s.model).toEqual({ collapsed: [], expanded: false })
      s.send({ _tag: "ToggledFolder", path: "src/lib" }).send({ _tag: "ToggledFolder", path: "src" })
      expect(s.model.collapsed).toEqual(["src/lib", "src"])
      s.send({ _tag: "ToggledFolder", path: "src/lib" })
      expect(s.model.collapsed).toEqual(["src"])
    })))

  test("story: the fold opens and closes", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(FileExplorer, props)
      s.send({ _tag: "ClickedFoldToggle" })
      expect(s.model.expanded).toBe(true)
      s.send({ _tag: "ClickedFoldToggle" })
      expect(s.model.expanded).toBe(false)
    })))
})
