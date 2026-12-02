import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

/**
 * What a block render, a render-context function and a shared view function
 * return: a node, a builder, text, nothing, or a list of those. It carries no
 * service requirement, so a block that needs a Layer provides it in its own
 * file with `Component.provide`.
 */
export type DocView<M> = View.Input<M>

/** One item of a `DocView`: a node, a builder, text or nothing. A `DocView` is one item or a flat list of items. */
export type DocNode<M> = Exclude<DocView<M>, ReadonlyArray<unknown>>

/**
 * Several views as one flat list. `.children(a, b)` takes each view as its own
 * argument and needs no help. Use this to return several views from one
 * function, because a list inside a list is not a view.
 */
export const flatView = <M>(...views: ReadonlyArray<DocView<M>>): Array<DocNode<M>> => {
  const out: Array<DocNode<M>> = []
  for (const view of views) {
    if (Array.isArray(view)) out.push(...(view as ReadonlyArray<DocNode<M>>))
    else out.push(view as DocNode<M>)
  }
  return out
}

/**
 * An attribute bag for `.attrs(...)`. `undefined` leaves the attribute out.
 * Typed as a plain record, so `data-*` names and names that TypeScript does
 * not list pass.
 */
export type ViewAttrs = Readonly<Record<string, string | undefined>>

/**
 * Several sibling nodes as one view root: `Fragment(h, { slots: { children: [a, b] } })`.
 *
 * A component's view returns one node. A React mount entry mounts into the
 * element its host rendered, so a root that is a list of siblings would need
 * a wrapper element. `Fragment` places the list with no element of its own.
 * Inside a view, pass a list to `.children(...)` and do not use this.
 */
export const Fragment = Html.component({
  name: "Fragment",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["children"],
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => h.slots.children,
})
