import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { activeBackend, useTableBackend } from "@codecaine-ai/text-measure";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import { syntheticInteractiveCanvas } from "../shared/_components/CanvasEmbed/synthetic-canvas";

import { StandaloneCanvasEmbed } from "../shared/_components/CanvasEmbed";

afterEach(() => {
  document.body.style.overflow = "";
  cleanup();
});

describe("StandaloneCanvasEmbed central Studio canvases", () => {
  it("renders an honest unavailable card with a Studio root link", () => {
    const { container, getByRole, getByText, queryByRole } = render(
      <StandaloneCanvasEmbed
        id="canvas-block"
        canvasId="interaction-surfaces"
        view="one-state-two-readers"
        title="One state, two readers"
      />,
    );

    expect(getByText("One state, two readers")).toBeTruthy();
    expect(
      getByText(
        'This block references central board "interaction-surfaces", which isn\'t stored in this docs repo — canvas embeds render from .canvas.json sidecars in the docs tree.',
      ),
    ).toBeTruthy();
    const studioLink = getByRole("link", { name: "Open Canvas Studio" }) as HTMLAnchorElement;
    expect(studioLink.href).toBe("http://localhost:3999/");
    expect(studioLink.target).toBe("_blank");

    const card = container.querySelector('[data-docs-block-type="canvas"]');
    expect(card?.classList.contains("border-[color:var(--docs-canvas-border,var(--border))]")).toBe(true);
    expect(card?.getAttribute("data-source-id")).toBe("canvas-block");
    expect(card?.getAttribute("data-canvas-id")).toBe("interaction-surfaces");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(queryByRole("dialog")).toBeNull();
  });
});

