import { Command, UiSchema } from "@effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { AppShell, MainContent } from "../AppShell";
import { writeCollapsed } from "../AppShell/sidebar-state";
import { isToggleShortcut } from "../AppShell/utils";
import { SectionRail } from "./_components/SectionRail";
import { DocsTreeData, Sidebar } from "./_components/Sidebar";
import { SIDEBAR_STORAGE_KEY } from "./constants";

export { SIDEBAR_STORAGE_KEY } from "./constants";

/**
 * The workbench's wiring of the design-system app shell (templates/react-app-shell).
 * The app routes by hash (`#/<bundle path>`), so nav rows are plain anchors and
 * need no link adapter. The sidebar body is the docs tree while expanded and
 * its top-level section rail while collapsed. The page is a tool view on the
 * `full` lane: the doc column keeps its own scroller (rule 12), and the block
 * lanes inside it are the docs lanes (60ch text, 88ch code, 1100px wide), which
 * read `--ds-layout-lane-*` through the Style rail's knobs.
 *
 * The shell owns the sidebar's collapsed state and its Mod+\ shortcut. Its
 * first value comes from `initialCollapsed` (`readInitialCollapsed`, read
 * before the first paint); explicit choices are stored only where the host
 * may persist.
 */

export const RouterShellProps = Schema.Struct({
  tree: Schema.NullOr(DocsTreeData),
  treeError: Schema.NullOr(Schema.String),
  /** The open doc's bundle path (the hash route). */
  selectedPath: Schema.NullOr(Schema.String),
  /** A static export neither reads nor writes the sidebar state. */
  isStatic: Schema.Boolean,
  /** False until the serve is known to be unlocked: a locked serve persists nothing. */
  persistSidebar: Schema.Boolean,
  /** The sidebar's first state; later changes are the shell's own. */
  initialCollapsed: Schema.Boolean,
  /** Toggle shortcut for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: Schema.String,
  /** The right-hand panel's frame, or null for none. Its content is the `inspector` slot. */
  inspector: Schema.NullOr(Schema.Struct({ title: Schema.String, open: Schema.Boolean })),
});
export type RouterShellProps = typeof RouterShellProps.Type;

export const RouterShellModel = Schema.Struct({ collapsed: Schema.Boolean });
export type RouterShellModel = typeof RouterShellModel.Type;

export const RouterShellMessage = UiSchema.TaggedEnum({
  ClickedSidebarToggle: {},
  ClickedSkipLink: {},
  PressedSidebarShortcut: { repeat: Schema.Boolean },
  ClickedCloseInspector: {},
});
export type RouterShellMessage = typeof RouterShellMessage.Type;

/** `RequestedCloseInspector`: the inspector's close button or Escape inside it. */
export const RouterShellEvents = UiSchema.TaggedEnum({ RequestedCloseInspector: {} });
export type RouterShellEvents = typeof RouterShellEvents.Type;

/** Stores an explicit sidebar choice. */
export const StoreSidebarState = Command.make(
  "StoreSidebarState",
  { args: { storageKey: Schema.NullOr(Schema.String), collapsed: Schema.Boolean } },
  ({ storageKey, collapsed }) => Effect.sync(() => writeCollapsed(storageKey, collapsed)),
);

const RouterShellDef = Html.component({
  name: "RouterShell",
  props: RouterShellProps,
  model: RouterShellModel,
  message: RouterShellMessage,
  events: RouterShellEvents,
  slots: ["appName", "title", "actions", "inspector", "children"],
});

const toggled = ($: { readonly model: RouterShellModel; readonly props: RouterShellProps }) => {
  const collapsed = !$.model.collapsed;
  const persist = !$.props.isStatic && $.props.persistSidebar;
  return { collapsed, store: persist ? StoreSidebarState.make({ storageKey: SIDEBAR_STORAGE_KEY, collapsed }) : null };
};

export const RouterShell = RouterShellDef.make({
  init: ($) => ({ collapsed: $.props.initialCollapsed }),
  update: {
    ClickedSidebarToggle: ($) => {
      const { collapsed, store } = toggled($);
      const next = $.evolve({ collapsed });
      return store ? next.run(Command.asNoop(store)) : next;
    },
    ClickedSkipLink: ($) => $.run(Command.asNoop(HtmlCommand.focus(MainContent, () => null))),
    PressedSidebarShortcut: ($, { repeat }) => {
      if (repeat) return $.model;
      const { collapsed, store } = toggled($);
      const next = $.evolve({ collapsed });
      return store ? next.run(Command.asNoop(store)) : next;
    },
    ClickedCloseInspector: ($) => $.emit(RouterShellEvents.RequestedCloseInspector()),
  },
  subscriptions: () => [
    HtmlSubscription.onDocument(
      "keydown",
      (key) =>
        !key.defaultPrevented && isToggleShortcut(key)
          ? RouterShellMessage.PressedSidebarShortcut({ repeat: key.repeat })
          : undefined,
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const { tree, treeError, selectedPath, inspector } = h.props;
    const { collapsed } = model;
    const sidebarBody = treeError
      ? (collapsed ? null : h.div.class("p-3 text-ui-lg text-destructive").children(treeError))
      : !tree
        ? (collapsed ? null : h.div.class("p-3 text-ui-lg text-muted-foreground").children("Loading tree..."))
        : collapsed
          ? SectionRail(h, { tree, selectedPath })
          : Sidebar(h, { props: { tree, selectedPath } });
    return AppShell(h, {
      appName: h.slots.appName,
      title: h.slots.title,
      actions: h.slots.actions,
      lane: "full",
      collapsed,
      onToggleSidebar: RouterShellMessage.ClickedSidebarToggle(),
      onSkipToContent: RouterShellMessage.ClickedSkipLink(),
      shortcut: h.props.shortcut,
      sidebarBody,
      inspector: inspector
        ? {
          title: inspector.title,
          open: inspector.open,
          onClose: RouterShellMessage.ClickedCloseInspector(),
          content: h.slots.inspector,
        }
        : null,
      children: h.slots.children,
    });
  },
});
