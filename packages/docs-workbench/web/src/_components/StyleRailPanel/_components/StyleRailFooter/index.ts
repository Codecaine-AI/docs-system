import { getStyleRailBaseline } from "../../../../shared/style-rail-settings";
import { StyleRailPanelMessage, type RailH } from "../../messages";

const BUTTON = "rounded border px-2 py-1.5 text-ui-xs text-foreground hover:bg-muted hover:text-foreground";

/** Export, import, save to the repo, and reset. */
export const StyleRailFooter = (h: RailH, { saveStyleLabel }: { readonly saveStyleLabel: string | null }) =>
  h.div.class("shrink-0 space-y-1.5 border-t p-2").children(
    h.div.class("flex gap-1.5").children(
      h.button
        .class(`flex-1 ${BUTTON}`)
        .attr("type", "button")
        .on("click", StyleRailPanelMessage.ClickedExportTheme())
        .children("Export theme"),
      h.label.class("flex-1 cursor-pointer rounded border px-2 py-1.5 text-center text-ui-xs text-foreground hover:bg-muted hover:text-foreground").children(
        "Import theme",
        h.input
          .attrs({ accept: "application/json,.json", class: "hidden", type: "file" })
          // Emptied after each choice, so choosing the same file again imports again.
          .value("")
          .on("change", ({ files }) => {
            const file = files[0];
            return file === undefined ? undefined : StyleRailPanelMessage.ChoseThemeFile({ file });
          }),
      ),
    ),
    // Writes the current knobs into the repo theme file, making them the
    // baseline every consumer inherits. App's debounced auto-save already
    // does this in the background; this is the explicit, immediate
    // affordance for "make what I am looking at the repo default".
    saveStyleLabel !== null &&
      h.button
        .class(`w-full ${BUTTON}`)
        .attr("type", "button")
        .on("click", StyleRailPanelMessage.ClickedSaveStyleToRepo())
        .children(saveStyleLabel),
    // "Defaults" means the REPO baseline, not stock: resetting returns to
    // the committed theme file, so a reset here matches what every other
    // consumer of this repo already renders.
    h.button
      .class(`w-full ${BUTTON}`)
      .attr("type", "button")
      .on("click", () => StyleRailPanelMessage.EditedSettings({ settings: getStyleRailBaseline() }))
      .children("Reset to defaults"),
  );
