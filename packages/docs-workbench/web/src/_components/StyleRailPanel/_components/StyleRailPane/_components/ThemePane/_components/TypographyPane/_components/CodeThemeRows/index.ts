import { cn } from "@codecaine-ai/docs-viewer/ui/cn";
import type { StyleRailSettings } from "../../../../../../../../../../shared/style-rail-settings";
import { codeThemeOptionLabel, type CodeThemeControls } from "../../../../../../../../../../shared/useCodeTheme";
import { StyleRailPanelMessage, type RailH } from "../../../../../../../../messages";
import { RowLabel } from "../../../../../RowLabel";

/**
 * The central code theme picker and its import button. A pick is the
 * panel's `PickedCodeTheme` and the button its `ClickedImportCodeTheme`.
 * With no catalogue there is nothing to pick, and the rows draw nothing:
 * each slot stays, empty, so the rows after them keep their place.
 */
export const CodeThemeRows = (h: RailH, { settings, controls }: { readonly settings: StyleRailSettings; readonly controls: CodeThemeControls }) => {
  const { themes, activeId, busy, status } = controls;
  const shown = themes.length > 0;
  return [
    shown &&
      h.label.class("flex min-h-8 items-center justify-between gap-3 text-ui-xs").children(
        RowLabel(h, { settings, label: "Code theme" }),
        h.select
          .class("style-select")
          .disabled(busy)
          .value(activeId ?? "")
          .on("change", ({ value }) => StyleRailPanelMessage.PickedCodeTheme({ id: value }))
          .children(themes.map((entry) => h.option.key(entry.id).attr("value", entry.id).children(codeThemeOptionLabel(entry)))),
      ),
    shown &&
      h.button
        .class("style-rail-preset-button w-full border px-2 py-1.5 text-ui-xs text-foreground hover:bg-muted hover:text-foreground disabled:opacity-50")
        .disabled(busy)
        .attr("type", "button")
        .on("click", StyleRailPanelMessage.ClickedImportCodeTheme())
        .children(busy ? "Importing…" : "Import from editor"),
    shown && status &&
      h.p
        // cn (tailwind-merge) as on main: it drops text-ui-xs beside a text color.
        .class(cn("text-ui-xs", status.kind === "error" ? "text-destructive" : "text-muted-foreground"))
        .attr("role", status.kind === "error" ? "alert" : "status")
        .children(status.text),
  ];
};
