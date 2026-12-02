"use client";

import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { useId, useMemo, useRef } from "react";
import { useCanvasEmbed, useSequenceEmbed } from "../client.react";
import { ReactSlot, useEffectUiMount, useReactSlots } from "../effect-ui/react-mount";
import type { DocBlockRenderContext } from "./block-registry";
import {
  DocBlockRendererProps as DocBlockRendererData,
  type DocBlockRendererHost,
  type makeDocBlockRendererContent,
} from "./doc-block-view";

/**
 * The doc.json read surface: walks a validated DocDocument from its root and
 * renders every block through the block registry (D28). The root block is
 * the page container — its own wrapper is skipped, its children are the page.
 */
export interface DocBlockRendererProps {
  document: DocDocument;
  /** Wiring for the default (provider-injected) canvas embed rendering. */
  projectId?: string | null;
  documentPath?: string | null;
  /**
   * The bundle's docs-root-relative folder path (CP5 bundle-aware tree).
   * When set, bundle-relative canvas srcs (`./assets/...`) canonicalize via
   * `resolveBundleCanvasSrc` to root-relative form — served by
   * `/docs/canvas-by-src` from the bundle's OWN assets copy, which survives
   * twin retirement. The canonical form is also what `onCanvasObjectSelect`
   * reports as `canvasSrc`, so annotation targets stay unambiguous across docs.
   */
  bundlePath?: string | null;
  /**
   * Resolves `image` block `src` props to a fetchable URL
   * (e.g. via the `/docs/asset` GET route). Purely passed through to the
   * block registry's `ctx.resolveAssetSrc` — this component owns no
   * HTTP-fetching logic of its own, it just wires whatever the host
   * provides. Omit to keep existing callers' raw-`src` behavior unchanged.
   */
  resolveAssetSrc?: DocBlockRenderContext["resolveAssetSrc"];
  /** Resolves `app-embed` references to URLs (`ctx.appEmbeds`). Omit it and app embeds render their unavailable state. */
  appEmbeds?: DocBlockRenderContext["appEmbeds"];
  /**
   * Canvas-object selection for Plannotator targeting (M2 Checkpoint 5,
   * TG5.3): wired into the injected-embed rendering. Called with the
   * clicked object's id and the embedding block's `src`, so the host can
   * build a `{ kind: "canvas-object", canvasSrc, objectId }` selection.
   */
  onCanvasObjectSelect?: (input: { canvasSrc: string; objectId: string }) => void;
}

// The fields that have a value: an embed's optional prop is left out, never set to undefined.
const given = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

/**
 * The React mount entry of the read renderer, for a React host, over the
 * page's Effect UI content (`makeDocBlockRendererContent` of doc-block-view.ts).
 * DocBlockRenderer.react.tsx binds it to the block registry.
 *
 * It renders the `<div data-doc-id data-doc-root>` where the host puts it, as
 * the React renderer did, and mounts the content inside: the page's lanes are
 * that element's children, with no element between. The document crosses as
 * Schema data (`DocBlockRendererProps` of doc-block-view.ts).
 *
 * Canvas and sequence embedding stay the host-injected React components of
 * `DocsClientProvider` (`canvasEmbed`, `sequenceEmbed`): each one shows in a
 * `ReactSlot` inside its block. A standalone viewer may omit them and get the
 * neutral "embed unavailable" card instead.
 *
 * It exists while a React host embeds the renderer. An Effect UI host
 * declares `DocBlockRenderer` of DocBlockRenderer.ts as a child.
 */
export const makeDocBlockRendererEntry = (content: ReturnType<typeof makeDocBlockRendererContent>) =>
  function DocBlockRenderer({
    document,
    projectId,
    documentPath,
    bundlePath,
    resolveAssetSrc,
    appEmbeds,
    onCanvasObjectSelect,
  }: DocBlockRendererProps) {
    const CanvasEmbed = useCanvasEmbed();
    const SequenceEmbed = useSequenceEmbed();
    // Each React mount is its own Effect UI root: the key keeps its element ids apart from the others on the page.
    const key = useId();
    const { slots, portals } = useReactSlots();
    // The latest callback, read when a canvas object is clicked: a new callback identity re-renders nothing.
    const select = useRef(onCanvasObjectSelect);
    select.current = onCanvasObjectSelect;
    const selects = onCanvasObjectSelect !== undefined;

    // Stable identity per prop set: a new `host` object re-renders the whole page.
    const host = useMemo<DocBlockRendererHost>(
      () => ({
        renderCanvas: CanvasEmbed
          ? (h, embed) =>
            ReactSlot(h, {
              key: `canvas:${embed.id}`,
              slots,
              render: () => {
                const canvasSrc = embed.src;
                return (
                  <CanvasEmbed
                  id={embed.id}
                  {...given({
                    projectId: embed.projectId,
                    documentPath: embed.documentPath,
                    canvasId: embed.canvasId,
                    src: canvasSrc,
                    title: embed.title,
                    view: embed.view,
                    onObjectSelect: selects && canvasSrc
                      ? (objectId: string) => select.current?.({ canvasSrc, objectId })
                      : undefined,
                  })}
                />
                );
              },
            })
          : undefined,
        renderSequence: SequenceEmbed
          ? (h, embed) =>
            ReactSlot(h, {
              key: `sequence:${embed.id}`,
              slots,
              render: () => (
                <SequenceEmbed
                id={embed.id}
                {...given({
                  projectId: embed.projectId,
                  documentPath: embed.documentPath,
                  sequenceId: embed.sequenceId,
                  src: embed.src,
                  title: embed.title,
                })}
              />
              ),
            })
          : undefined,
        resolveAssetSrc,
        appEmbeds,
      }),
      [CanvasEmbed, SequenceEmbed, resolveAssetSrc, appEmbeds, selects, slots],
    );

    const ref = useEffectUiMount({
      component: content,
      schema: DocBlockRendererData,
      props: { document, projectId: projectId ?? null, documentPath: documentPath ?? null, bundlePath: bundlePath ?? null, host },
      key,
    });

    if (!document.blocks[document.root]) return null;

    return (
      <>
        <div ref={ref} data-doc-id={document.id} data-doc-root={document.root} />
        {portals}
      </>
    );
  };
