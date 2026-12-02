import { cn } from "@codecaine-ai/docs-viewer/ui/cn";
import type { PaneBodyProps } from "../../../../types";
import { ControlGroup } from "../../../../_components/ControlGroup";
import { StyleRailPanelMessage, type RailH } from "../../../../../../messages";

/** The theme buttons: one per catalogue entry, the active one marked. A click picks that theme. */
export const PresetsPane = (h: RailH, { themes, activeThemeId }: PaneBodyProps) =>
  ControlGroup(h).children(
    h.div.class("grid grid-cols-2 gap-1.5").children(
      themes.map((theme) =>
        h.button
          .key(theme.id)
          // cn (tailwind-merge) as on main: it drops text-ui-xs beside a text color.
          .class(cn(
            "style-rail-preset-button border px-2 py-1.5 text-ui-xs",
            theme.id === activeThemeId
              ? "border-primary/50 bg-muted text-foreground"
              : "text-foreground hover:bg-muted hover:text-foreground",
          ))
          .attrs({
            title: theme.source === "global"
              ? "shared by every project"
              : theme.source === "repo"
                ? "themes/ folder in this repo"
                : "built-in",
            type: "button",
          })
          .on("click", StyleRailPanelMessage.ClickedThemePreset({ id: theme.id }))
          .children(theme.name)
      ),
    ),
  );
