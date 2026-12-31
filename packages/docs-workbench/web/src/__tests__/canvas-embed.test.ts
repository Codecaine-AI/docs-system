// The canvas embed in happy-dom. Mounts do not run here, so the canvas viewer
// itself (the React island), the viewer motion, the scroll lock, Escape
// closing and object clicks are covered by
// shared/_components/CanvasEmbed/index.browser.test.ts.
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { within } from "@testing-library/dom";
import { mountComponent, type Mounted } from "../../../../docs-viewer/src/effect-ui/testing/mount";
import { syntheticInteractiveCanvas } from "../shared/_components/CanvasEmbed/synthetic-canvas";
import {
  StandaloneCanvasEmbed,
  StandaloneCanvasEmbedEvents,
  type StandaloneCanvasEmbedProps,
} from "../shared/_components/CanvasEmbed";

let mounted: Mounted<StandaloneCanvasEmbedProps, StandaloneCanvasEmbedEvents> | undefined;
const mount = async (props: StandaloneCanvasEmbedProps) => {
  mounted = await mountComponent(StandaloneCanvasEmbed, props);
  return { ...mounted, view: within(document.body) };
};

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const sidecar = (canvas: unknown) =>
  Response.json({
    canvas_path: "guide/assets/canvases/flow.canvas.json",
    canvas_document_path: "docs/guide/assets/canvases/flow.canvas.json",
    content_hash: "hash",
    canvas,
  });

/** Answers every fetch with `respond`, records the URLs, and restores fetch after `run`. */
const withFetch = async (respond: () => Promise<Response> | Response, run: (requested: Array<string>) => Promise<void>) => {
  const requested: Array<string> = [];
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign((input: RequestInfo | URL) => {
      requested.push(String(input));
      return Promise.resolve(respond());
    }, { preconnect: globalThis.fetch.preconnect }),
  );
  try {
    await run(requested);
  } finally {
    fetchMock.mockRestore();
  }
};

/** Waits for the load Command and the render after it. */
const settleLoad = async (settle: () => Promise<void>) => {
  for (let i = 0; i < 5; i++) await settle();
};

describe("StandaloneCanvasEmbed central Studio canvases", () => {
  it("renders an honest unavailable card with a Studio root link", async () => {
    const { container, view } = await mount({
      id: "canvas-block",
      canvasId: "interaction-surfaces",
      view: "one-state-two-readers",
      title: "One state, two readers",
    });

    expect(view.getByText("One state, two readers")).toBeTruthy();
    expect(view.getByText("This board is in Canvas Studio. It has no local preview.")).toBeTruthy();
    expect(container.textContent).not.toContain("interaction-surfaces");
    const studioLink = view.getByRole("link", { name: "Open Canvas Studio" }) as HTMLAnchorElement;
    expect(studioLink.href).toBe("http://localhost:3999/");
    expect(studioLink.target).toBe("_blank");

    const card = container.querySelector('[data-docs-block-type="canvas"]');
    expect(card?.classList.contains("border-[color:var(--docs-canvas-border,var(--border))]")).toBe(true);
    expect(card?.getAttribute("data-source-id")).toBe("canvas-block");
    expect(card?.getAttribute("data-canvas-id")).toBe("interaction-surfaces");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(view.queryByRole("dialog")).toBeNull();
  });
});

