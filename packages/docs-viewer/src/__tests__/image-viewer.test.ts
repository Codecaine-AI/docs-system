import { afterEach, describe, expect, it } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { ExpandableImage } from "../components/rich-text/image-viewer";
import { componentHtml, mountComponent } from "../effect-ui/testing/mount";
import { descriptors } from "../components/rich-text/descriptors";
import { makeDocBlockRenderer } from "../render/doc-block-view";

// The read renderer over the rich-text blocks: the same renderer DocBlockRenderer binds to the whole registry.
const DocBlockRenderer = makeDocBlockRenderer((type) => descriptors.find((descriptor) => descriptor.type === type) ?? null);

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
});

/** Waits for the renders, mounts and close motion that a step started. */
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const dialogNamed = (name: string) => document.querySelector<HTMLDialogElement>(`dialog[aria-label="${name}"]`);

describe("ExpandableImage", () => {
  it("renders a trigger that carries what the published page needs to open the viewer", async () => {
    const html = await componentHtml(ExpandableImage, { src: "/a.png", alt: "Diagram", title: "Overview" });
    expect(html).toContain('data-docs-image-expand=""');
    expect(html).toContain('data-src="/a.png"');
    expect(html).toContain('data-title="Overview"');
    expect(html).not.toContain("<dialog");
  });

  it("opens a full-screen viewer sized to the image's natural pixels and closes back to the preview", async () => {
    const mounted = await mountComponent(ExpandableImage, { src: "/a.png", alt: "Diagram", title: "Overview" });
    unmount = mounted.unmount;
    const trigger = mounted.container.querySelector<HTMLButtonElement>('button[aria-label="Open Overview in full-screen viewer"]')!;
    trigger.click();
    await flush();

    const dialog = dialogNamed("Overview image viewer")!;
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain("Overview");
    const expanded = document.querySelector<HTMLImageElement>(".docs-image-expanded")!;
    expect(expanded.getAttribute("src")).toBe("/a.png");
    expect(dialog.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
    expect(expanded.hasAttribute("data-visual-surface")).toBe(true);
    Object.defineProperty(expanded, "naturalWidth", { value: 1600 });
    Object.defineProperty(expanded, "naturalHeight", { value: 900 });
    expanded.dispatchEvent(new Event("load"));
    await flush();
    expect(expanded.style.width).toBe("1600px");
    expect(expanded.style.height).toBe("900px");
    expect(expanded.style.transform).toMatch(/translate\(.+\) scale\(.+\)/);

    document.querySelector<HTMLButtonElement>('button[aria-label="Close image viewer"]')!.click();
    await flush();
    expect(document.querySelector(".docs-image-dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("zooms with its controls and the keyboard, and Fit returns to 100%", async () => {
    const mounted = await mountComponent(ExpandableImage, { src: "/a.png", alt: "Diagram", title: "Overview" });
    unmount = mounted.unmount;
    mounted.container.querySelector<HTMLButtonElement>("button.docs-image-expand-trigger")!.click();
    await flush();
    const level = () => document.querySelector('output[aria-label="Zoom level"]')?.textContent;
    expect(level()).toBe("100%");
    document.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click();
    await flush();
    expect(level()).toBe("125%");
    const viewport = document.querySelector<HTMLElement>(".docs-image-viewport")!;
    const key = new KeyboardEvent("keydown", { key: "-", bubbles: true, cancelable: true });
    viewport.dispatchEvent(key);
    await flush();
    expect(level()).toBe("100%");
    expect(key.defaultPrevented).toBe(true);
    viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await flush();
    const image = document.querySelector<HTMLElement>(".docs-image-expanded")!;
    expect(image.style.transform).toStartWith("translate(48px, 0px)");
    [...document.querySelectorAll("button")].find((button) => button.textContent === "Fit")!.click();
    await flush();
    expect(image.style.transform).toStartWith("translate(0px, 0px)");
    expect(level()).toBe("100%");
  });

  it("closes on Escape from anywhere on the page, since the viewer is not modal", async () => {
    const mounted = await mountComponent(ExpandableImage, { src: "/a.png", alt: "Diagram", title: "Overview" });
    unmount = mounted.unmount;
    mounted.container.querySelector<HTMLButtonElement>('button[aria-label="Open Overview in full-screen viewer"]')!.click();
    await flush();
    expect(document.querySelector("[data-docs-viewer]")).toBeTruthy();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(document.querySelector(".docs-image-dialog")).toBeNull();
    expect(document.querySelector("[data-docs-viewer]")).toBeNull();
  });
});

describe("image block", () => {
  it("shows the caption below one picture button without a strip or filename", async () => {
    const document = {
      id: "doc",
      version: 1,
      title: "Image",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["image"] },
        image: {
          id: "image",
          type: "image",
          props: { src: "assets/images/checkout-flow.png", alt: "Checkout flow diagram", caption: "Checkout flow" },
          children: [],
        },
      },
    } as unknown as DocDocument;

    const mounted = await mountComponent(DocBlockRenderer, { document, bundlePath: "docs/x" });
    unmount = mounted.unmount;
    const figure = mounted.container.querySelector<HTMLElement>('figure[data-block-id="image"]')!;
    expect(figure).not.toBeNull();
    expect(figure.textContent).toBe("Checkout flow");
    expect(figure.querySelectorAll("[data-visual-surface]")).toHaveLength(1);
    expect(figure.querySelector("img[data-visual-surface]")).not.toBeNull();
    expect(figure.querySelector("[data-media-head], [data-media-tile]")).toBeNull();
    expect(figure.querySelectorAll("[data-docs-image-expand]")).toHaveLength(1);
    const expand = figure.querySelector<HTMLButtonElement>("button[data-docs-image-expand]")!;
    expect(expand.getAttribute("aria-label")).toBe("Open Checkout flow in full-screen viewer");
    expect(expand.querySelector('img[alt="Checkout flow diagram"]')).not.toBeNull();
    expect(expand.querySelector('.docs-image-expand-hint[aria-hidden="true"]')).not.toBeNull();
    expect(figure.querySelector(".docs-media-panel + figcaption")?.textContent).toBe("Checkout flow");
  });

  it("marks only the Markdown and nested block images inside a callout", async () => {
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "doc",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["note"] },
        note: {
          id: "note", type: "callout", props: { title: "Compare" }, children: ["image"],
          text: [{ insert: "Before ![First](/before.png) and after" }],
        },
        image: { id: "image", type: "image", props: { src: "/after.png", caption: "Second" }, children: [] },
      },
    };
    const mounted = await mountComponent(DocBlockRenderer, { document: doc });
    unmount = mounted.unmount;
    const body = mounted.container.querySelector("[data-callout-body]")!;
    expect(body.querySelector("p img[data-visual-surface]")).not.toBeNull();
    expect(body.querySelector("figure img[data-visual-surface]")).not.toBeNull();
    expect(mounted.container.querySelectorAll("[data-visual-surface]")).toHaveLength(2);
  });

  it("returns focus to the picture when Escape closes the viewer", async () => {
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "doc",
      root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["image"] },
        image: { id: "image", type: "image", props: { src: "/overview.png", alt: "Overview" }, children: [] },
      },
    };
    const mounted = await mountComponent(DocBlockRenderer, { document: doc });
    unmount = mounted.unmount;
    const opener = mounted.container.querySelector<HTMLButtonElement>('button[aria-label="Open Overview in full-screen viewer"]')!;
    opener.focus();
    opener.querySelector("img")!.click();
    await flush();
    document.querySelector<HTMLButtonElement>('button[aria-label="Close image viewer"]')!.focus();
    expect(dialogNamed("Overview image viewer")).toBeTruthy();

    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();

    expect(dialogNamed("Overview image viewer")).toBeNull();
    expect(document.activeElement === opener).toBe(true);
  });
});
