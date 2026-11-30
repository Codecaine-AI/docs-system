import type { ComponentType } from "react";
import type { StyleRailPaneId } from "../../../../nav";
import type { PaneBodyProps } from "../../types";
import { SidebarPane } from "./_components/SidebarPane";
import { ScrollbarPane } from "./_components/ScrollbarPane";
import { TransitionsPane } from "./_components/TransitionsPane";
import { SidePeekPane } from "./_components/SidePeekPane";
import { EditorPane } from "./_components/EditorPane";

export const LAYOUT_PANE_BODIES = {
  "layout.transitions": TransitionsPane,
  "layout.sidebar": SidebarPane,
  "layout.editor": EditorPane,
  "layout.side-peek": SidePeekPane,
  "layout.scrollbar": ScrollbarPane,
} satisfies Record<Extract<StyleRailPaneId, `layout.${string}`>, ComponentType<PaneBodyProps>>;
