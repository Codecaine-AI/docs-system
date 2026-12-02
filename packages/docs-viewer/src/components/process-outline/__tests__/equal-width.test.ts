import { afterEach, describe, expect, it } from "bun:test";
import { parseProcessOutline } from "@codecaine-ai/docs-model";
import type { Html } from "@effect/ui/html";
import { mountView } from "../../../effect-ui/testing/mount";
import type { DocView } from "../../../effect-ui/view";
import { ProcessOutlineDocsBlock } from "../ProcessOutlineDocsBlock";
import { equalizeProcessOutlineWidths } from "../equal-width";

const mounted: Array<{ unmount: () => Promise<void> }> = [];
afterEach(async () => {
  for (const mount of mounted.splice(0)) await mount.unmount();
});

/** Mounts the page's blocks in the test document. */
async function render(view: (h: Html.H<never>) => DocView<never>) {
  const mount = await mountView(view);
  mounted.push(mount);
}

/** happy-dom has no layout: give each outline a natural width keyed by its source id. */
function stubWidths(widths: Record<string, number>): void {
  for (const section of document.querySelectorAll('[data-docs-block-type="process-outline"]')) {
    const outline = section.querySelector<HTMLElement>(".docs-process-outline")!;
    const natural = widths[section.getAttribute("data-source-id") ?? ""] ?? 0;
    outline.getBoundingClientRect = () => {
      const width = outline.style.width ? Number.parseFloat(outline.style.width) : natural;
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    };
  }
}

const steps = parseProcessOutline("Run\n  -> Step");
const block = (id: string) => <M>(h: Html.H<M>) =>
  h.div.key(id).class("lane").children(ProcessOutlineDocsBlock(h, { id, steps }));

describe("equalizeProcessOutlineWidths", async () => {
  it.each([
    ["gives a run of adjacent outlines the widest natural width of the run", async () => {
      await render((h) => h.main.children(block("a")(h), block("b")(h), block("c")(h)));
      stubWidths({ a: 300, b: 480, c: 260 });
      equalizeProcessOutlineWidths();

      const widths = [...document.querySelectorAll<HTMLElement>(".docs-process-outline")].map((o) => o.style.width);
      expect(widths).toEqual(["480px", "480px", "480px"]);
    }],
    ["breaks the run at any other block and leaves a lone outline to size itself", async () => {
      await render((h) => h.main.children(block("a")(h), block("b")(h), h.p.children("prose between runs"), block("c")(h)));
      stubWidths({ a: 300, b: 480, c: 260 });
      equalizeProcessOutlineWidths();

      const widths = [...document.querySelectorAll<HTMLElement>(".docs-process-outline")].map((o) => o.style.width);
      expect(widths).toEqual(["480px", "480px", ""]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("re-measures from natural widths, so a run shrinks when its widest outline narrows", async () => {
    await render((h) => h.main.children(block("a")(h), block("b")(h)));
    stubWidths({ a: 300, b: 480 });
    equalizeProcessOutlineWidths();
    stubWidths({ a: 300, b: 320 });
    equalizeProcessOutlineWidths();

    const widths = [...document.querySelectorAll<HTMLElement>(".docs-process-outline")].map((o) => o.style.width);
    expect(widths).toEqual(["320px", "320px"]);
  });
});
