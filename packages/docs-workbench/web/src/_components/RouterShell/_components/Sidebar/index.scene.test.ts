import { describe, test } from "bun:test";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { Sidebar } from "./index";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const tree: DocsTreeNode[] = [
  { name: "a", path: "a", kind: "dir", children: [{ name: "a1", path: "a/a1", kind: "bundle" }] },
  { name: "b", path: "b", kind: "dir", children: [{ name: "b1", path: "b/b1", kind: "bundle" }] },
];

const folder = (path: string) => Locator.attr("data-docs-tree-path", path);

describe("Sidebar", () => {
  test("scene: only the open doc's branch shows at first, and a folder row opens and closes on click", () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(Sidebar, { tree, selectedPath: "a/a1" });
      s.expect(Locator.attr("aria-label", "Docs tree")).toExist()
        .expect(folder("a")).toHaveAttribute("aria-expanded", "true")
        .expect(folder("b")).toHaveAttribute("aria-expanded", "false")
        .expect(Locator.text("a1", { exact: true })).toExist()
        .expect(Locator.text("b1", { exact: true })).toBeAbsent();
      s.click(folder("b"))
        .expect(folder("b")).toHaveAttribute("aria-expanded", "true")
        .expect(Locator.text("b1", { exact: true })).toExist();
      s.click(folder("a"))
        .expect(Locator.text("a1", { exact: true })).toBeAbsent();
    })));

  test("scene: a double-click on a row collapses every other branch", () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(Sidebar, { tree, selectedPath: "a/a1" });
      s.click(folder("b"));
      s.fire(folder("b"), "dblclick")
        .expect(folder("a")).toHaveAttribute("aria-expanded", "false")
        .expect(folder("b")).toHaveAttribute("aria-expanded", "true");
    })));
});
