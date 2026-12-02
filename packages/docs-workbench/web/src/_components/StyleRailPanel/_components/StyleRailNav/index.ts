import type { StyleRailSettings } from "../../../../shared/style-rail-settings";
import { paneOverrideCount } from "../../overrides";
import { STYLE_RAIL_GROUPS, type StyleRailPaneId } from "../../nav";
import { StyleRailPanelMessage, type RailH } from "../../messages";

/**
 * The section nav: one button per pane, grouped. A pane with overrides shows
 * a count (block panes) or a dot (theme and layout panes), and its button's
 * name says how many.
 */
export const StyleRailNav = (h: RailH, { selectedId, settings }: { readonly selectedId: StyleRailPaneId; readonly settings: StyleRailSettings }) =>
  h.nav.attrs({ "aria-label": "Style sections", class: "style-rail-nav" }).children(
    STYLE_RAIL_GROUPS.map((group) =>
      h.div.key(group.id).class("style-rail-nav-group").children(
        h.div.class("style-rail-nav-label").children(group.label),
        h.div.class("style-rail-nav-items").children(
          group.items.map((item) => {
            const selected = item.id === selectedId;
            const overrideCount = paneOverrideCount(settings, item.id);
            const overrideLabel = overrideCount === 1 ? "override" : "overrides";
            const accessibleName = overrideCount > 0 ? `${item.label}, ${overrideCount} ${overrideLabel}` : undefined;
            return h.button
              .key(item.id)
              .attrs({
                "aria-current": selected ? "page" : undefined,
                "aria-label": accessibleName,
                class: "style-rail-nav-item",
                "data-active": selected ? "true" : undefined,
                type: "button",
              })
              .on("click", StyleRailPanelMessage.ClickedPane({ id: item.id }))
              .children(
                h.span.attrs({ "aria-hidden": "true", class: "style-rail-nav-icon" }).children(
                  item.icon(h, { class: "h-3.5 w-3.5 shrink-0" }),
                ),
                h.span.class("min-w-0 flex-1 truncate text-left").children(item.label),
                h.span.attrs({ "aria-hidden": "true", class: "style-rail-nav-status" }).children(
                  overrideCount > 0 &&
                    (item.id.startsWith("blocks.")
                      ? h.span.class("style-rail-nav-override-count").children(String(overrideCount))
                      : h.span.class("style-rail-nav-override-dot")),
                ),
              );
          }),
        ),
      )
    ),
  );
