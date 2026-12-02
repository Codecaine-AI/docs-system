import { Schema } from "effect"

/** `seq` makes a repeat double-click on the same row re-apply the tidy. */
export const TreeFocus = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  seq: Schema.mutableKey(Schema.Number)
})
export type TreeFocus = typeof TreeFocus.Type