describe("StandaloneCanvasEmbed loaded canvases", () => {
  it("loads a sidecar as the same inert, expandable preview", async () => {
    const originalFetch = globalThis.fetch;
    const requested: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response(
        JSON.stringify({
          canvas_path: "guide/assets/canvases/flow.canvas.json",
          canvas_document_path: "docs/guide/assets/canvases/flow.canvas.json",
          content_hash: "hash",
          canvas: syntheticInteractiveCanvas,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const { container, findByRole, getByText } = render(
        <StandaloneCanvasEmbed
          id="canvas-block"
          src="guide/assets/canvases/flow.canvas.json"
          title="Sidecar flow"
        />,
      );

      expect(getByText("Loading canvas...")).toBeTruthy();
      await findByRole("button", { name: "Open Sidecar flow in full-screen viewer" });
      expect(requested).toEqual([
        "api/canvas?src=guide%2Fassets%2Fcanvases%2Fflow.canvas.json",
      ]);
      expect(container.querySelector("[inert]")).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("shows the synthetic canvas after the same block stops referencing a sidecar", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(async () => Response.json({
      canvas_path: "guide/assets/canvases/flow.canvas.json",
      canvas_document_path: "docs/guide/assets/canvases/flow.canvas.json",
      content_hash: "hash",
      canvas: { ...syntheticInteractiveCanvas, id: "old-sidecar", title: "Old sidecar" },
    }), { preconnect: originalFetch.preconnect });

    try {
      const { findByRole, getByRole, rerender } = render(
        <StandaloneCanvasEmbed id="canvas-block" src="guide/assets/canvases/flow.canvas.json" />,
      );
      await findByRole("button", { name: "Open Old sidecar in full-screen viewer" });

      rerender(<StandaloneCanvasEmbed id="canvas-block" canvasId="synthetic" />);
      fireEvent.click(getByRole("button", { name: /in full-screen viewer/ }));

      expect(getByRole("dialog").getAttribute("aria-label")).toBe("Synthetic Interview Flow canvas viewer");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("keeps the synthetic preview when the previous sidecar responds late", async () => {
    const pending = Promise.withResolvers<Response>();
    const fetchMock = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => pending.promise, { preconnect: globalThis.fetch.preconnect }),
    );

    try {
      const { getByRole, getByText, queryByRole, rerender } = render(
        <StandaloneCanvasEmbed id="canvas-block" src="guide/assets/canvases/flow.canvas.json" />,
      );
      expect(getByText("Loading canvas...")).toBeTruthy();

      rerender(<StandaloneCanvasEmbed id="canvas-block" canvasId="synthetic" />);
      await act(async () => {
        pending.resolve(Response.json({
          canvas_path: "guide/assets/canvases/flow.canvas.json",
          canvas_document_path: "docs/guide/assets/canvases/flow.canvas.json",
          content_hash: "hash",
          canvas: { ...syntheticInteractiveCanvas, id: "late-sidecar", title: "Late sidecar" },
        }));
      });

      expect(queryByRole("button", { name: "Open Late sidecar in full-screen viewer" }) === null).toBe(true);
      expect(getByRole("button", { name: "Open Synthetic Interview Flow in full-screen viewer" })).toBeTruthy();
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("keeps the existing canvas validation error state", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          canvas_path: "guide/assets/canvases/bad.canvas.json",
          canvas_document_path: "docs/guide/assets/canvases/bad.canvas.json",
          content_hash: "hash",
          canvas: { schemaVersion: 1, id: "bad" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    try {
      const { findByText } = render(
        <StandaloneCanvasEmbed
          id="canvas-block"
          src="guide/assets/canvases/bad.canvas.json"
        />,
      );
      expect(await findByText("Canvas failed to load")).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("renders an inert synthetic preview and an in-app full-screen viewer", () => {
    document.body.style.overflow = "clip";
    const { container, getByRole, queryByRole, queryByText } = render(
      <StandaloneCanvasEmbed
        id="canvas-block"
        canvasId="synthetic"
        view="input-context"
        title="Interview inputs"
      />,
    );

    const inertPreview = container.querySelector("[inert]");
    expect(inertPreview).toBeTruthy();
    expect(inertPreview?.classList.contains("pointer-events-none")).toBe(true);
    expect(inertPreview?.getAttribute("aria-hidden")).toBe("true");
    expect(queryByRole("button", { name: /User brief/i })).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();

    // Inline render is the bare static viewer — just the diagram, no header,
    // no badges, no zoom controls.
    expect(queryByText("Interactive Canvas")).toBeNull();
    const inlineViewerSection = inertPreview?.querySelector('[data-mdx-block="Canvas"]');
    expect(inlineViewerSection).toBeTruthy();
    expect(inlineViewerSection?.getAttribute("data-canvas-viewer-interactive")).toBeNull();
    expect(inertPreview?.querySelector("[data-canvas-viewer-controls]")).toBeNull();
    // The embed supplies the single rounded border around the viewer, and
    // every frame value rides a style-rail token (theme-folders.ts "canvas")
    // with the stock value as its fallback.
    const previewFrame = inlineViewerSection?.parentElement;
    expect(previewFrame?.getAttribute("data-canvas-frame")).toBe("true");
    for (const frameClass of [
      "rounded-[var(--docs-canvas-radius,var(--radius,2px))]",
      "border-[length:var(--docs-canvas-border-width,1px)]",
      "border-[color:var(--docs-canvas-border,var(--border))]",
      "bg-[color:var(--docs-canvas-bg,transparent)]",
      "p-[var(--docs-canvas-padding,0px)]",
    ]) {
      expect([frameClass, previewFrame?.classList.contains(frameClass)]).toEqual([frameClass, true]);
    }

    fireEvent.click(
      getByRole("button", { name: "Open Interview inputs in full-screen viewer" }),
    );
    const dialog = getByRole("dialog", { name: "Interview inputs canvas viewer" });
    // The dialog's own header is the only framing — the viewer inside is the
    // bare interactive surface with pan/zoom (zoom controls overlay).
    expect(within(dialog).getByText("Canvas viewer")).toBeTruthy();
    expect(within(dialog).queryByText("Interactive Canvas")).toBeNull();
    expect(
      dialog.querySelector('[data-canvas-viewer-interactive="true"]'),
    ).toBeTruthy();
    expect(dialog.querySelector("[data-canvas-viewer-controls]")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /User brief/i })).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.querySelector("iframe")).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("clip");

    fireEvent.click(getByRole("button", { name: "Open canvas viewer" }));
    expect(getByRole("dialog", { name: "Interview inputs canvas viewer" })).toBeTruthy();
  });

  it("keeps the inline viewer interactive for annotation targeting", () => {
    const selected: string[] = [];
    const { container, getByRole, queryByRole, queryByText } = render(
      <StandaloneCanvasEmbed
        id="canvas-block"
        canvasId="synthetic"
        onObjectSelect={(objectId) => selected.push(objectId)}
      />,
    );

    expect(container.querySelector("[inert]")).toBeNull();
    // Annotation targeting stays the bare static viewer — no framing, no
    // interactive pan/zoom — with object clicks live.
    expect(queryByText("Interactive Canvas")).toBeNull();
    expect(container.querySelector('[data-canvas-viewer-interactive="true"]')).toBeNull();
    expect(container.querySelector("[data-canvas-viewer-controls]")).toBeNull();
    expect(
      queryByRole("button", {
        name: "Open Synthetic Interview Flow in full-screen viewer",
      }),
    ).toBeNull();

    fireEvent.click(getByRole("button", { name: /User brief/i }));
    expect(selected).toEqual(["user-brief"]);
    expect(queryByRole("dialog")).toBeNull();

    fireEvent.click(getByRole("button", { name: "Open canvas viewer" }));
    expect(
      getByRole("dialog", { name: "Synthetic Interview Flow canvas viewer" }),
    ).toBeTruthy();
  });

  it.each([
    ["deep-links sidecar authoring actions into Studio's editor", async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            canvas_path: "guide/assets/canvases/flow.canvas.json",
            canvas_document_path: "docs/guide/assets/canvases/flow.canvas.json",
            content_hash: "hash",
            canvas: syntheticInteractiveCanvas,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as unknown as typeof fetch;

      const expectedHref = `http://localhost:3999/?src=guide%2Fassets%2Fcanvases%2Fflow.canvas.json&server=${encodeURIComponent(window.location.origin)}`;
      try {
        const { findByRole, getAllByRole, getByRole } = render(
          <StandaloneCanvasEmbed
            id="canvas-block"
            src="guide/assets/canvases/flow.canvas.json"
            title="Sidecar flow"
            showEditAction
          />,
        );

        await findByRole("button", { name: "Open Sidecar flow in full-screen viewer" });
        const inlineEdit = getByRole("link", { name: "Edit in Canvas" }) as HTMLAnchorElement;
        expect(inlineEdit.href).toBe(expectedHref);
        expect(inlineEdit.target).toBe("_blank");

        fireEvent.click(
          getByRole("button", { name: "Open Sidecar flow in full-screen viewer" }),
        );
        const editLinks = getAllByRole("link", { name: "Edit in Canvas" }) as HTMLAnchorElement[];
        expect(editLinks).toHaveLength(2);
        for (const link of editLinks) {
          expect(link.href).toBe(expectedHref);
        }
      } finally {
        globalThis.fetch = originalFetch;
      }
    }],
    ["links authoring actions to the Canvas Studio root", () => {
      const { getAllByRole, getByRole, queryByRole } = render(
        <StandaloneCanvasEmbed
          id="canvas-block"
          canvasId="synthetic"
          showEditAction
        />,
      );

      const inlineEdit = getByRole("link", { name: "Edit in Canvas" }) as HTMLAnchorElement;
      expect(inlineEdit.href).toBe("http://localhost:3999/");
      expect(new URL(inlineEdit.href).searchParams.has("server")).toBe(false);
      expect(inlineEdit.target).toBe("_blank");
      expect(queryByRole("dialog")).toBeNull();

      fireEvent.click(
        getByRole("button", {
          name: "Open Synthetic Interview Flow in full-screen viewer",
        }),
      );
      const editLinks = getAllByRole("link", { name: "Edit in Canvas" }) as HTMLAnchorElement[];
      expect(editLinks).toHaveLength(2);
      for (const link of editLinks) {
        expect(link.href).toBe("http://localhost:3999/");
        expect(link.href).not.toContain("/canvas/");
      }
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("StandaloneCanvasEmbed text measurement", () => {
  it("keeps a view the user moved when the fonts arriving re-lay out the canvas", async () => {
    const { getByRole } = render(
      <StandaloneCanvasEmbed id="canvas-block" canvasId="synthetic" title="Interview inputs" />,
    );
    fireEvent.click(getByRole("button", { name: "Open Interview inputs in full-screen viewer" }));
    const dialog = getByRole("dialog", { name: "Interview inputs canvas viewer" });
    const zoomLevel = () => within(dialog).getByRole("button", { name: /^Zoom level/ }).getAttribute("aria-label");
    const fitted = zoomLevel();
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom in" }));
    const moved = zoomLevel();
    expect(moved).not.toBe(fitted);
    const original = activeBackend().name;
    const switchBackend = (name: string) => (name === "harfbuzz" ? useHarfBuzz() : Promise.resolve(useTableBackend()));
    try {
      await act(() => switchBackend(original === "harfbuzz" ? "table" : "harfbuzz"));
      expect(zoomLevel()).toBe(moved);
    } finally {
      await act(() => switchBackend(original));
    }
  });
});
