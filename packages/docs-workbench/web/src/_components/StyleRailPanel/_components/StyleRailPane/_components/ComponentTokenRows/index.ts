import { THEME_TOKEN_REGISTRY } from "../../../../../../theme/theme-folders";
import { componentLeaf } from "../../../../overrides";
import type { RailH } from "../../../../messages";
import { TOKEN_KEY_LABELS } from "../../constants";
import type { PaneBodyProps } from "../../types";
import { ColorRow } from "../ColorRow";
import { SliderRow } from "../SliderRow";

/** One row per token the component file registers: a color picker or a slider, keyed by token. */
export const ComponentTokenRows = (h: RailH, { file, settings, patchComponent }: Pick<PaneBodyProps, "settings"> & {
  readonly file: string;
  readonly patchComponent: PaneBodyProps["patchers"]["patchComponent"];
}) =>
  Object.entries(THEME_TOKEN_REGISTRY[file] ?? {}).map(([key, token]) => {
    const label = TOKEN_KEY_LABELS[key] ?? key;
    if (token.kind === "color") {
      return ColorRow(h, {
        settings,
        defaultExpr: `var(${token.vars[0]})`,
        label,
        leaf: componentLeaf(file, key),
        onChange: (value) => patchComponent(file, key, value),
        value: settings.components[file]?.[key] ?? null,
      })?.key(key) ?? null;
    }
    const storedValue = settings.components[file]?.[key];
    const value = storedValue === undefined ? token.defaultValue : Number.parseFloat(storedValue);
    return SliderRow(h, {
      settings,
      label,
      leaf: componentLeaf(file, key),
      max: token.max,
      min: token.min,
      onChange: (nextValue) => patchComponent(file, key, `${nextValue}${token.unit ?? ""}`),
      step: token.step,
      value,
      valueLabel: `${value}${token.unit ?? ""}`,
    }).key(key);
  });
