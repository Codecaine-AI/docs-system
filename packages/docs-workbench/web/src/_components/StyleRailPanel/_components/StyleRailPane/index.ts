import { getStyleRailPaneItem } from "../../nav";
import { paneOverrideCount } from "../../overrides";
import type { RailH } from "../../messages";
import { createPanePatchers } from "./pane-patchers";
import type { StyleRailPaneProps } from "./types";
import { ThemePane } from "./_components/ThemePane";
import { LayoutPane } from "./_components/LayoutPane";
import { BlockPane } from "./_components/BlockPane";
export type { StyleRailPaneProps } from "./types";

/**
 * The detail pane: the selected pane's title, its override summary and its
 * knobs. Every row reads `settings` for its override dot, through the same
 * helper that computes the pane counts.
 */
export const StyleRailPane = (h: RailH, props: StyleRailPaneProps) => {
  const { selectedId, activeThemeName, settings } = props;
  const pane = getStyleRailPaneItem(selectedId);
  const overrideCount = paneOverrideCount(settings, selectedId);
  const overrideSummary = overrideCount === 0
    ? "No overrides"
    : `${overrideCount} ${overrideCount === 1 ? "override" : "overrides"}`;

  const patchers = createPanePatchers(settings);
  const bodyProps = { ...props, patchers, pane, overrideCount };

  return h.section.attrs({ "aria-labelledby": "style-rail-pane-title", class: "style-rail-detail" }).children(
    h.header.class("style-rail-detail-head").children(
      h.h2.id("style-rail-pane-title").children(pane.label),
      h.p.children(
        selectedId === "theme.presets"
          ? `Layered over ${activeThemeName} theme`
          : `${overrideSummary} · layered over ${activeThemeName} theme`,
      ),
    ),
    // Keyed by the pane: another pane's knobs are new elements, never this
    // pane's inputs patched to another range.
    h.div.key(selectedId).class("style-rail-detail-body").children(
      selectedId.startsWith("theme.")
        ? ThemePane(h, bodyProps)
        : selectedId.startsWith("layout.")
          ? LayoutPane(h, bodyProps)
          : BlockPane(h, bodyProps),
    ),
  );
};
