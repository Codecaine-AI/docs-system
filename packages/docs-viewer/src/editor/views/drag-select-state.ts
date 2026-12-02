"use client";

import { PluginKey } from "@tiptap/pm/state";
import { Schema } from "effect"

/**
 * Shared state contract of the Notion-style drag-select (rubber-band block
 * selection, drag-select.ts). Lives in its own module so drag-handle.ts can
 * read the active range for multi-block grip drags without a circular
 * import (drag-select.ts imports position helpers FROM drag-handle.ts).
 *
 * `from`/`to` bound a CONTIGUOUS run of top-level blocks (block boundaries,
 * never inside a block). `dragging` is set while a grip drag is moving the
 * whole range — handleDrop in drag-select.ts keys off it.
 */
export const DragSelectRange = Schema.Struct({
  from: Schema.mutableKey(Schema.Number),
  to: Schema.mutableKey(Schema.Number),
  dragging: Schema.mutableKey(Schema.Boolean)
})
export type DragSelectRange = typeof DragSelectRange.Type

export const dragSelectPluginKey = new PluginKey<DragSelectRange | null>("docDragSelect");
