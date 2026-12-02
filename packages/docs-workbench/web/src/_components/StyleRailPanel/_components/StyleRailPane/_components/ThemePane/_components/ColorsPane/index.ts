import type { PaneBodyProps } from "../../../../types";
import { ControlGroup } from "../../../../_components/ControlGroup";
import { ToggleRow } from "../../../../_components/ToggleRow";
import { SelectRow } from "../../../../_components/SelectRow";
import { ColorRow } from "../../../../_components/ColorRow";
import { ACCENT_OPTIONS } from "../../../../constants";
import { settingLeaf } from "../../../../../../overrides";
import { styleRailColorControls } from "../../../../../../../../shared/style-rail-settings/color-controls";
import { StyleRailPanelMessage, type RailH } from "../../../../../../messages";

export const ColorsPane = (h: RailH, props: PaneBodyProps) => {
  const { settings, dark } = props;
  const { patchColors, editSettings } = props.patchers;
  const { accent, colors } = settings;
  return ControlGroup(h).children(
    ToggleRow(h, {
      settings,
      checked: dark,
      label: "Dark mode",
      onChange: (checked) => StyleRailPanelMessage.ToggledDarkMode({ dark: checked }),
    }),
    // The accent family is a color choice: hidden with the color pickers.
    styleRailColorControls() &&
      SelectRow(h, {
        settings,
        label: "Accent",
        leaf: settingLeaf("accent"),
        onChange: (value) => editSettings({ ...settings, accent: value }),
        options: ACCENT_OPTIONS,
        value: accent,
      }),
    ColorRow(h, {
      settings,
      defaultExpr: "var(--color-bg-default)",
      label: "Background",
      leaf: settingLeaf("colors.background"),
      onChange: (value) => patchColors({ background: value }),
      value: colors.background,
    }),
    ColorRow(h, {
      settings,
      defaultExpr: "var(--color-bg-sidebar)",
      label: "Sidebar",
      leaf: settingLeaf("colors.sidebar"),
      onChange: (value) => patchColors({ sidebar: value }),
      value: colors.sidebar,
    }),
    ColorRow(h, {
      settings,
      defaultExpr: "var(--color-text-default)",
      label: "Text",
      leaf: settingLeaf("colors.text"),
      onChange: (value) => patchColors({ text: value }),
      value: colors.text,
    }),
  );
};

