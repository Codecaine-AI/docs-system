import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useViewerMotion } from "@codecaine-ai/docs-viewer/viewer-motion";
import { createPortal } from "react-dom";
import { ExternalLinkIcon, Maximize2Icon, PencilIcon, XIcon } from "lucide-react";
import type { CanvasEmbedProps } from "@codecaine-ai/docs-viewer/client";
import {
  InteractiveCanvasViewer,
  validateInteractiveCanvasDocument,
  type InteractiveCanvasDocument,
} from "@codecaine-ai/canvas";

import { syntheticInteractiveCanvas } from "./synthetic-canvas";

import { getCanvasBySrc, IS_STATIC } from "../../../data/api";
import { useTextMeasureRevision } from "../../docs-fonts";

/**
 * Read-only standalone canvas embed, wired into DocBlockRenderer through
 * DocsClientProvider's `canvasEmbed` slot.
 *
 *  - `src` (docs-root-relative, already bundle-canonicalized by
 *    DocBlockRenderer) loads through the serve/export canvas data layer.
 *  - `canvasId === "synthetic"` uses the canvas package's bundled fixture.
 *  - loaded canvases render as inert inline previews (bare static viewer in a
 *    rounded border) that open an in-app full-screen viewer with real pan and
 *    zoom; annotation targeting keeps inline clicks live so canvas objects
 *    remain selectable.
 *  - any other `canvasId` has no docs-server backing board, so it renders an
 *    honest unavailable card with a link to Canvas Studio.
 *
 * No editing, no saving — this viewer is read-only by design.
 */
export type StandaloneCanvasEmbedProps = CanvasEmbedProps & {
  /** Authoring-only action; read/annotate surfaces keep the embed view-only. */
  showEditAction?: boolean;
  /** Static hosts may supply validated data and open the same Docs viewer. */
  initialDocument?: InteractiveCanvasDocument;
  initiallyOpen?: boolean;
  /** Published pages keep their existing preview outside this React root. */
  expansionSource?: HTMLElement;
  onViewerClose?: () => void;
};

export function StandaloneCanvasEmbed(props: StandaloneCanvasEmbedProps) {
  const { src, canvasId } = props;
  const referenceKey = src ? `sidecar:${src}` : `board:${canvasId ?? ""}`;
  return <CanvasEmbedViewer key={referenceKey} {...props} />;
}

