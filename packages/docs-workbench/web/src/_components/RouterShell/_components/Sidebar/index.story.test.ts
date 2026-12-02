import { describe, expect, test } from "bun:test";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { Sidebar, SidebarMessage } from "./index";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const tree: DocsTreeNode[] = [
  { name: "a", path: "a", kind: "dir", children: [{ name: "a1", path: "a/a1", kind: "bundle" }] },
  { name: "b", path: "b", kind: "dir", children: [{ name: "b1", path: "b/b1", kind: "bundle" }] },
];

describe("Sidebar", () => {
  test("story: navigation reveals the new branch and keeps the reader's open branches; a double-click tidies", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(Sidebar, { tree, selectedPath: "a/a1" });
      expect(s.model.open).toEqual({ a: true, "a/a1": true });
      s.send(SidebarMessage.ChangedSelectedPath({ path: "b/b1" }));
      expect(s.model.open).toEqual({ a: true, "a/a1": true, b: true, "b/b1": true });
      s.send(SidebarMessage.ClickedToggle({ path: "a" }));
      expect(s.model.open["a"]).toBe(false);
      s.send(SidebarMessage.DoubleClickedRow({ path: "b" }));
      expect(s.model.open).toEqual({ b: true });
    })));
});
