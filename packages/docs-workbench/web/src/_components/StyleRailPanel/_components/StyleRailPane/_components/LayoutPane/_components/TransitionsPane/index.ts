import type { PaneBodyProps } from "../../../../types";
import { settingLeaf } from "../../../../../../overrides";
import { ControlGroup } from "../../../ControlGroup";
import { SelectRow } from "../../../SelectRow";
import { SliderRow } from "../../../SliderRow";
import type { RailH } from "../../../../../../messages";

export const TransitionsPane = (h: RailH, props: PaneBodyProps) => {
  const { settings } = props;
  const { editSettings } = props.patchers;
  return ControlGroup(h).children(
    SelectRow(h, {
      settings,
      label: "Transition type",
      leaf: settingLeaf("transition.type"),
      value: settings.transition.type,
      options: [{ id: "fade", label: "Fade" }, { id: "none", label: "None" }],
      onChange: (type) => editSettings({ ...settings, transition: { ...settings.transition, type } }),
    }),
    (["fadeOutMs", "fadeInMs"] as const).map((field) =>
      SliderRow(h, {
        settings,
        label: field === "fadeOutMs" ? "Fade out" : "Fade in",
        leaf: settingLeaf(`transition.${field}`),
        min: 0,
        max: 800,
        step: 10,
        value: settings.transition[field],
        valueLabel: `${settings.transition[field]}ms`,
        onChange: (value) => editSettings({ ...settings, transition: { ...settings.transition, [field]: value } }),
      }).key(field)
    ),
    h.p.class("text-ui-xs text-muted-foreground").children(
      "Page changes and linked previews. Reduced motion skips fades.",
    ),
  );
};