function CanvasEmbedViewer({
  src,
  canvasId,
  id,
  title,
  view,
  onObjectSelect,
  showEditAction = false,
  initialDocument,
  initiallyOpen = false,
  expansionSource,
  onViewerClose,
}: StandaloneCanvasEmbedProps) {
  const [document, setDocument] = useState<InteractiveCanvasDocument | null>(
    initialDocument ?? (canvasId === "synthetic" && !src ? syntheticInteractiveCanvas : null),
  );
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(initiallyOpen);
  // Text widths change when the bundled fonts arrive (a text-measure backend
  // switch). A new document identity re-renders the memoized viewer, which
  // lays its labels out again.
  const measureRevision = useTextMeasureRevision();
  const viewerDocument = useMemo(
    () => (document ? { ...document, title: title ?? document.title } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measureRevision is the re-layout trigger
    [document, title, measureRevision],
  );
  const previewRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // A ref, so a re-laid-out document does not change closeViewer and restart the open effect.
  const aspectRef = useRef<number | undefined>(undefined);
  const size = viewerDocument?.size;
  aspectRef.current = size ? size.width / size.height : undefined;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const { captureOrigin, animateOpen, animateClose, cancel } = useViewerMotion();
  const closeViewer = useCallback(() => {
    // The drawing lands on the inline drawing, and the header and page fade around it.
    animateClose(viewerRef.current, expansionSource ?? previewRef.current, () => setViewerOpen(false), {
      content: stageRef.current?.firstElementChild as HTMLElement | null,
      contentAspect: aspectRef.current,
    });
  }, [animateClose, expansionSource]);
  const openViewer = (trigger: HTMLButtonElement) => {
    triggerRef.current = trigger;
    captureOrigin(previewRef.current);
    setViewerOpen(true);
  };
  useEffect(() => { if (!viewerOpen) onViewerClose?.(); }, [viewerOpen, onViewerClose]);
  const studioOrigin =
    typeof __CANVAS_STUDIO_URL__ !== "undefined"
      ? __CANVAS_STUDIO_URL__
      : "http://localhost:3999";
  const studioUrl = new URL("/", studioOrigin);
  /**
   * Sidecar deep link with the docs API origin in serve mode; static exports
   * omit the server parameter, and links without a src stay at the plain root.
   */
  const studioEditUrl = new URL(studioUrl);
  if (src) {
    studioEditUrl.searchParams.set("src", src);
    if (!IS_STATIC) studioEditUrl.searchParams.set("server", window.location.origin);
  }

  useEffect(() => {
    if (!src) return;
    let active = true;
    setIsLoading(true);
    setError(null);
    void (async () => {
      try {
        const payload = await getCanvasBySrc(src);
        if (!active) return;
        const validation = validateInteractiveCanvasDocument(payload.canvas);
        if (!validation.ok) {
          setError(validation.issues.map((issue) => issue.message).join("; "));
          return;
        }
        setDocument(validation.document);
      } catch (loadError) {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : "Failed to load canvas");
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => { active = false; };
  }, [src]);

  useEffect(() => {
    if (!viewerOpen) return;
    const previousOverflow = window.document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeViewer(); }
    };
    window.document.body.style.overflow = "hidden";
    if (expansionSource) captureOrigin(expansionSource);
    animateOpen(viewerRef.current);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      cancel();
      window.document.body.style.overflow = previousOverflow;
      (expansionSource ?? triggerRef.current)?.focus();
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [viewerOpen, animateOpen, closeViewer, cancel, captureOrigin, expansionSource]);

  if (canvasId && canvasId !== "synthetic" && !src) {
    return (
      <section
        className="not-prose my-4 rounded border border-[color:var(--docs-canvas-border,var(--border))] bg-background p-4 text-ui-lg"
        data-docs-block-type="canvas"
        data-source-id={id}
        data-canvas-id={canvasId}
      >
        <div data-docs-grip-anchor="" className="font-medium text-foreground">{title ?? canvasId}</div>
        <div className="mt-1 text-muted-foreground">
          This block references central board &quot;{canvasId}&quot;, which isn&apos;t stored in
          this docs repo — canvas embeds render from .canvas.json sidecars in the docs tree.
        </div>
        {!IS_STATIC && (
          <a
            href={studioUrl.toString()}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex h-8 items-center gap-2 rounded border px-2.5 text-ui-lg font-medium text-foreground hover:bg-muted"
          >
            <ExternalLinkIcon className="h-4 w-4" />
            Open Canvas Studio
          </a>
        )}
      </section>
    );
  }

  if (error) {
    return (
      <section
        className="not-prose my-4 rounded border border-[color:var(--docs-canvas-border,var(--border))] bg-background p-4 text-ui-lg"
        data-docs-block-type="canvas"
        data-source-id={id}
      >
        <div data-docs-grip-anchor="" className="font-medium text-destructive">Canvas failed to load</div>
        <div className="mt-1 text-muted-foreground">{error}</div>
      </section>
    );
  }

  if (!viewerDocument) {
    const detail = src
      ? isLoading
        ? "Loading canvas..."
        : "Canvas cannot load."
      : canvasId
        ? `Canvas "${canvasId}" could not load.`
        : "Canvas block is missing a src or canvasId.";
    return (
      <section
        className="not-prose my-4 rounded border border-[color:var(--docs-canvas-border,var(--border))] bg-background p-4 text-ui-lg text-muted-foreground"
        data-docs-block-type="canvas"
        data-source-id={id}
      >
        {detail}
      </section>
    );
  }

  const viewerTitle = viewerDocument.title ?? viewerDocument.id;
  // Inline renders are always the bare static viewer inside this embed's
  // single rounded border — the viewer itself carries no framing. Annotation
  // targeting wires onObjectSelect so canvas objects stay selectable; the
  // inert path wraps the same render and adds the full-screen affordance.
  // Every frame value rides a style-rail token (theme/theme-folders.ts
  // "canvas") with the stock value as its literal fallback. The board paints
  // its own opaque background, so the frame background only shows in the
  // padding mat (0 by default).
  const inlineViewer = (
    <div
      data-canvas-frame="true"
      className="not-prose my-4 overflow-hidden rounded-[var(--docs-canvas-radius,var(--radius,2px))] border-[length:var(--docs-canvas-border-width,1px)] border-[color:var(--docs-canvas-border,var(--border))] bg-[color:var(--docs-canvas-bg,transparent)] p-[var(--docs-canvas-padding,0px)]"
      // The bare viewer fills its parent (height: 100%), so the wrapper must
      // own the height: derive it from the board's aspect ratio.
      style={{
        aspectRatio: `${viewerDocument.size?.width ?? 16} / ${viewerDocument.size?.height ?? 9}`,
      }}
    >
      <InteractiveCanvasViewer
        document={viewerDocument}
        view={view}
        bare
        onObjectSelect={onObjectSelect}
      />
    </div>
  );
  const fullscreenViewer =
    viewerOpen && typeof window.document !== "undefined"
      ? createPortal(
          <div
            ref={viewerRef}
            style={{ transformOrigin: "top left" }}
            role="dialog"
            aria-label={`${viewerTitle} canvas viewer`}
            data-docs-viewer=""
            className="fixed inset-[var(--docs-viewer-inset,0)] z-[100] flex flex-col bg-background"
          >
            <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-background px-4">
              <div className="min-w-0">
                <div className="text-ui-2xs font-medium uppercase tracking-micro text-muted-foreground">
                  Canvas viewer
                </div>
                <div className="truncate text-ui-lg font-medium">{viewerTitle}</div>
              </div>
              <div className="flex items-center gap-2">
                {showEditAction ? (
                  <a
                    href={studioEditUrl.toString()}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Edit in Canvas"
                    title="Edit in Canvas (opens in a new window)"
                    className="inline-flex h-9 items-center gap-2 rounded border px-3 text-ui-lg font-medium text-foreground hover:bg-muted"
                  >
                    <PencilIcon className="h-4 w-4" />
                    Edit in Canvas
                  </a>
                ) : null}
                <button
                  type="button"
                  aria-label="Close canvas viewer"
                  title="Close"
                  onClick={closeViewer}
                  className="inline-flex h-9 w-9 items-center justify-center rounded border text-foreground hover:bg-muted"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
            </header>
            <div ref={stageRef} className="min-h-0 flex-1 bg-muted/30 p-4">
              <InteractiveCanvasViewer
                document={viewerDocument}
                view={view}
                interactive
                wheelZoom
                bare
                onObjectSelect={onObjectSelect}
              />
            </div>
          </div>,
          window.document.body,
        )
      : null;

  return (
    <>
      <div
        ref={previewRef}
        className="group relative"
        data-docs-block-type="canvas"
        data-source-id={id}
        data-canvas-id={canvasId}
      >
        {onObjectSelect ? (
          inlineViewer
        ) : (
          <>
            <div inert aria-hidden="true" className="pointer-events-none">
              {inlineViewer}
            </div>
            <button
              type="button"
              aria-label={`Open ${viewerTitle} in full-screen viewer`}
              title="Open full-screen viewer"
              onClick={event => openViewer(event.currentTarget)}
              className="absolute inset-0 z-10 cursor-zoom-in rounded-[var(--docs-canvas-radius,var(--radius,2px))] outline-none focus-visible:ring-[length:var(--ds-border-width-focus)] focus-visible:ring-ring focus-visible:ring-offset-[length:var(--ds-focus-ring-offset)]"
            />
          </>
        )}
        <div data-docs-grip-anchor="" className="absolute right-2 top-6 z-raised flex items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {showEditAction ? (
            <a
              href={studioEditUrl.toString()}
              target="_blank"
              rel="noreferrer"
              aria-label="Edit in Canvas"
              title="Edit in Canvas (opens in a new window)"
              className="inline-flex h-8 items-center gap-2 rounded border bg-background/90 px-2.5 text-ui-lg font-medium text-foreground backdrop-blur-glass hover:bg-muted"
            >
              <PencilIcon className="h-4 w-4" />
              Edit in Canvas
            </a>
          ) : null}
          <button
            type="button"
            aria-label="Open canvas viewer"
            title="Open full-screen viewer"
            onClick={event => openViewer(event.currentTarget)}
            className="inline-flex h-8 w-8 items-center justify-center rounded border bg-background/90 text-foreground backdrop-blur-glass hover:bg-muted"
          >
            <Maximize2Icon className="h-4 w-4" />
          </button>
        </div>
      </div>
      {fullscreenViewer}
    </>
  );
}
