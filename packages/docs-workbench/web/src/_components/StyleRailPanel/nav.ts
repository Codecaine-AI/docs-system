import type { LucideIcon } from "lucide-react";
import {
  Braces,
  Code2,
  CodeXml,
  FileCode2,
  FolderTree,
  GitFork,
  Heading,
  Image,
  Layers3,
  Link,
  List,
  ListTree,
  MessageSquareWarning,
  Minus,
  MousePointer2,
  Palette,
  PanelLeft,
  PanelRightOpen,
  PanelsTopLeft,
  PenTool,
  Pilcrow,
  ScrollText,
  SquareStack,
  Sparkles,
  Table2,
  Type,
  Video,
  Workflow,
} from "lucide-react";

export type ComponentPickerFile = keyof typeof COMPONENT_ICONS;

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

const COMPONENT_ICONS = {
  "inline-code": Code2,
  paragraph: Pilcrow,
  heading: Heading,
  "list-item": List,
  code: CodeXml,
  callout: MessageSquareWarning,
  divider: Minus,
  image: Image,
  video: Video,
  "file-tree": FolderTree,
  "structured-table": Table2,
  "interaction-surface": MousePointer2,
  "state-shape": Braces,
  linking: Link,
  "process-outline": GitFork,
  sequence: Workflow,
  canvas: PenTool,
  "outline-rows": ListTree,
  stack: SquareStack,
} satisfies Record<string, LucideIcon>;

function componentItem<File extends ComponentPickerFile>(file: File) {
  return {
    id: `blocks.${file}`,
    label: componentLabel(file),
    icon: COMPONENT_ICONS[file],
    file,
  } as const;
}

export const DEFAULT_STYLE_RAIL_PANE_ID = "theme.presets";
const PRESETS_PANE = { id: DEFAULT_STYLE_RAIL_PANE_ID, label: "Presets", icon: PanelsTopLeft } as const;

const GROUPS = [
  {
    id: "theme",
    label: "Theme",
    items: [
      PRESETS_PANE,
      { id: "theme.colors", label: "Colors", icon: Palette },
      { id: "theme.typography", label: "Typography", icon: Type },
      { id: "theme.background", label: "Background", icon: Sparkles },
      { id: "theme.surfaces", label: "Surfaces", icon: Layers3 },
      { id: "theme.annotate", label: "Annotate", icon: PenTool },
    ],
  },
  {
    id: "layout",
    label: "Layout",
    items: [
      { id: "layout.transitions", label: "Transitions", icon: Sparkles },
      { id: "layout.sidebar", label: "Sidebar", icon: PanelLeft },
      { id: "layout.editor", label: "Editor", icon: FileCode2 },
      { id: "layout.side-peek", label: "Side peek", icon: PanelRightOpen },
      { id: "layout.scrollbar", label: "Scrollbar", icon: ScrollText },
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
      { id: "theme.references", label: "References", icon: Link },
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
    ],
  },
] as const;

export type StyleRailNavItem = (typeof GROUPS)[number]["items"][number];
export type StyleRailPaneId = StyleRailNavItem["id"];
export type StyleRailNavGroup = {
  id: (typeof GROUPS)[number]["id"];
  label: string;
  items: readonly StyleRailNavItem[];
};

export const STYLE_RAIL_GROUPS: readonly StyleRailNavGroup[] = GROUPS;
const STYLE_RAIL_ITEMS = STYLE_RAIL_GROUPS.flatMap((group) => group.items);

// Retired pane ids: layout.column, layout.surfaces, blocks.surfaces.
export function isStyleRailPaneId(value: unknown): value is StyleRailPaneId {
  return typeof value === "string" && STYLE_RAIL_ITEMS.some((item) => item.id === value);
}

export function getStyleRailPaneItem(id: StyleRailPaneId): StyleRailNavItem {
  return STYLE_RAIL_ITEMS.find((item) => item.id === id) ?? PRESETS_PANE;
}
