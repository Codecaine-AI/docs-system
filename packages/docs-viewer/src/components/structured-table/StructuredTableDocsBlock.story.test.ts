import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { mountComponent } from "../../effect-ui/testing/mount";
import { StructuredTableBlock } from "./StructuredTableDocsBlock";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = { id: "tbl-1", title: "Owners", columns: ["Stage", "Owner"], rows: [["Alpha", "ford"]] };

describe("StructuredTableBlock", () => {
  test("story: the frame's measure decides whether it shows the pinned column's edge rule", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StructuredTableBlock, props);
      expect(s.model.overflowing).toBe(false);
      s.send({ _tag: "MeasuredOverflow", overflowing: true });
      expect(s.model.overflowing).toBe(true);
    })));

  test("draws the section, the frame and the table named by the title", async () => {
    const mounted = await mountComponent(StructuredTableBlock, props);
    const section = mounted.container.firstElementChild!;
    expect(section.getAttribute("data-docs-block-type")).toBe("structured-table");
    expect(section.firstElementChild!.hasAttribute("data-table-overflow")).toBe(false);
    expect(section.querySelector("table")!.getAttribute("aria-label")).toBe("Owners");
    expect(section.querySelectorAll("tbody td").length).toBe(2);
    await mounted.unmount();
  });
});
