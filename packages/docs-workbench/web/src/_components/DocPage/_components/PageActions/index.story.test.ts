import { describe, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { PageActions, PageActionsEvents, PageActionsMessage, type PageActionsProps } from "./index";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props: PageActionsProps = {
  mode: "edit",
  saveState: "saved",
  undoNotice: null,
  canUndo: true,
  isUndoing: false,
  labPanelHidden: true,
  sidePeekOpen: false,
  labPanelVisible: false,
};

describe("PageActions", () => {
  test("story: the AI toggle asks for the other mode, and undo asks the page", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(PageActions, props);
      s.send(PageActionsMessage.ClickedLabToggle());
      s.emitted(PageActionsEvents.RequestedMode({ mode: "annotate" }));
      s.props({ ...props, mode: "annotate", labPanelHidden: false, labPanelVisible: true });
      s.send(PageActionsMessage.ClickedLabToggle());
      s.emitted(PageActionsEvents.RequestedMode({ mode: "edit" }));
      s.send(PageActionsMessage.ClickedUndo());
      s.emitted(PageActionsEvents.RequestedUndo());
    })));
});
