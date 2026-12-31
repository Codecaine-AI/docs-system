// The chart block as a live tree draws it, mounted in happy-dom through its descriptor: the
// tooltip on hover and focus, and the legend that hides and shows a series.
// docs-publish PublishedArticle.scene.test.ts covers the static markup.
import { afterEach, describe, expect, test } from "bun:test";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import { mountView, type Mounted } from "../../effect-ui/testing/mount";
import type { DocBlockRenderContext } from "../../render/block-registry";
import { descriptors } from "./descriptor";

const mounts: Array<Mounted<unknown, unknown>> = [];
afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
});

const ctx: DocBlockRenderContext = { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null, interactiveCharts: true };

const block: DocBlock = {
  id: "c1",
  type: "chart",
  props: {
    chartType: "bar",
    title: "Build time",
    summary: "Link is slowest.",
    source: "Build logs",
    data: {
      categories: ["Compile", "Link"],
      series: [
        { name: "Mac", values: [12, 30] },
        { name: "Linux", values: [9, 21] },
      ],
    },
  },
  children: [],
};

const mount = async (context: DocBlockRenderContext = ctx, chart: DocBlock = block) => {
  const mounted = await mountView((h) => descriptors[0]!.render(h, chart, context));
  mounts.push(mounted as Mounted<unknown, unknown>);
  // The wide layout's marks: happy-dom applies no container query, so both layouts are in the tree.
  const plot = mounted.container.querySelector<HTMLElement>('[data-chart-plot][data-layout="wide"]')!;
  const mark = (series: string, id: string) =>
    plot.querySelector<SVGElement>(`.docs-chart-mark[data-series="${series}"][data-id="${id}"]`)!;
  const visibleMarks = (series: string) =>
    Array.from(plot.querySelectorAll(`.docs-chart-mark[data-series="${series}"]`)).filter((node) => !node.hasAttribute("data-chart-hidden")).length;
  const entry = (series: string) => mounted.container.querySelector<HTMLButtonElement>(`[data-chart-legend-entry][data-series="${series}"]`)!;
  return { mounted, plot, mark, visibleMarks, entry };
};

describe("chart block, live", () => {
  test("only the two responsive plots are visual surfaces", async () => {
    const { mounted } = await mount();
    const surfaces = mounted.container.querySelectorAll("[data-visual-surface]");
    expect(surfaces).toHaveLength(2);
    for (const surface of surfaces) {
      expect(surface.matches("[data-chart-plot]")).toBe(true);
      expect(surface.querySelector("svg")).not.toBeNull();
    }
    for (const part of ["title", "summary", "legend", "source"]) {
      expect(mounted.container.querySelector(`[data-chart-${part}]`)?.closest("[data-visual-surface]")).toBeNull();
    }
  });

  test("scene: a browser mount without interactiveCharts, as the static publish script runs it, stays static", async () => {
    const { mounted, mark, entry } = await mount({ ...ctx, interactiveCharts: undefined });
    await mounted.settle();
    expect(mark("Mac", "Link").hasAttribute("tabindex")).toBe(false);
    expect(mounted.container.querySelector("[data-chart-live]")).toBeNull();
    expect(entry("Mac")).toBeNull();
  });

  test("scene: focus and hover on a mark show its label and value, and blur, leave and Escape hide it", async () => {
    const { mounted, plot, mark } = await mount();
    expect(mark("Mac", "Link").getAttribute("tabindex")).toBe("0");

    mark("Mac", "Link").dispatchEvent(new FocusEvent("focus"));
    await mounted.settle();
    expect(plot.querySelector("[data-chart-tip-label]")?.textContent).toBe("Link");
    expect(plot.querySelector("[data-chart-tip-value]")?.textContent).toBe("Mac, 30");

    mark("Mac", "Link").dispatchEvent(new FocusEvent("blur"));
    await mounted.settle();
    expect(plot.querySelector("[data-chart-tip]")).toBeNull();

    mark("Linux", "Compile").dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    await mounted.settle();
    expect(plot.querySelector("[data-chart-tip-value]")?.textContent).toBe("Linux, 9");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await mounted.settle();
    expect(plot.querySelector("[data-chart-tip]")).toBeNull();

    mark("Linux", "Compile").dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    await mounted.settle();
    mark("Linux", "Compile").dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    await mounted.settle();
    expect(plot.querySelector("[data-chart-tip]")).toBeNull();
  });

  test("scene: a legend click hides that series' marks, a second shows them, and the last visible series stays", async () => {
    const { mounted, visibleMarks, entry } = await mount();
    expect(entry("Mac").getAttribute("aria-pressed")).toBe("true");

    entry("Mac").click();
    await mounted.settle();
    expect(entry("Mac").getAttribute("aria-pressed")).toBe("false");
    expect([visibleMarks("Mac"), visibleMarks("Linux")]).toEqual([0, 2]);

    // Linux is the only visible series now: its click does nothing.
    entry("Linux").click();
    await mounted.settle();
    expect(entry("Linux").getAttribute("aria-pressed")).toBe("true");
    expect(visibleMarks("Linux")).toBe(2);

    entry("Mac").click();
    await mounted.settle();
    expect(entry("Mac").getAttribute("aria-pressed")).toBe("true");
    expect(visibleMarks("Mac")).toBe(2);
  });

  test("scene: hiding the focal series hides its value labels too", async () => {
    const focal: DocBlock = { ...block, props: { ...block.props, focal: "Mac" } };
    const { mounted, entry } = await mount(ctx, focal);
    const labels = () =>
      Array.from(mounted.container.querySelectorAll('[data-chart-plot][data-layout="wide"] .docs-chart-value-labels text[data-series="Mac"]'));
    expect(labels().length).toBe(2);
    entry("Mac").click();
    await mounted.settle();
    expect(labels().filter((label) => !label.hasAttribute("data-chart-hidden"))).toEqual([]);
  });

  test("scene: an edit that removes the series left visible shows the rest, not a blank chart", async () => {
    const { mounted, entry } = await mount();
    entry("Mac").click();
    await mounted.settle();
    const macOnly: DocBlock = {
      ...block,
      props: { ...block.props, data: { categories: ["Compile", "Link"], series: [{ name: "Mac", values: [12, 30] }] } },
    };
    await mounted.setProps({ view: (h) => descriptors[0]!.render(h, macOnly, ctx) });
    const shown = Array.from(mounted.container.querySelectorAll('[data-chart-plot][data-layout="wide"] .docs-chart-mark')).filter(
      (mark) => !mark.hasAttribute("data-chart-hidden"),
    );
    expect(shown.length).toBe(2);
  });
});
