import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import type { Html } from "@effect/ui/html";
import { LinkGroup, LinkTarget } from "../components/linked-panels";
import type { DocView } from "../effect-ui/view";
import { mountView } from "../effect-ui/testing/mount";

let mounted: Awaited<ReturnType<typeof mountView>> | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const mount = async (view: (h: Html.H<never>) => DocView<never>) => {
  const view_ = await mountView(view);
  mounted = view_;
  const byTestId = (id: string) => view_.container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  /** Fires the event, then waits for the render it causes. */
  const fire = async (run: () => void) => {
    run();
    await view_.settle();
  };
  return { byTestId, fire };
};

/** One group, two elements on "alpha", one on "beta". */
const Fixture = (h: Html.H<never>) =>
  LinkGroup(h, {
    // The closure returns one node.
    view: (linkGroup) =>
      h.div.children(
        LinkTarget(h, { linkGroup, linkKey: "alpha" }).attr("data-testid", "a1").children("first alpha"),
        LinkTarget(h, { linkGroup, linkKey: "alpha" }).attr("data-testid", "a2").children("second alpha"),
        LinkTarget(h, { linkGroup, linkKey: "beta" }).attr("data-testid", "b1").children("beta"),
      ),
  });

describe("LinkGroup linking engine", () => {
  it("registers targets with data-link-key and tabindex=0", async () => {
    const { byTestId } = await mount(Fixture);
    expect(byTestId("a1").getAttribute("data-link-key")).toBe("alpha");
    expect(byTestId("b1").getAttribute("data-link-key")).toBe("beta");
    expect(byTestId("a1").getAttribute("tabindex")).toBe("0");
    expect(byTestId("b1").getAttribute("tabindex")).toBe("0");
    // Every focusable target shows the shared focus ring (never outline-none).
    expect(byTestId("a1").className).toContain("focus-visible:outline-[color:var(--docs-focus-ring,");
    expect(byTestId("a1").className).not.toContain("outline-none");
  });

  it("hover lights EVERY element with the key; hover-out clears", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.pointerEnter(byTestId("a1")));
    expect(byTestId("a1").getAttribute("data-lit")).toBe("true");
    expect(byTestId("a2").getAttribute("data-lit")).toBe("true");
    expect(byTestId("b1").hasAttribute("data-lit")).toBe(false);
    // Lit style: background wash + 3px inset rail in the pin color.
    expect(byTestId("a2").className).toContain("--docs-link-bg");
    expect(byTestId("a2").className).toContain("inset_var(--docs-link-rail-width,3px)_0_0_var(--docs-link-pin");
    await fire(() => fireEvent.pointerLeave(byTestId("a1")));
    expect(byTestId("a1").hasAttribute("data-lit")).toBe(false);
    expect(byTestId("a2").hasAttribute("data-lit")).toBe(false);
    expect(byTestId("a2").className).not.toContain("--docs-link-bg");
  });

  it("focus lights like hover; blur clears", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.focus(byTestId("a2")));
    expect(byTestId("a1").getAttribute("data-lit")).toBe("true");
    expect(byTestId("a2").getAttribute("data-lit")).toBe("true");
    await fire(() => fireEvent.blur(byTestId("a2")));
    expect(byTestId("a1").hasAttribute("data-lit")).toBe(false);
  });

  it("a focused target stays lit while the pointer passes over another; blur leaves a hovered one lit", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => byTestId("a1").focus());
    await fire(() => fireEvent.pointerEnter(byTestId("b1")));
    await fire(() => fireEvent.pointerLeave(byTestId("b1")));
    expect(document.activeElement).toBe(byTestId("a1"));
    expect(byTestId("a1").getAttribute("data-lit")).toBe("true");
    expect(byTestId("a2").getAttribute("data-lit")).toBe("true");
    expect(byTestId("b1").hasAttribute("data-lit")).toBe(false);
    await fire(() => fireEvent.pointerEnter(byTestId("b1")));
    await fire(() => byTestId("a1").blur());
    expect(byTestId("a1").hasAttribute("data-lit")).toBe(false);
    expect(byTestId("b1").getAttribute("data-lit")).toBe("true");
  });

  it("a target focused by a click goes dark once it is unpinned and the pointer leaves", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.pointerEnter(byTestId("a1")));
    await fire(() => byTestId("a1").focus());
    await fire(() => fireEvent.click(byTestId("a1")));
    await fire(() => fireEvent.click(byTestId("a1")));
    await fire(() => fireEvent.pointerLeave(byTestId("a1")));
    expect(byTestId("a1").hasAttribute("data-lit")).toBe(false);
  });

  it("click pins: the pin survives hover-out; a second click unpins", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.pointerEnter(byTestId("a1")));
    await fire(() => fireEvent.click(byTestId("a1")));
    await fire(() => fireEvent.pointerLeave(byTestId("a1")));
    for (const id of ["a1", "a2"]) {
      expect(byTestId(id).getAttribute("data-pinned")).toBe("true");
      expect(byTestId(id).getAttribute("data-lit")).toBe("true");
    }
    // A pin paints the same rail as a lit target, with no ring.
    expect(byTestId("a1").className).not.toContain("--docs-link-ring-width");
    expect(byTestId("a1").className.match(/(^| )shadow-\[/g)?.length).toBe(1);
    expect(byTestId("a1").className.match(/ dark:shadow-\[/g)?.length).toBe(1);
    await fire(() => fireEvent.click(byTestId("a2")));
    await fire(() => fireEvent.pointerLeave(byTestId("a2")));
    expect(byTestId("a1").hasAttribute("data-pinned")).toBe(false);
    expect(byTestId("a1").hasAttribute("data-lit")).toBe(false);
  });

  it("pinning another key unpins the first (one pin per group)", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.click(byTestId("a1")));
    expect(byTestId("a1").getAttribute("data-pinned")).toBe("true");
    await fire(() => fireEvent.click(byTestId("b1")));
    expect(byTestId("a1").hasAttribute("data-pinned")).toBe(false);
    expect(byTestId("a1").hasAttribute("data-lit")).toBe(false);
    expect(byTestId("b1").getAttribute("data-pinned")).toBe("true");
    expect(byTestId("b1").getAttribute("data-lit")).toBe("true");
  });

  it("hovering another key while one is pinned lights both; the pin stays", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.click(byTestId("a1")));
    await fire(() => fireEvent.pointerLeave(byTestId("a1")));
    await fire(() => fireEvent.pointerEnter(byTestId("b1")));
    expect(byTestId("a1").getAttribute("data-lit")).toBe("true");
    expect(byTestId("b1").getAttribute("data-lit")).toBe("true");
    expect(byTestId("b1").hasAttribute("data-pinned")).toBe(false);
    await fire(() => fireEvent.pointerLeave(byTestId("b1")));
    expect(byTestId("a1").getAttribute("data-lit")).toBe("true");
    expect(byTestId("b1").hasAttribute("data-lit")).toBe(false);
  });

  it("Enter and Space toggle the pin from the keyboard", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.keyDown(byTestId("a1"), { key: "Enter" }));
    expect(byTestId("a2").getAttribute("data-pinned")).toBe("true");
    await fire(() => fireEvent.keyDown(byTestId("a1"), { key: " " }));
    expect(byTestId("a2").hasAttribute("data-pinned")).toBe(false);
    // Unrelated keys do nothing.
    await fire(() => fireEvent.keyDown(byTestId("a1"), { key: "a" }));
    expect(byTestId("a2").hasAttribute("data-pinned")).toBe(false);
  });

  it("a press outside every linked target clears the pin; a press on a target does not", async () => {
    const { byTestId, fire } = await mount(Fixture);
    await fire(() => fireEvent.click(byTestId("a1")));
    await fire(() => fireEvent.pointerDown(byTestId("b1")));
    expect(byTestId("a1").getAttribute("data-pinned")).toBe("true");
    await fire(() => fireEvent.pointerDown(document.body));
    expect(byTestId("a1").hasAttribute("data-pinned")).toBe(false);
  });

  it("Escape clears all pins in ALL groups", async () => {
    const { byTestId, fire } = await mount((h) => [
      LinkGroup(h, {
        key: "one",
        view: (linkGroup) => LinkTarget(h, { linkGroup, linkKey: "one" }).attr("data-testid", "g1").children("group one"),
      }),
      LinkGroup(h, {
        key: "two",
        view: (linkGroup) => LinkTarget(h, { linkGroup, linkKey: "two" }).attr("data-testid", "g2").children("group two"),
      }),
    ]);
    await fire(() => fireEvent.click(byTestId("g1")));
    await fire(() => fireEvent.click(byTestId("g2")));
    expect(byTestId("g1").getAttribute("data-pinned")).toBe("true");
    expect(byTestId("g2").getAttribute("data-pinned")).toBe("true");
    await fire(() => fireEvent.keyDown(window, { key: "Escape" }));
    expect(byTestId("g1").hasAttribute("data-pinned")).toBe(false);
    expect(byTestId("g1").hasAttribute("data-lit")).toBe(false);
    expect(byTestId("g2").hasAttribute("data-pinned")).toBe(false);
    expect(byTestId("g2").hasAttribute("data-lit")).toBe(false);
  });

  it("groups are isolated: the same key in another group never lights", async () => {
    const { byTestId, fire } = await mount((h) => [
      LinkGroup(h, {
        key: "left",
        view: (linkGroup) => LinkTarget(h, { linkGroup, linkKey: "shared" }).attr("data-testid", "left").children("left"),
      }),
      LinkGroup(h, {
        key: "right",
        view: (linkGroup) => LinkTarget(h, { linkGroup, linkKey: "shared" }).attr("data-testid", "right").children("right"),
      }),
    ]);
    await fire(() => fireEvent.pointerEnter(byTestId("left")));
    expect(byTestId("left").getAttribute("data-lit")).toBe("true");
    expect(byTestId("right").hasAttribute("data-lit")).toBe(false);
  });

  it("renders inert outside a LinkGroup (no crash, no wiring)", async () => {
    const view_ = await mountView((h) => LinkTarget(h, { linkGroup: null, linkKey: "alpha" }).attr("data-testid", "lone").children("standalone"));
    mounted = view_;
    const lone = view_.container.querySelector<HTMLElement>('[data-testid="lone"]')!;
    expect(lone.hasAttribute("data-link-key")).toBe(false);
    expect(lone.hasAttribute("tabindex")).toBe(false);
    fireEvent.pointerEnter(lone);
    fireEvent.click(lone);
    await view_.settle();
    expect(lone.hasAttribute("data-lit")).toBe(false);
    expect(lone.hasAttribute("data-pinned")).toBe(false);
  });
});
