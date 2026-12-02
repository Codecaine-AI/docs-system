import type { Html } from "@effect/ui/html";
import type { StyleRailSettings } from "../../../../../../shared/style-rail-settings";
import type { StyleRailLeafRef } from "../../../../overrides";
import { RowLabel } from "../RowLabel";

export type SliderRowProps<M> = {
  readonly settings: StyleRailSettings;
  readonly label: string;
  readonly leaf?: StyleRailLeafRef | undefined;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly valueLabel: string;
  readonly onChange: (value: number) => M;
};

/**
 * One range knob. A drag sends `input` on every move and `change` when it
 * ends; a value equal to the current one sends nothing, so the knob reports
 * each new value once, as React's onChange did.
 */
export const SliderRow = <M>(h: Html.H<M>, row: SliderRowProps<M>) => {
  const changed = ({ value }: { readonly value: string }) => {
    const next = Number(value);
    return next === row.value ? undefined : row.onChange(next);
  };
  return h.label.class("grid gap-1.5 text-ui-xs").children(
    h.span.class("flex items-center justify-between gap-3").children(
      RowLabel(h, row),
      h.span.class("text-ui-2xs text-foreground").children(row.valueLabel),
    ),
    h.input
      .attrs({ class: "style-range", max: String(row.max), min: String(row.min), step: String(row.step), type: "range" })
      .value(String(row.value))
      .on("input", changed)
      .on("change", changed),
  );
};
