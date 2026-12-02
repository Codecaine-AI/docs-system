import type { Html } from "@effect/ui/html";

/** A group of control rows. The caller adds the rows: `ControlGroup(h).children(...)`. */
export const ControlGroup = <M>(h: Html.H<M>, className?: string) =>
  h.div.class("style-rail-control-group", className);
