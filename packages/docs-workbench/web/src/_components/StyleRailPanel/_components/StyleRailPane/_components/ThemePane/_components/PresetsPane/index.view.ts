// generated from web/src/_components/StyleRailPanel/_components/StyleRailPane/_components/ThemePane/_components/PresetsPane/index.tsx@88e0ce5806389834df9ac2c5c376e2ac762ed8cd18a5877f511d26b08b10ebd8
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { PaneBodyProps } from "../../../../types"
import { cn } from "@codecaine-ai/docs-viewer/ui/cn"
import { ControlGroup } from "../../../ControlGroup/index.view.ts"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

export type PresetsPaneProps = PaneBodyProps;

export const PresetsPane = <M>(h: Html.H<M>, props: PresetsPaneProps) => {
  const { themes, activeThemeId, onSelectTheme, onSaveTheme } = props;
  const saveThemePrompt = () => {
    if (!onSaveTheme) return;
    const name = window.prompt("Theme name (saved to the repo's themes/ folder):");
    if (name?.trim()) onSaveTheme(name.trim());
  };
  return (
    ControlGroup(h, { children: [h.div.class("grid grid-cols-2 gap-1.5").children(viewChild(themes.map((theme) => (
          h.button.key(String(theme.id)).class(viewAttr(cn(
              "style-rail-preset-button border px-2 py-1.5 text-ui-xs",
              theme.id === activeThemeId
                ? "border-primary/50 bg-muted text-foreground"
                : "text-foreground hover:bg-muted hover:text-foreground",
            ))).on("click", () => onSelectTheme(theme.id)).attr("title", viewAttr(theme.source === "global"
                ? "shared by every project"
                : theme.source === "repo"
                  ? "themes/ folder in this repo"
                  : "built-in")).attr("type", "button").children(viewChild(theme.name))
        )))), viewChild(onSaveTheme && (
        h.button.class("style-rail-preset-button w-full border px-2 py-1.5 text-ui-xs text-foreground hover:bg-muted hover:text-foreground").on("click", saveThemePrompt).attr("type", "button").children("Save current look as theme…")
      ))].flat() })
  );
}
