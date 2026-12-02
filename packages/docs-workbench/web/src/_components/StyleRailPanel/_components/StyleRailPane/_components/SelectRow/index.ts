import type { Html } from "@effect/ui/html";
import type { StyleRailSettings } from "../../../../../../shared/style-rail-settings";
import type { StyleRailLeafRef } from "../../../../overrides";
import { RowLabel } from "../RowLabel";

export type SelectRowProps<T extends string, M> = {
  readonly settings: StyleRailSettings;
  readonly label: string;
  readonly leaf?: StyleRailLeafRef | undefined;
  readonly value: T;
  readonly options: ReadonlyArray<{ readonly id: T; readonly label: string }>;
  readonly onChange: (value: T) => M;
};

/** One choice knob. */
export const SelectRow = <T extends string, M>(h: Html.H<M>, row: SelectRowProps<T, M>) =>
  h.label.class("flex min-h-8 items-center justify-between gap-3 text-ui-xs").children(
    RowLabel(h, row),
    h.select
      .class("style-select")
      .value(row.value)
      .on("change", ({ value }) => (value === row.value ? undefined : row.onChange(value as T)))
      .children(row.options.map((option) => h.option.key(option.id).attr("value", option.id).children(option.label))),
  );
