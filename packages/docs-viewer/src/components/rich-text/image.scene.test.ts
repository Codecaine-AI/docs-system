// The image block as the read renderer draws it, mounted in happy-dom: the
// head's Expand button carries what a static page's viewer reads, and the
// figure says whether the source is a vector. image-viewer.browser.test.ts
// covers the viewer the block opens.
import { afterEach, describe, expect, test } from "bun:test";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import { mountView, type Mounted } from "../../effect-ui/testing/mount";
import type { DocBlockRenderContext } from "../../render/block-registry";
import { imageDescriptor } from "./image";

const mounts: Array<Mounted<unknown, unknown>> = [];
afterEach(async () => {
  for (const mounted of mounts.splice(0)) await mounted.unmount();
});

const ctx: DocBlockRenderContext = {
  renderText: () => null,
  renderChildren: () => null,
  renderMarkdown: () => null,
  resolveAssetSrc: (src) => `/assets?path=${src}`,
};

const render = async (props: Record<string, unknown>) => {
  const block: DocBlock = { id: "img", type: "image", props, children: [] };
  const mounted = await mountView((h) => imageDescriptor.render(h, block, ctx));
  mounts.push(mounted as Mounted<unknown, unknown>);
  return mounted.container;
};

describe("image block", () => {
  test("scene: the Expand button names the resolved image for a static page's viewer, titled by the caption", async () => {
    const container = await render({ src: "./assets/images/map.png", caption: "The map" });
    const expand = container.querySelector<HTMLElement>("[data-docs-image-expand]")!;
    expect(expand.dataset).toMatchObject({ src: "/assets?path=./assets/images/map.png", alt: "The map", title: "The map" });
    expect(expand.getAttribute("aria-label")).toBe("Open The map in full-screen viewer");
    expect(container.querySelector("figure")!.getAttribute("data-src-kind")).toBe("raster");
  });

  test("scene: the alt names an image with no caption, and an svg source is marked as a vector", async () => {
    const container = await render({ src: "./assets/images/flow.svg", alt: "Flow chart" });
    const expand = container.querySelector<HTMLElement>("[data-docs-image-expand]")!;
    expect(expand.dataset["title"]).toBe("Flow chart");
    expect(container.querySelector("figure")!.getAttribute("data-src-kind")).toBe("svg");
  });

  test("scene: a block with no src shows the missing note and no viewer button", async () => {
    const container = await render({});
    expect(container.textContent).toContain("Image block is missing a src.");
    expect(container.querySelector("[data-docs-image-expand]")).toBeNull();
  });
});
