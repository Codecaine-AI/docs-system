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

const COMPONENT_ICONS: Record<ComponentPickerFile, LucideIcon> = {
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
  icon: LucideIcon;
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
      { id: "theme.presets", label: "Presets", icon: PanelsTopLeft },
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
