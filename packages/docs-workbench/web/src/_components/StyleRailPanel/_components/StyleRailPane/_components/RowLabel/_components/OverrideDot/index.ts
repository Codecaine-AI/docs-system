import type { Html } from "@effect/ui/html";
import type { StyleRailSettings } from "../../../../../../../../shared/style-rail-settings";
import { isLeafOverridden, type StyleRailLeafRef } from "../../../../../../overrides";

/**
 * The row's override dot. It reads the same helper as the pane counts, so a
 * dot and a count never disagree. A row with no leaf has no dot.
 */
export const OverrideDot = <M>(h: Html.H<M>, settings: StyleRailSettings, leaf: StyleRailLeafRef | undefined) =>
  leaf === undefined
    ? null
    : h.span.attrs({
      "aria-hidden": "true",
      class: "style-rail-row-override-dot",
      "data-overridden": isLeafOverridden(settings, leaf) ? "true" : "false",
    });
