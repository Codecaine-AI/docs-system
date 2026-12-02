import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { RouterShell, RouterShellEvents, RouterShellMessage, StoreSidebarState, type RouterShellProps } from "./index";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = (persistSidebar: boolean): RouterShellProps => ({
  tree: [],
  treeError: null,
  selectedPath: null,
  isStatic: false,
  persistSidebar,
  initialCollapsed: false,
  shortcut: "Ctrl+\\",
  inspector: { title: "Style", open: true },
});

describe("RouterShell", () => {
  test("story: the shortcut toggles once per press, and a toggle is stored only where the host persists", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(RouterShell, props(true));
      s.send(RouterShellMessage.PressedSidebarShortcut({ repeat: false }));
      expect(s.model.collapsed).toBe(true);
      expect(s.pending.map((p) => p.command.args)).toEqual([{ storageKey: "docs-workbench.sidebar", collapsed: true }]);
      s.resolve(StoreSidebarState, undefined as never);
      // Auto-repeats of a held shortcut change nothing.
      s.send(RouterShellMessage.PressedSidebarShortcut({ repeat: true }));
      expect(s.model.collapsed).toBe(true);
      expect(s.pending).toEqual([]);

      const locked = yield* Story.make(RouterShell, props(false));
      locked.send(RouterShellMessage.ClickedSidebarToggle());
      expect(locked.model.collapsed).toBe(true);
      expect(locked.pending).toEqual([]);
    })));

  test("story: the inspector's close asks the host to close it", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(RouterShell, props(true));
      s.send(RouterShellMessage.ClickedCloseInspector()).emitted(RouterShellEvents.RequestedCloseInspector());
    })));
});
