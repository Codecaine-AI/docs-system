import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { ControlGroup } from "../ControlGroup";

/** A labelled section of control rows. */
export const Subgroup = <M, C extends View.Children<M>>(h: Html.H<M>, options: { readonly label: string; readonly children: C }) =>
  h.section.class("style-rail-subgroup").children(
    h.h3.class("style-rail-section-label").children(options.label),
    ControlGroup(h).children(options.children),
  );
