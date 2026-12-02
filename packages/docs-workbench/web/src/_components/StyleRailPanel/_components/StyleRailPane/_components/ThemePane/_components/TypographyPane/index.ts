import type { PaneBodyProps } from "../../../../types";
import { ControlGroup } from "../../../../_components/ControlGroup";
import { SelectRow } from "../../../../_components/SelectRow";
import { SliderRow } from "../../../../_components/SliderRow";
import { FONT_OPTIONS, CODE_FONT_OPTIONS, CODE_PANEL_OPTIONS, NUMBER_FONT_OPTIONS } from "../../../../constants";
import { settingLeaf } from "../../../../../../overrides";
import { CodeThemeRows } from "./_components/CodeThemeRows";
import type { RailH } from "../../../../../../messages";

export const TypographyPane = (h: RailH, props: PaneBodyProps) => {
  const { settings, codeTheme } = props;
  const { patchTypography } = props.patchers;
  const { typography } = settings;
  return ControlGroup(h).children(
    SelectRow(h, {
      settings,
      label: "Body font",
      leaf: settingLeaf("typography.bodyFont"),
      onChange: (value) => patchTypography({ bodyFont: value }),
      options: FONT_OPTIONS,
      value: typography.bodyFont,
    }),
    SelectRow(h, {
      settings,
      label: "Heading font",
      leaf: settingLeaf("typography.headingFont"),
      onChange: (value) => patchTypography({ headingFont: value }),
      options: FONT_OPTIONS,
      value: typography.headingFont,
    }),
    SelectRow(h, {
      settings,
      label: "Code font",
      leaf: settingLeaf("typography.codeFont"),
      onChange: (value) => patchTypography({ codeFont: value }),
      options: CODE_FONT_OPTIONS,
      value: typography.codeFont,
    }),
    SelectRow(h, {
      settings,
      label: "Code panels",
      leaf: settingLeaf("typography.codePanels"),
      onChange: (value) => patchTypography({ codePanels: value }),
      options: CODE_PANEL_OPTIONS,
      value: typography.codePanels,
    }),
    CodeThemeRows(h, { settings, controls: codeTheme }),
    SelectRow(h, {
      settings,
      label: "Number font",
      leaf: settingLeaf("typography.numberFont"),
      onChange: (value) => patchTypography({ numberFont: value }),
      options: NUMBER_FONT_OPTIONS,
      value: typography.numberFont,
    }),
    SliderRow(h, {
      settings,
      label: "Font size",
      leaf: settingLeaf("typography.fontSize"),
      max: 28,
      min: 12,
      onChange: (value) => patchTypography({ fontSize: value }),
      step: 0.5,
      value: typography.fontSize,
      valueLabel: `${typography.fontSize}px`,
    }),
    SliderRow(h, {
      settings,
      label: "Line height",
      leaf: settingLeaf("typography.lineHeight"),
      max: 2.1,
      min: 1.1,
      onChange: (value) => patchTypography({ lineHeight: value }),
      step: 0.05,
      value: typography.lineHeight,
      valueLabel: typography.lineHeight.toFixed(2),
    }),
    SliderRow(h, {
      settings,
      label: "Letter spacing",
      leaf: settingLeaf("typography.letterSpacing"),
      max: 0.08,
      min: -0.02,
      onChange: (value) => patchTypography({ letterSpacing: value }),
      step: 0.005,
      value: typography.letterSpacing,
      valueLabel: `${(typography.letterSpacing * 1000).toFixed(0)}‰`,
    }),
  );
};

