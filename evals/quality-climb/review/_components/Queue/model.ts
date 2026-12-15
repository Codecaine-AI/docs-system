import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Preference, Progress } from "../../progress"

const View = Schema.Literals(["Both", "A", "B"])
export const Panel = Schema.Literals(["Backlog", "Batches", "Implementation"])
const Screen = Schema.Literals(["queue", "read", "recap", "sent"])
export const Model = Schema.Struct({
  screen: Screen, panel: Panel, active: Schema.Natural, index: Schema.Natural, view: View, hosted: Schema.Boolean,
  progress: Schema.Array(Progress), saved: Schema.Boolean, busy: Schema.Boolean, error: Schema.String,
})
export type State = typeof Model.Type
export const focus = Html.ref("reviewScreen", "div")
export const detail = Html.ref("selectedBatch", "section")

export const Message = UiSchema.TaggedEnum({
  ChosePanel: { panel: Panel }, Home: {}, Select: { active: Schema.Natural }, Open: {}, Read: { index: Schema.Natural },
  Switch: { view: View }, Comment: { comment: Schema.String }, Vote: { preference: Preference },
  Saved: { saved: Schema.Boolean }, Recap: {}, Submit: {}, Failed: { error: Schema.String },
  Finished: {}, Export: {}, Reload: {},
})
