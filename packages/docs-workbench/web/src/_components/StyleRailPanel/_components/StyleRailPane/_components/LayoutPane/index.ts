import type { RailH } from "../../../../messages";
import type { PaneBodyProps } from "../../types";
import { SidebarPane } from "./_components/SidebarPane";
import { ScrollbarPane } from "./_components/ScrollbarPane";
import { TransitionsPane } from "./_components/TransitionsPane";
import { SidePeekPane } from "./_components/SidePeekPane";
import { EditorPane } from "./_components/EditorPane";

/** The body of a `layout.*` pane. */
export const LayoutPane = (h: RailH, props: PaneBodyProps) => {
  switch (props.selectedId) {
    case "layout.sidebar": return SidebarPane(h, props);
    case "layout.scrollbar": return ScrollbarPane(h, props);
    case "layout.transitions": return TransitionsPane(h, props);
    case "layout.side-peek": return SidePeekPane(h, props);
    case "layout.editor": return EditorPane(h, props);
    default: return null;
  }
};
