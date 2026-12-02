import type { Html } from "@effect/ui/html";
import type { StyleRailSettings } from "../../../../../../shared/style-rail-settings";
import type { StyleRailLeafRef } from "../../../../overrides";
import { RowLabel } from "../RowLabel";

/** One checkbox knob. */
export const ToggleRow = <M>(h: Html.H<M>, row: {
  readonly settings: StyleRailSettings;
  readonly label: string;
  readonly leaf?: StyleRailLeafRef | undefined;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => M;
}) =>
  h.label.class("flex min-h-8 items-center justify-between gap-3 text-ui-xs").children(
    RowLabel(h, row),
    h.input
      .attrs({ class: "style-toggle", type: "checkbox" })
      .checked(row.checked)
      .on("change", ({ checked }) => (checked === row.checked ? undefined : row.onChange(checked))),
  );
