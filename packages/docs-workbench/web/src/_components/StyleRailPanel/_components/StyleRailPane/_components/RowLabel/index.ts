import type { Html } from "@effect/ui/html";
import type { StyleRailSettings } from "../../../../../../shared/style-rail-settings";
import type { StyleRailLeafRef } from "../../../../overrides";
import { OverrideDot } from "./_components/OverrideDot";

/** A row's label: its override dot, then its text. */
export const RowLabel = <M>(h: Html.H<M>, options: {
  readonly settings: StyleRailSettings;
  readonly label: string;
  readonly leaf?: StyleRailLeafRef | undefined;
}) =>
  h.span.class("style-rail-row-label").children(
    OverrideDot(h, options.settings, options.leaf),
    h.span.children(options.label),
  );
