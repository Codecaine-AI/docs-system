import type { Html } from "@effect/ui/html";
import { XIcon } from "../../../../../../../../../docs-viewer/src/effect-ui/icons";
import type { StyleRailSettings } from "../../../../../../shared/style-rail-settings";
import { styleRailColorControls } from "../../../../../../shared/style-rail-settings/color-controls";
import type { StyleRailLeafRef } from "../../../../overrides";
import { RowLabel } from "../RowLabel";
import { resolveCssColor } from "./resolve-css-color";

export type ColorRowProps<M> = {
  readonly settings: StyleRailSettings;
  readonly label: string;
  readonly leaf?: StyleRailLeafRef | undefined;
  readonly value: string | null;
  readonly defaultExpr: string;
  readonly onChange: (value: string | null) => M;
};

/**
 * One color picker row. Renders nothing while the rail's color controls are
 * hidden (style-rail-color-controls.ts); the code stays for when they return.
 */
export const ColorRow = <M>(h: Html.H<M>, row: ColorRowProps<M>) => {
  if (!styleRailColorControls()) return null;
  const changed = ({ value }: { readonly value: string }) => (value === row.value ? undefined : row.onChange(value));
  return h.div.class("flex min-h-8 items-center justify-between gap-3 text-ui-xs").children(
    RowLabel(h, row),
    h.span.class("flex items-center gap-1.5").children(
      row.value !== null &&
        h.button
          .attrs({ "aria-label": `Reset ${row.label} color to theme default`, class: "style-icon-button !h-5 !w-5", type: "button" })
          .on("click", () => row.onChange(null))
          .children(XIcon(h, { class: "h-3 w-3" })),
      h.input
        .attrs({ "aria-label": row.label, class: "style-color", type: "color" })
        .value(row.value ?? resolveCssColor(row.defaultExpr))
        .on("input", changed)
        .on("change", changed),
    ),
  );
};
