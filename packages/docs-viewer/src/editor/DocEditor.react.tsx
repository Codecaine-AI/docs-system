"use client";

import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { Editor } from "@tiptap/core";
import { useId, useMemo, useRef, type ReactNode } from "react";
import { useDocsClient } from "../client.react";
import { ReactSlot, useEffectUiMount, useReactSlots } from "../effect-ui/react-mount";
import type { DocCanvasEmbedInput, DocSequenceEmbedInput, DocBlockRenderContext } from "../render/block-registry";
import type { DocBlockSaveResult } from "../render/doc-block-view";
import { DocEditorContent, DocEditorProps as DocEditorData, type DocEditorEvents } from "./DocEditor";
import type { DocEditorHost, DocEditorSaveState } from "./doc-editor-session";
import type { UploadVideoAsset } from "./input/video-embed";
import type { DocEditorNodeViewContextValue } from "./views/node-view-context";

export type { DocEditorSaveState } from "./doc-editor-session";

export type DocEditorProps = {
  document: DocDocument;
  projectId?: string | null;
  documentPath?: string | null;
  /** Draws a canvas embed in a canvas block, as React content. */
  renderCanvas?: (input: DocCanvasEmbedInput) => ReactNode;
  /** Draws a sequence embed in a sequence block, as React content. */
  renderSequence?: (input: DocSequenceEmbedInput) => ReactNode;
  resolveAssetSrc?: DocBlockRenderContext["resolveAssetSrc"];
  /** Resolves `app-embed` references to URLs, as `DocBlockRenderer` does. Omit it and app embeds render their unavailable state. */
  appEmbeds?: DocBlockRenderContext["appEmbeds"];
  /**
   * Host-injected asset uploader (same host-capability slot family as
   * `renderCanvas`/`resolveAssetSrc`): uploads a video file dropped onto the
   * editor and resolves to the bundle-relative `src` a `video` block's props
   * carry (e.g. `./assets/videos/demo.mp4`). Omit it and video-file drops
   * fall through to the browser default — docs-viewer stays host-neutral
   * about where bytes go.
   */
  uploadAsset?: UploadVideoAsset;
  onApplyOps: (ops: DocOp[]) => Promise<DocBlockSaveResult>;
  onReloadDoc?: () => void;
  /**
   * Receives the tiptap `Editor` instance once it exists. Primarily a test
   * seam: tests that only need "make the editor dirty" as a precondition
   * drive a real transaction through `editor.commands`. Hosts may also use
   * it for imperative focus etc.
   */
  onEditorReady?: (editor: Editor) => void;
  /**
   * Notion-style always-editable mode: hides the Save button row and saves
   * automatically on a debounce. Off by default — existing hosts keep the
   * explicit Save flow.
   */
  autoSave?: boolean;
  /** Debounce idle delay for `autoSave` (default 1s). The max-wait bound scales with it (5× , floor 5s) so a test passing a huge delay disables the max-wait flush too. */
  autoSaveDelayMs?: number;
  /** Reports every save-state transition so an autoSave host can render its own indicator. */
  onSaveStateChange?: (state: DocEditorSaveState) => void;
  /**
   * Block ids to mark with the transient `data-docs-changed` flash (SSE
   * change highlights). Rendered as a ProseMirror node decoration because
   * host-set DOM attributes don't survive inside the editor.
   */
  changedBlockIds?: ReadonlySet<string>;
  /**
   * Filled with a function that saves pending edits now: it waits for a save
   * already in flight, then saves what is still dirty (paused saves stay
   * paused) and resolves when that save settles. Cleared on unmount.
   */
  flushRef?: { current: (() => Promise<void>) | null };
};

/**
 * The React mount entry of the block editor, for a React host: what
 * `@codecaine-ai/docs-viewer/editor/doc-editor` exports while a React host
 * embeds the editor. It renders the `<div data-doc-editor-root>` main
 * rendered and mounts the Effect UI `DocEditorContent` inside, so the save
 * row, the editor's element and the menus are that element's children.
 *
 * The props cross as Schema data (`DocEditorProps` of DocEditor.ts). The
 * callbacks reach the editor through one `host` object whose identity stays
 * stable: each reads the latest prop. The DocsClient comes from
 * `DocsClientProvider`, and a host's canvas and sequence embeds show as React
 * content in a `ReactSlot` inside their block. An Effect UI host declares
 * `DocEditor` of DocEditor.ts as a child.
 */
export default function DocEditor({
  document,
  projectId,
  documentPath,
  renderCanvas,
  renderSequence,
  resolveAssetSrc,
  appEmbeds,
  uploadAsset,
  onApplyOps,
  onReloadDoc,
  onEditorReady,
  autoSave = false,
  autoSaveDelayMs,
  onSaveStateChange,
  changedBlockIds,
  flushRef,
}: DocEditorProps) {
  const client = useDocsClient();
  // Each React mount is its own Effect UI root: the key keeps its element ids apart from the others on the page.
  const key = useId();
  const { slots, portals } = useReactSlots();

  // The latest callbacks, read when the editor calls them: a new callback identity re-renders nothing.
  const latest = useRef({ onApplyOps, onEditorReady, onReloadDoc, onSaveStateChange, uploadAsset });
  latest.current = { onApplyOps, onEditorReady, onReloadDoc, onSaveStateChange, uploadAsset };
  const uploads = uploadAsset !== undefined;
  const host = useMemo<DocEditorHost>(
    () => ({
      applyOps: (ops) => latest.current.onApplyOps(ops),
      onEditorReady: (editor) => latest.current.onEditorReady?.(editor),
      ...(uploads ? { uploadAsset: (file: File) => latest.current.uploadAsset!(file) } : {}),
      ...(flushRef ? { flushRef } : {}),
    }),
    [uploads, flushRef],
  );

  // Stable identity per prop set: a new context re-renders every node view.
  const context = useMemo<DocEditorNodeViewContextValue>(
    () => ({
      renderCanvas: renderCanvas
        ? (h, input) => ReactSlot(h, { key: `canvas:${input.id}`, slots, render: () => renderCanvas(input) })
        : undefined,
      renderSequence: renderSequence
        ? (h, input) => ReactSlot(h, { key: `sequence:${input.id}`, slots, render: () => renderSequence(input) })
        : undefined,
      resolveAssetSrc,
      appEmbeds,
    }),
    [renderCanvas, renderSequence, resolveAssetSrc, appEmbeds, slots],
  );

  const ref = useEffectUiMount({
    component: DocEditorContent,
    schema: DocEditorData,
    props: {
      document,
      projectId: projectId ?? null,
      documentPath: documentPath ?? null,
      autoSave,
      autoSaveDelayMs: autoSaveDelayMs ?? null,
      changedBlockIds: changedBlockIds ?? null,
      context,
      client,
      host,
      canReload: onReloadDoc !== undefined,
    },
    onEmit: (event: DocEditorEvents) => {
      if (event._tag === "SaveStateChanged") latest.current.onSaveStateChange?.(event.state);
      else latest.current.onReloadDoc?.();
    },
    key,
  });

  return (
    <>
      <div ref={ref} data-doc-editor-root="true" className="relative" />
      {portals}
    </>
  );
}
