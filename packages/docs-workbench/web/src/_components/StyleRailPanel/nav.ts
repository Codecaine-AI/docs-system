import {
  BracesIcon,
  CodeXmlIcon,
  HeadingIcon,
  ImageIcon,
  ListIcon,
  MinusIcon,
  PanelsTopLeftIcon,
  SparklesIcon,
  TypeIcon,
} from "../../../../../docs-viewer/src/effect-ui/icons";
import type { LucideIcon } from "../../../../../docs-viewer/src/effect-ui/icon";
import {
  ChartColumnIcon,
  FileCode2Icon,
  FolderTreeIcon,
  GitForkIcon,
  Layers3Icon,
  LinkIcon,
  ListTreeIcon,
  MessageSquareWarningIcon,
  MousePointer2Icon,
  PaletteIcon,
  PanelLeftIcon,
  PanelRightOpenIcon,
  PenToolIcon,
  PilcrowIcon,
  ScrollTextIcon,
  SquareStackIcon,
  Table2Icon,
  VideoIcon,
  WorkflowIcon,
} from "./nav-icons";
import { invariant } from "../../../../src/lib/invariant";

const COMPONENT_PICKER_FILES = [
  "inline-code",
  "paragraph",
  "heading",
  "list-item",
  "code",
  "callout",
  "divider",
  "image",
  "video",
  "file-tree",
  "structured-table",
  "interaction-surface",
  "state-shape",
  "linking",
  "process-outline",
  "sequence",
  "canvas",
  "outline-rows",
  "stack",
  "chart",
] as const;

type ComponentPickerFile = (typeof COMPONENT_PICKER_FILES)[number];
type BlockPaneId = `blocks.${ComponentPickerFile}`;

const COMPONENT_LABELS: Partial<Record<ComponentPickerFile, string>> = {
  "inline-code": "Inline code",
  "list-item": "List item",
  "file-tree": "File tree",
  "structured-table": "Structured table",
  "interaction-surface": "Interaction surface",
  "state-shape": "State shape",
  "process-outline": "Process Outline",
  linking: "Linked panels",
  // One pane for both block types that draw outline rows.
  "outline-rows": "Call stack & component tree",
};

function componentLabel(file: ComponentPickerFile): string {
  if (COMPONENT_LABELS[file]) return COMPONENT_LABELS[file];
  return file.charAt(0).toUpperCase() + file.slice(1);
}

/** A nav item's icon: a lucide icon view function. */
type StyleRailIcon = ReturnType<typeof LucideIcon>;

const COMPONENT_ICONS: Record<ComponentPickerFile, StyleRailIcon> = {
  "inline-code": CodeXmlIcon,
  paragraph: PilcrowIcon,
  heading: HeadingIcon,
  "list-item": ListIcon,
  code: CodeXmlIcon,
  callout: MessageSquareWarningIcon,
  divider: MinusIcon,
  image: ImageIcon,
  video: VideoIcon,
  "file-tree": FolderTreeIcon,
  "structured-table": Table2Icon,
  "interaction-surface": MousePointer2Icon,
  "state-shape": BracesIcon,
  linking: LinkIcon,
  "process-outline": GitForkIcon,
  sequence: WorkflowIcon,
  canvas: PenToolIcon,
  "outline-rows": ListTreeIcon,
  stack: SquareStackIcon,
  chart: ChartColumnIcon,
};

function componentItem(file: ComponentPickerFile): StyleRailNavItem {
  return {
    id: `blocks.${file}`,
    label: componentLabel(file),
    icon: COMPONENT_ICONS[file],
  };
}

// Port note (S-ALIAS): StyleRailPaneId stays a TypeScript type: it uses BlockPaneId, which stays a TypeScript type.
export type StyleRailPaneId =
  | "theme.presets"
  | "theme.colors"
  | "theme.typography"
  | "theme.background"
  | "theme.surfaces"
  | "theme.annotate"
  | "theme.references"
  | BlockPaneId
  | "layout.transitions"
  | "layout.sidebar"
  | "layout.scrollbar"
  | "layout.side-peek"
  | "layout.editor";

// Port note (S-STRUCT): StyleRailNavItem stays a TypeScript type: it uses StyleRailPaneId, which stays a TypeScript type.
export type StyleRailNavItem = {
  id: StyleRailPaneId;
  label: string;
  icon: StyleRailIcon;
};

// Port note (S-STRUCT): StyleRailNavGroup stays a TypeScript type: it uses StyleRailNavItem, which stays a TypeScript type.
export type StyleRailNavGroup = {
  id: "theme" | "layout" | "rich-text" | "code" | "structure" | "diagrams";
  label: string;
  items: readonly StyleRailNavItem[];
};

export const STYLE_RAIL_GROUPS: readonly StyleRailNavGroup[] = [
  {
    id: "theme",
    label: "Theme",
    items: [
      { id: "theme.presets", label: "Presets", icon: PanelsTopLeftIcon },
      { id: "theme.colors", label: "Colors", icon: PaletteIcon },
      { id: "theme.typography", label: "Typography", icon: TypeIcon },
      { id: "theme.background", label: "Background", icon: SparklesIcon },
      { id: "theme.surfaces", label: "Surfaces", icon: Layers3Icon },
      { id: "theme.annotate", label: "Annotate", icon: PenToolIcon },
    ],
  },
  {
    id: "layout",
    label: "Layout",
    items: [
      { id: "layout.transitions", label: "Transitions", icon: SparklesIcon },
      { id: "layout.sidebar", label: "Sidebar", icon: PanelLeftIcon },
      { id: "layout.editor", label: "Editor", icon: FileCode2Icon },
      { id: "layout.side-peek", label: "Side peek", icon: PanelRightOpenIcon },
      { id: "layout.scrollbar", label: "Scrollbar", icon: ScrollTextIcon },
    ],
  },
  {
    id: "rich-text",
    label: "Rich text",
    items: [
      componentItem("paragraph"),
      componentItem("heading"),
      componentItem("list-item"),
      componentItem("callout"),
      componentItem("divider"),
      componentItem("image"),
      componentItem("video"),
      { id: "theme.references", label: "References", icon: LinkIcon },
    ],
  },
  {
    id: "code",
    label: "Code",
    items: [
      componentItem("code"),
      componentItem("inline-code"),
      componentItem("linking"),
    ],
  },
  {
    id: "structure",
    label: "Structure",
    items: [
      componentItem("structured-table"),
      componentItem("file-tree"),
      componentItem("outline-rows"),
      componentItem("state-shape"),
      componentItem("interaction-surface"),
    ],
  },
  {
    id: "diagrams",
    label: "Diagrams",
    items: [
      componentItem("sequence"),
      componentItem("canvas"),
      componentItem("process-outline"),
      componentItem("stack"),
      componentItem("chart"),
    ],
  },
] as const;

const STYLE_RAIL_ITEMS = STYLE_RAIL_GROUPS.flatMap((group) => group.items);

// Retired pane ids: layout.column, layout.surfaces, blocks.surfaces.
export function isStyleRailPaneId(value: unknown): value is StyleRailPaneId {
  return typeof value === "string" && STYLE_RAIL_ITEMS.some((item) => item.id === value);
}

export function getStyleRailPaneItem(id: StyleRailPaneId): StyleRailNavItem {
  const item = STYLE_RAIL_ITEMS.find((entry) => entry.id === id) ?? STYLE_RAIL_ITEMS[0];
  invariant(item !== undefined, "the style rail has at least one pane");
  return item;
}