describe("StandaloneCanvasEmbed loaded canvases", () => {
  it("loads a sidecar as the same inert, expandable preview", async () => {
    const pending = Promise.withResolvers<Response>();
    await withFetch(() => pending.promise, async (requested) => {
      const { container, view, settle } = await mount({
        id: "canvas-block",
        src: "guide/assets/canvases/flow.canvas.json",
        title: "Sidecar flow",
      });
      expect(view.getByText("Loading canvas...")).toBeTruthy();
      pending.resolve(sidecar(syntheticInteractiveCanvas));
      await settleLoad(settle);
      expect(view.getByRole("button", { name: "Open Sidecar flow in full-screen viewer" })).toBeTruthy();
      expect(requested).toEqual(["api/canvas?src=guide%2Fassets%2Fcanvases%2Fflow.canvas.json"]);
      expect(container.querySelector("[inert]")).toBeTruthy();
    });
  });

  it("shows the synthetic canvas after the same block stops referencing a sidecar", () =>
    withFetch(() => sidecar({ ...syntheticInteractiveCanvas, id: "old-sidecar", title: "Old sidecar" }), async () => {
      const { view, settle, setProps } = await mount({ id: "canvas-block", src: "guide/assets/canvases/flow.canvas.json" });
      await settleLoad(settle);
      expect(view.getByRole("button", { name: "Open Old sidecar in full-screen viewer" })).toBeTruthy();

      await setProps({ id: "canvas-block", canvasId: "synthetic" });
      view.getByRole("button", { name: /in full-screen viewer/ }).click();
      await settle();

      expect(view.getByRole("dialog").getAttribute("aria-label")).toBe("Synthetic Interview Flow canvas viewer");
    }));

  it("keeps the synthetic preview when the previous sidecar responds late", async () => {
    const pending = Promise.withResolvers<Response>();
    await withFetch(() => pending.promise, async () => {
      const { view, settle, setProps } = await mount({ id: "canvas-block", src: "guide/assets/canvases/flow.canvas.json" });
      expect(view.getByText("Loading canvas...")).toBeTruthy();

      await setProps({ id: "canvas-block", canvasId: "synthetic" });
      pending.resolve(sidecar({ ...syntheticInteractiveCanvas, id: "late-sidecar", title: "Late sidecar" }));
      await settleLoad(settle);

      expect(view.queryByRole("button", { name: "Open Late sidecar in full-screen viewer" })).toBeNull();
      expect(view.getByRole("button", { name: "Open Synthetic Interview Flow in full-screen viewer" })).toBeTruthy();
    });
  });

  it("keeps the existing canvas validation error state", () =>
    withFetch(() => sidecar({ schemaVersion: 1, id: "bad" }), async () => {
      const { view, settle } = await mount({ id: "canvas-block", src: "guide/assets/canvases/bad.canvas.json" });
      await settleLoad(settle);
      expect(view.getByText("Canvas failed to load")).toBeTruthy();
    }));

  it("renders an inert synthetic preview that opens the in-page full-screen viewer", async () => {
    const { container, view, settle } = await mount({
      id: "canvas-block",
      canvasId: "synthetic",
      view: "input-context",
      title: "Interview inputs",
    });

    const inertPreview = container.querySelector("[inert]");
    expect(inertPreview).toBeTruthy();
    expect(inertPreview?.classList.contains("pointer-events-none")).toBe(true);
    expect(inertPreview?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("iframe")).toBeNull();
    expect(view.queryByText("Interactive Canvas")).toBeNull();
    // The embed supplies the single rounded border around the viewer, and
    // every frame value rides a style-rail token (theme-folders.ts "canvas")
    // with the stock value as its fallback.
    const previewFrame = inertPreview?.querySelector("[data-canvas-frame]") as HTMLElement | null;
    expect(previewFrame?.getAttribute("data-canvas-frame")).toBe("true");
    expect(previewFrame?.hasAttribute("data-visual-surface")).toBe(true);
    expect(previewFrame?.style.aspectRatio).toBe("1240 / 760");
    for (const frameClass of [
      "rounded-[var(--docs-canvas-radius,var(--radius,2px))]",
      "border-[length:var(--docs-canvas-border-width,1px)]",
      "border-[color:var(--docs-canvas-border,var(--border))]",
      "bg-[color:var(--docs-canvas-bg,transparent)]",
      "p-[var(--docs-canvas-padding,0px)]",
    ]) {
      expect([frameClass, previewFrame?.classList.contains(frameClass)]).toEqual([frameClass, true]);
    }

    view.getByRole("button", { name: "Open Interview inputs in full-screen viewer" }).click();
    await settle();
    const dialog = view.getByRole("dialog", { name: "Interview inputs canvas viewer" });
    // The dialog's own header is the only framing.
    expect(within(dialog).queryByText("Canvas viewer")).toBeNull();
    expect(within(dialog).getByText("Interview inputs")).toBeTruthy();
    expect(within(dialog).queryByText("Interactive Canvas")).toBeNull();
    expect(dialog.getAttribute("data-docs-viewer")).toBe("");
    expect(dialog.querySelector("[data-visual-surface]")).toBeTruthy();
    expect(dialog.querySelector("header")?.closest("[data-visual-surface]")).toBeNull();
    // A sibling of the preview, not inside it.
    expect(dialog.previousElementSibling?.getAttribute("data-docs-block-type")).toBe("canvas");
    expect(within(dialog).getByRole("button", { name: "Close canvas viewer" })).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("keeps the inline viewer interactive for annotation targeting", async () => {
    const { container, view, settle } = await mount({ id: "canvas-block", canvasId: "synthetic", selectable: true });

    expect(container.querySelector("[inert]")).toBeNull();
    expect(container.querySelector("[data-canvas-frame]")?.parentElement?.getAttribute("data-docs-block-type")).toBe("canvas");
    expect(view.queryByText("Interactive Canvas")).toBeNull();
    expect(view.queryByRole("button", { name: "Open Synthetic Interview Flow in full-screen viewer" })).toBeNull();
    expect(view.queryByRole("dialog")).toBeNull();

    view.getByRole("button", { name: "Open canvas viewer for Synthetic Interview Flow" }).click();
    await settle();
    expect(view.getByRole("dialog", { name: "Synthetic Interview Flow canvas viewer" })).toBeTruthy();
  });

  it("uses a canvas fallback instead of the board id when both titles are empty", async () => {
    const { view } = await mount({
      id: "canvas-block", title: "  ", initialDocument: { ...syntheticInteractiveCanvas, title: "", id: "internal-42" },
    });
    expect(view.getByRole("button", { name: "Open Canvas in full-screen viewer" })).toBeTruthy();
  });

  it("deep-links sidecar authoring actions into Studio's editor", () =>
    withFetch(() => sidecar(syntheticInteractiveCanvas), async () => {
      const expectedHref = `http://localhost:3999/?src=guide%2Fassets%2Fcanvases%2Fflow.canvas.json&server=${encodeURIComponent(window.location.origin)}`;
      const { view, settle } = await mount({
        id: "canvas-block",
        src: "guide/assets/canvases/flow.canvas.json",
        title: "Sidecar flow",
        showEditAction: true,
      });
      await settleLoad(settle);
      const inlineEdit = view.getByRole("link", { name: "Edit in Canvas" }) as HTMLAnchorElement;
      expect(inlineEdit.href).toBe(expectedHref);
      expect(inlineEdit.target).toBe("_blank");

      view.getByRole("button", { name: "Open Sidecar flow in full-screen viewer" }).click();
      await settle();
      const editLinks = view.getAllByRole("link", { name: "Edit in Canvas" }) as Array<HTMLAnchorElement>;
      expect(editLinks).toHaveLength(2);
      for (const link of editLinks) expect(link.href).toBe(expectedHref);
    }));

  it("links authoring actions to the Canvas Studio root", async () => {
    const { view, settle } = await mount({ id: "canvas-block", canvasId: "synthetic", showEditAction: true });

    const inlineEdit = view.getByRole("link", { name: "Edit in Canvas" }) as HTMLAnchorElement;
    expect(inlineEdit.href).toBe("http://localhost:3999/");
    expect(new URL(inlineEdit.href).searchParams.has("server")).toBe(false);
    expect(inlineEdit.target).toBe("_blank");
    expect(view.queryByRole("dialog")).toBeNull();

    view.getByRole("button", { name: "Open Synthetic Interview Flow in full-screen viewer" }).click();
    await settle();
    const editLinks = view.getAllByRole("link", { name: "Edit in Canvas" }) as Array<HTMLAnchorElement>;
    expect(editLinks).toHaveLength(2);
    for (const link of editLinks) {
      expect(link.href).toBe("http://localhost:3999/");
      expect(link.href).not.toContain("/canvas/");
    }
  });

  it("opens at once for a static host and grows out of its preview", async () => {
    const source = document.createElement("button");
    document.body.append(source);
    try {
      const { view, emitted } = await mount({
        id: "canvas-block",
        initialDocument: syntheticInteractiveCanvas,
        initiallyOpen: true,
        expansionSource: source,
        title: "Published",
      });
      expect(view.getByRole("dialog", { name: "Published canvas viewer" })).toBeTruthy();
      expect(emitted).toEqual([]);
    } finally {
      source.remove();
    }
  });
});
