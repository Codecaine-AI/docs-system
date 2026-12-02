import type { PaneBodyProps } from "../../../../types";
import { settingLeaf } from "../../../../../../overrides";
import { ControlGroup } from "../../../ControlGroup";
import { SliderRow } from "../../../SliderRow";
import { ColorRow } from "../../../ColorRow";
import type { RailH } from "../../../../../../messages";

export const ScrollbarPane = (h: RailH, props: PaneBodyProps) => {
  const { settings } = props;
  const { patchScrollbar } = props.patchers;
  return ControlGroup(h).children(
    SliderRow(h, {
      settings,
      label: "Width",
      leaf: settingLeaf("scrollbar.width"),
      max: 20,
      min: 4,
      onChange: (value) => patchScrollbar({ width: value }),
      step: 1,
      value: settings.scrollbar.width,
      valueLabel: `${settings.scrollbar.width}px`,
    }),
    ColorRow(h, {
      settings,
      defaultExpr: "var(--docs-icon-muted)",
      label: "Color",
      leaf: settingLeaf("scrollbar.color"),
      onChange: (value) => patchScrollbar({ color: value }),
      value: settings.scrollbar.color,
    }),
    SliderRow(h, {
      settings,
      label: "Opacity",
      leaf: settingLeaf("scrollbar.opacity"),
      max: 1,
      min: 0.1,
      onChange: (value) => patchScrollbar({ opacity: value }),
      step: 0.05,
      value: settings.scrollbar.opacity,
      valueLabel: `${Math.round(settings.scrollbar.opacity * 100)}%`,
    }),
    SliderRow(h, {
      settings,
      label: "Padding",
      leaf: settingLeaf("scrollbar.padding"),
      max: 12,
      min: 0,
      onChange: (value) => patchScrollbar({ padding: value }),
      step: 1,
      value: settings.scrollbar.padding,
      valueLabel: `${settings.scrollbar.padding}px`,
    }),
  );
};

