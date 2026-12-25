import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Effect, Schema, Stream } from "effect";
import type { DocBlockType } from "@codecaine-ai/docs-model/doc-schema";
import {
  ChevronRightIcon,
  CodeIcon,
  FrameIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  Heading4Icon,
  Heading5Icon,
  Heading6Icon,
  HeadingIcon,
  ImageIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  MegaphoneIcon,
  MinusIcon,
  TypeIcon,
} from "../../effect-ui/icons";
import { Fragment } from "../../effect-ui/view";
import { BLOCK_TYPE_TO_NODE_TYPE, TEXT_BLOCK_TYPES } from "../core/schema";
import { DocEditorRegistry, liveEditor } from "../editor-registry";
import { followFloating, menuMiddleware, rangeReference } from "./floating";
import {
  buildSlashMenuItems,
  filterSlashMenuItems,
  isSubMenuItem,
  type SlashMenuActionItem,
  type SlashMenuSubMenu,
} from "./vendor/blocksuite/slash-menu-model";

const TEXT_BLOCK_TYPE_SET = new Set<string>(TEXT_BLOCK_TYPES);

/**
 * Slash-menu insertion context: enough for a command's `action` to replace
 * the `/query` text with whatever PM content the command wants.
 */
type SlashMenuActionContext = {
  editor: Editor;
  /** Position where the triggering `/` was typed (start of the query range). */
  from: number;
  /** Current end of the query range (cursor position when the command runs). */
  to: number;
};

/** A lucide icon view function (effect-ui/icons.ts). */
type SlashMenuIcon = typeof TypeIcon;

/**
 * Local UI-layer extension of the vendored (MPL-2.0) slash-menu data model:
 * `icon` is a rendering concern the framework-free vendored model must not
 * know about, so it's intersected on here instead of edited into that file.
 */
type SlashCommandActionItem = SlashMenuActionItem<SlashMenuActionContext> & {
  icon?: SlashMenuIcon;
};
type SlashCommandSubMenuItem = SlashMenuSubMenu<SlashMenuActionContext> & {
  icon?: SlashMenuIcon;
  subMenu: SlashCommandItem[];
};
export type SlashCommandItem = SlashCommandActionItem | SlashCommandSubMenuItem;

/** `isSubMenuItem` re-typed for the icon-carrying local item union. */
function isSubMenuCommand(item: SlashCommandItem): item is SlashCommandSubMenuItem {
  return isSubMenuItem(item);
}

/**
 * Replaces the `/query` range with a block of the given block type, Notion
 * style, landing the cursor inside/after it.
 *
 * This must NOT go through TipTap's `insertContent`: at a cursor inside a
 * text block, `insertContent` drops the new block node into the current
 * block's `block*` CHILD slot (the same `"docBlockText block*"` schema
 * footgun keymap.ts documents for Enter) — the "new block nests into the
 * previous one like a subpage" bug, slash-menu edition. Instead, after
 * deleting the `/query` text, exactly one of three block-level edits runs:
 *
 * - The line is now empty and the target is a wrapped text block type →
 *   CONVERT the block in place (`setNodeMarkup`; same content shape), like
 *   Notion transforming the line you typed `/heading1` on.
 * - The line is now empty but the target has a different content shape
 *   (code's flat `text*`, atoms) → REPLACE the emptied block.
 * - The line still has text before the `/` → insert the new block as a
 *   true SIBLING right after the current block.
 */
function insertBlockOfType(blockType: DocBlockType, ctx: SlashMenuActionContext, extraAttrs?: Record<string, unknown>) {
  const nodeType = BLOCK_TYPE_TO_NODE_TYPE[blockType];
  const { editor, from, to } = ctx;
  const node = editor.schema.nodes[nodeType];
  if (!node) return;
  const { state, view } = editor;
  const attrs = { blockId: null, blockProps: {}, ...extraAttrs };

  const tr = state.tr;
  tr.delete(from, to);
  const $pos = tr.doc.resolve(from);

  if ($pos.parent.type.name === "docBlockText" && $pos.depth >= 2) {
    const blockDepth = $pos.depth - 1;
    const block = $pos.node(blockDepth);
    const blockStart = $pos.before(blockDepth);
    // "Emptied" = the wrapper lost its only text to the delete and the block
    // has no nested children riding along.
    const emptied = $pos.parent.content.size === 0 && block.childCount === 1;
    const isWrappedTextBlockType = TEXT_BLOCK_TYPE_SET.has(blockType) && blockType !== "code";

    if (emptied && isWrappedTextBlockType) {
      tr.setNodeMarkup(blockStart, node, {
        ...attrs,
        blockId: (block.attrs.blockId as string | null) ?? null,
      });
      // Cursor is already inside the (kept) wrapper.
      view.dispatch(tr.scrollIntoView());
      editor.commands.focus();
      return;
    }

    const created = node.createAndFill(attrs);
    if (!created) return;
    if (emptied) {
      // Different content shape (code / atoms): replace the emptied block.
      tr.replaceWith(blockStart, $pos.after(blockDepth), created);
      tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 1), 1));
    } else {
      // Text remains on the line: the new block goes BELOW it, as a sibling.
      const after = $pos.after(blockDepth);
      tr.insert(after, created);
      tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1), 1));
    }
    view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    return;
  }

  // Unexpected context (e.g. slash range inside a flat code block — the
  // trigger can't open there today, but stay safe): plain delete + append
  // after the parent block.
  const created = node.createAndFill(attrs);
  if (!created) return;
  const after = $pos.after(Math.max($pos.depth, 1));
  tr.insert(after, created);
  tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1), 1));
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
}

/**
 * Fixed v1 command set (TG8.2.1) — Basic / Blocks groups, sorted via the
 * vendored group-index model. Icons/descriptions follow AFFiNE's
 * slash-menu metadata; "Other Headings" is a `subMenu` item holding the
 * lower heading levels (4-6), mirroring upstream.
 */
function buildV1Commands(): SlashCommandItem[] {
  const action = (
    group: `${number}_${string}@${number}`,
    name: string,
    icon: SlashMenuIcon,
    description: string,
    blockType: DocBlockType,
    extraAttrs?: Record<string, unknown>,
    searchAlias?: string[],
  ): SlashCommandActionItem => ({
    name,
    group,
    icon,
    description,
    ...(searchAlias === undefined ? {} : { searchAlias }),
    action: (ctx) => insertBlockOfType(blockType, ctx, extraAttrs),
  });

  const HEADING_ICONS: Record<4 | 5 | 6, SlashMenuIcon> = {
    4: Heading4Icon,
    5: Heading5Icon,
    6: Heading6Icon,
  };
  const otherHeading = (level: 4 | 5 | 6): SlashCommandActionItem => ({
    name: `Heading ${level}`,
    icon: HEADING_ICONS[level],
    description: `Headings in the ${level}th font size.`,
    searchAlias: [`h${level}`],
    action: (ctx) => insertBlockOfType("heading", ctx, { level }),
  });

  return [
    action("0_Basic@0", "Text", TypeIcon, "Start typing with plain text.", "paragraph"),
    action("0_Basic@1", "Heading 1", Heading1Icon, "Headings in the largest font.", "heading", { level: 1 }, ["h1", "title"]),
    action("0_Basic@2", "Heading 2", Heading2Icon, "Headings in the 2nd font size.", "heading", { level: 2 }, ["h2", "subtitle"]),
    action("0_Basic@3", "Heading 3", Heading3Icon, "Headings in the 3rd font size.", "heading", { level: 3 }, ["h3"]),
    {
      name: "Other Headings",
      group: "0_Basic@4",
      icon: HeadingIcon,
      subMenu: [otherHeading(4), otherHeading(5), otherHeading(6)],
    },
    action("0_Basic@5", "Bullet list", ListIcon, "Create a simple bulleted list.", "list-item", { ordered: false }, ["ul", "unordered"]),
    action("0_Basic@6", "Numbered list", ListOrderedIcon, "Create a list with numbering.", "list-item", { ordered: true }, ["ol", "ordered"]),
    action("0_Basic@7", "To-do list", ListChecksIcon, "Track tasks with a checkbox.", "list-item", { checked: false }, ["todo", "task", "checkbox", "checklist", "[]"]),
    action("0_Basic@8", "Code Block", CodeIcon, "Code snippet with formatting.", "code", undefined, ["```", "codeblock", "code"]),
    action("0_Basic@9", "Divider", MinusIcon, "Visually divide blocks.", "divider", undefined, ["hr", "separator", "---"]),
    action("1_Blocks@0", "Callout", MegaphoneIcon, "Emphasize a block of text.", "callout", undefined, ["note", "info", "tip"]),
    action("1_Blocks@1", "Canvas", FrameIcon, "Embed an editable canvas.", "canvas", undefined, ["diagram", "drawing"]),
    action("1_Blocks@3", "Image Grid", CodeIcon, "Compare labeled images in responsive columns.", "image-grid", { blockProps: { images: [], columns: "auto" } }, ["gallery", "images", "comparison"]),
    action("1_Blocks@3", "HTML", CodeIcon, "Embed self-contained HTML in a sandbox.", "html", { blockProps: { title: "HTML diagram", html: "<p>Your HTML diagram</p>", height: 400 } }, ["embed", "interactive"]),
    action("1_Blocks@2", "Image", ImageIcon, "Insert an image.", "image", undefined, ["picture", "photo"]),
  ];
}

const V1_COMMANDS = buildV1Commands();

export type SlashMenuState = {
  open: boolean;
  from: number;
  to: number;
  query: string;
  /** Index into the VISIBLE top-level rows (see `visibleItems`). */
  selectedIndex: number;
  /**
   * Top-level visible-row index whose submenu popover is open, or `null`.
   * Only ever a row for which `isSubMenuCommand` holds — a stale index (the
   * row disappeared, e.g. the query changed) is treated as closed.
   */
  subMenuOpenIndex: number | null;
  /** Index into the open submenu's rows; meaningless while no submenu is open. */
  subSelectedIndex: number;
  items: SlashCommandItem[];
};

const CLOSED_STATE: SlashMenuState = {
  open: false,
  from: 0,
  to: 0,
  query: "",
  selectedIndex: 0,
  subMenuOpenIndex: null,
  subSelectedIndex: 0,
  items: [],
};

export const slashMenuPluginKey = new PluginKey<SlashMenuState>("docSlashMenu");

/** Transaction meta shape the plugin/popup use to force-close or patch (e.g. arrow-key navigation) the menu state out-of-band from doc changes. */
type SlashMenuMeta = Partial<SlashMenuState> & { forceClose?: boolean };

/**
 * Derives the exact top-level row list `SlashMenuPopover` renders (build
 * applies `when` predicates + group sort BEFORE filtering) so keyboard
 * navigation and the visible popover can never diverge. While searching
 * (non-empty query) `filterSlashMenuItems` flattens submenu contents into
 * the result, so the rows are effectively flat action items.
 */
function visibleItems(state: Pick<SlashMenuState, "items" | "query" | "from" | "to">, editor: Editor): SlashCommandItem[] {
  return filterSlashMenuItems(
    buildSlashMenuItems<SlashMenuActionContext>(state.items, {
      editor,
      from: state.from,
      to: state.to,
    }),
    state.query,
  ) as SlashCommandItem[];
}

/**
 * The rows the popover draws for a query. The v1 commands carry no `when`
 * predicate, so the rows depend on the query alone, and the view needs no
 * editor to draw them: the same order and filter as `visibleItems`.
 */
const SORTED_V1_COMMANDS = buildSlashMenuItems<SlashMenuActionContext>(
  V1_COMMANDS.filter((item) => item.when === undefined),
  // `when` is the only reader of the context, and no v1 command has one.
  undefined as never,
) as SlashCommandItem[];
const rowsFor = (query: string): SlashCommandItem[] =>
  filterSlashMenuItems(SORTED_V1_COMMANDS, query) as SlashCommandItem[];

/** The currently-open submenu row, or `null` (also when the tracked index went stale). */
function openSubMenuOf(state: Pick<SlashMenuState, "subMenuOpenIndex">, visible: SlashCommandItem[]): SlashCommandSubMenuItem | null {
  if (state.subMenuOpenIndex === null) return null;
  const row = visible[state.subMenuOpenIndex];
  return row && isSubMenuCommand(row) ? row : null;
}

/**
 * The menu's keyboard model, shared by two entry points:
 *
 * 1. `addKeyboardShortcuts` bindings (below) — TipTap hoists every
 *    extension's keymap plugin AHEAD of all `addProseMirrorPlugins` plugins
 *    (including its own core Enter→splitBlock keymap), so the ONLY way the
 *    menu reliably sees Enter/Tab/arrows before something else consumes them
 *    is to be a keymap itself. SlashMenu must be registered before other
 *    keymap-bearing extensions (DocKeymap) in the editor's extension array.
 * 2. The plugin's `handleKeyDown` prop — kept as the catch-all for keys a
 *    keymap can't enumerate (the "no_result" any-key close behavior) and as
 *    a fallback for hosts with unusual extension ordering.
 *
 * Keyboard model (AFFiNE parity):
 * - ArrowDown/ArrowUp (and Tab/Shift+Tab) move through the visible rows of
 *   the ACTIVE menu — the top-level list, or the open submenu's rows while
 *   `subMenuOpenIndex` points at a live submenu row — wrapping circularly.
 * - ArrowRight (or Enter) on a submenu row opens it with its first row
 *   selected; ArrowLeft inside a submenu closes it, selection returning to
 *   the parent row. ArrowLeft at the top level is NOT handled (returns
 *   false) so the caret can still move.
 * - Enter on an action row runs it and force-closes; Escape force-closes.
 * - No matching rows ("no_result"): nothing is handled — keys pass through
 *   to the editor — and any key but Backspace closes the menu (upstream
 *   parity).
 *
 * Returns false whenever the menu is closed or the key isn't the menu's to
 * handle, so editor defaults still run.
 */
function handleSlashMenuKeyDown(editor: Editor, view: EditorView, event: KeyboardEvent): boolean {
  const state = slashMenuPluginKey.getState(view.state);
  if (!state?.open) return false;
  const visible = visibleItems(state, editor);
  if (visible.length === 0) {
    // No matching rows: the popover renders nothing, so no key may
    // be swallowed (Enter must still split the paragraph, arrows
    // must still move the caret). Upstream parity ("no_result"
    // state): any key except Backspace also closes the menu —
    // Backspace stays open so shortening the query can re-match.
    if (event.key !== "Backspace") {
      view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { forceClose: true }));
    }
    return false;
  }
  const openSubMenu = openSubMenuOf(state, visible);
  // The ACTIVE row list arrow keys traverse: the open submenu's
  // rows, or the top-level rows when no submenu is open.
  const rows: SlashCommandItem[] = openSubMenu ? openSubMenu.subMenu : visible;
  const index = openSubMenu ? state.subSelectedIndex : state.selectedIndex;

  const patch = (meta: SlashMenuMeta) =>
    view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, meta));
  const move = (delta: 1 | -1) => {
    if (rows.length === 0) return;
    const next = (index + delta + rows.length) % rows.length;
    patch(openSubMenu ? { subSelectedIndex: next } : { selectedIndex: next });
  };
  const chooseItem = (item: SlashCommandItem, itemIndex: number) => {
    if (isSubMenuCommand(item)) {
      // Enter on a submenu row opens it (nested submenus don't
      // exist in the v1 data, so this is only ever top-level).
      if (!openSubMenu) patch({ subMenuOpenIndex: itemIndex, subSelectedIndex: 0 });
      return;
    }
    item.action({ editor, from: state.from, to: state.to });
    view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { forceClose: true }));
  };

  switch (event.key) {
    case "ArrowDown": {
      move(1);
      return true;
    }
    case "ArrowUp": {
      move(-1);
      return true;
    }
    case "Tab": {
      // Upstream parity: Tab = down, Shift+Tab = up.
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
      return true;
    }
    case "ArrowRight": {
      const row = rows[index];
      if (!openSubMenu && row && isSubMenuCommand(row)) {
        patch({ subMenuOpenIndex: index, subSelectedIndex: 0 });
        return true;
      }
      // Not a submenu row — let the caret move.
      return false;
    }
    case "ArrowLeft": {
      if (openSubMenu) {
        // Close the submenu; selection stays on the parent row
        // (selectedIndex is untouched).
        patch({ subMenuOpenIndex: null, subSelectedIndex: 0 });
        return true;
      }
      // Top level — let the caret move.
      return false;
    }
    case "Enter": {
      const chosen = rows[index];
      if (chosen) {
        event.preventDefault();
        chooseItem(chosen, index);
      }
      return true;
    }
    case "Escape": {
      view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { forceClose: true }));
      return true;
    }
    default:
      return false;
  }
}

/**
 * TipTap extension: watches the doc for a `/` typed at the start of an
 * (otherwise-empty-so-far) inline run and tracks the live `/query` range as
 * plugin state. DocEditor's Mount reads that state on each transaction
 * (`slashMenuData`) and draws `SlashMenuPopover` from it.
 */
export const SlashMenu = Extension.create({
  name: "docSlashMenu",

  addKeyboardShortcuts() {
    // See handleSlashMenuKeyDown's doc comment: these bindings exist so the
    // menu's keys beat every other keymap (DocKeymap, TipTap's core
    // Enter→splitBlock). Each synthesizes a minimal event carrying only what
    // the shared handler reads (`key`, `shiftKey`).
    const bind = (key: string, shiftKey = false) => () =>
      handleSlashMenuKeyDown(
        this.editor,
        this.editor.view,
        new KeyboardEvent("keydown", { key, shiftKey }),
      );
    return {
      Enter: bind("Enter"),
      Tab: bind("Tab"),
      "Shift-Tab": bind("Tab", true),
      ArrowUp: bind("ArrowUp"),
      ArrowDown: bind("ArrowDown"),
      ArrowLeft: bind("ArrowLeft"),
      ArrowRight: bind("ArrowRight"),
      Escape: bind("Escape"),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<SlashMenuState>({
        key: slashMenuPluginKey,
        state: {
          init: () => CLOSED_STATE,
          apply(tr, prev) {
            const meta = tr.getMeta(slashMenuPluginKey) as SlashMenuMeta | undefined;
            if (meta?.forceClose) return CLOSED_STATE;
            if (meta && prev.open) return { ...prev, ...meta };

            // A command's `action` (see `insertBlockOfType`/reference-node's
            // mention insertion) runs its OWN `editor.chain()....run()` before
            // the caller (the popover's `RunSlashCommand`, or this plugin's own
            // `handleKeyDown` Enter branch) gets a chance to dispatch the
            // `forceClose` meta transaction. That first transaction can
            // structurally replace the tracked `/query` inline range with a
            // whole new block node (e.g. a heading), which invalidates
            // `prev.from`/`prev.to` — resolving a now-stale position against
            // the NEW doc can land at a depth/offset `Node.textBetween` never
            // expects (crashing with "Cannot read properties of undefined
            // (reading 'nodeSize')" deep inside `Fragment.nodesBetween`).
            // Since a structural edit that invalidates the tracked range means
            // the menu's context is gone regardless, any resolution failure
            // here is treated the same as "close the menu" rather than
            // crashing the whole transaction (and with it, the edit itself).
            try {
              const { selection } = tr;
              if (!selection.empty) return CLOSED_STATE;
              const pos = selection.from;
              const $pos = tr.doc.resolve(pos);
              // A slash in code is code.
              if ($pos.parent.type.spec.code) return CLOSED_STATE;
              const textBefore = $pos.parent.textBetween(0, $pos.parentOffset, undefined, "￼");

              if (!prev.open) {
                // Only open on a literal `/` at the start of the block (or
                // after whitespace) — never mid-word.
                const match = /(^|\s)\/([^\s/]*)$/.exec(textBefore);
                if (!match) return CLOSED_STATE;
                const query = match[2] ?? "";
                const from = pos - query.length - 1;
                return {
                  open: true,
                  from,
                  to: pos,
                  query,
                  selectedIndex: 0,
                  subMenuOpenIndex: null,
                  subSelectedIndex: 0,
                  items: V1_COMMANDS,
                };
              }

              // Already open: keep tracking the query range, or close if the
              // `/` was deleted / cursor moved before it / a space was typed.
              if (pos < prev.from) return CLOSED_STATE;
              const sliceStart = tr.doc.resolve(prev.from);
              const slashText = sliceStart.parent.textBetween(
                sliceStart.parentOffset,
                sliceStart.parentOffset + (pos - prev.from),
                undefined,
                "￼",
              );
              if (!slashText.startsWith("/") || /\s/.test(slashText.slice(1))) {
                return CLOSED_STATE;
              }
              const query = slashText.slice(1);
              if (query === prev.query) return { ...prev, to: pos };
              // A changed query re-filters the rows, so every index resets
              // (and any open submenu closes — its row may not survive).
              return {
                ...prev,
                to: pos,
                query,
                selectedIndex: 0,
                subMenuOpenIndex: null,
                subSelectedIndex: 0,
              };
            } catch {
              return CLOSED_STATE;
            }
          },
        },
        props: {
          handleKeyDown(view, event) {
            // Catch-all path — see handleSlashMenuKeyDown's doc comment for
            // why the primary path is the addKeyboardShortcuts bindings.
            return handleSlashMenuKeyDown(editor, view, event);
          },
        },
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// The menu as data: what DocEditor's Model keeps and the popover draws
// ---------------------------------------------------------------------------

/** The slash menu's plugin state without its command list: what the popover draws from. */
export const SlashMenuData = Schema.Struct({
  open: Schema.Boolean,
  from: Schema.Number,
  to: Schema.Number,
  query: Schema.String,
  selectedIndex: Schema.Number,
  subMenuOpenIndex: Schema.NullOr(Schema.Number),
  subSelectedIndex: Schema.Number,
});
export type SlashMenuData = typeof SlashMenuData.Type;

export const CLOSED_SLASH_MENU: SlashMenuData = {
  open: false,
  from: 0,
  to: 0,
  query: "",
  selectedIndex: 0,
  subMenuOpenIndex: null,
  subSelectedIndex: 0,
};

/** The slash menu's data in an editor state. The closed state is always the same object. */
export const slashMenuData = (state: Editor["state"]): SlashMenuData => {
  const menu = slashMenuPluginKey.getState(state);
  if (!menu?.open) return CLOSED_SLASH_MENU;
  return {
    open: true,
    from: menu.from,
    to: menu.to,
    query: menu.query,
    selectedIndex: menu.selectedIndex,
    subMenuOpenIndex: menu.subMenuOpenIndex,
    subSelectedIndex: menu.subSelectedIndex,
  };
};

/** Whether two menu states draw the same popover. */
export const sameSlashMenu = (a: SlashMenuData, b: SlashMenuData): boolean =>
  a === b ||
  (a.open === b.open && a.from === b.from && a.to === b.to && a.query === b.query &&
    a.selectedIndex === b.selectedIndex && a.subMenuOpenIndex === b.subMenuOpenIndex &&
    a.subSelectedIndex === b.subSelectedIndex);

// ---------------------------------------------------------------------------
// Commands: the popover's writes to the editor
// ---------------------------------------------------------------------------

const SlashMenuPatch = Schema.Struct({
  selectedIndex: Schema.optionalKey(Schema.Number),
  subMenuOpenIndex: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  subSelectedIndex: Schema.optionalKey(Schema.Number),
});

/** Moves the menu's selection or opens and closes its submenu: a meta-only transaction. */
export class PatchSlashMenu extends Command.Service<PatchSlashMenu>()("SlashMenu/PatchSlashMenu", {
  args: { session: Schema.String, patch: SlashMenuPatch },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session, patch }) =>
        Effect.sync(() => {
          const editor = liveEditor(registry, session);
          if (editor === undefined) return;
          editor.view.dispatch(editor.view.state.tr.setMeta(slashMenuPluginKey, patch satisfies SlashMenuMeta));
        });
    }),
  );
}

/**
 * Runs a row's command at the tracked `/query` range and closes the menu.
 * `subIndex` picks a row of the submenu that the top-level row `index` opens.
 */
export class RunSlashCommand extends Command.Service<RunSlashCommand>()("SlashMenu/RunSlashCommand", {
  args: { session: Schema.String, index: Schema.Number, subIndex: Schema.NullOr(Schema.Number) },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session, index, subIndex }) =>
        Effect.sync(() => {
          const editor = liveEditor(registry, session);
          const state = editor === undefined ? undefined : slashMenuPluginKey.getState(editor.state);
          if (editor === undefined || !state?.open) return;
          const row = visibleItems(state, editor)[index];
          const item = subIndex === null ? row : row && isSubMenuCommand(row) ? row.subMenu[subIndex] : undefined;
          if (item === undefined || isSubMenuCommand(item)) return;
          item.action({ editor, from: state.from, to: state.to });
          editor.view.dispatch(editor.view.state.tr.setMeta(slashMenuPluginKey, { forceClose: true } satisfies SlashMenuMeta));
        });
    }),
  );
}

// ---------------------------------------------------------------------------
// Mounts: placing the panels
// ---------------------------------------------------------------------------

// Keeps the keyboard-selected row of a panel scrolled into view.
const scrollSelectedIntoView = (panel: HTMLElement) => {
  const row = panel.querySelector('[data-selected="true"]');
  row?.scrollIntoView?.({ block: "nearest" });
};

/**
 * Places the menu at the `/` trigger range (bottom-start, 6px, flip, shift),
 * and keeps the selected row in view while no submenu is open.
 */
const PlaceSlashMenu = Mount.make(
  "PlaceSlashMenu",
  {
    args: {
      session: Schema.String,
      from: Schema.Number,
      to: Schema.Number,
      /** Changes when the selected top-level row should be scrolled into view; `null` while a submenu is open. */
      scroll: Schema.NullOr(Schema.String),
    },
  },
  (node: HTMLElement, args, changes) =>
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      const editor = liveEditor(registry, args.session);
      if (editor === undefined) return Component.noop;
      let range = { from: args.from, to: args.to };
      const floating = yield* Effect.acquireRelease(
        Effect.sync(() =>
          followFloating(rangeReference(editor, () => range), node, {
            placement: "bottom-start",
            middleware: menuMiddleware(6),
          })
        ),
        (floating) => Effect.sync(() => floating.stop()),
      );
      let scroll: string | null | undefined;
      return yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.from !== range.from || next.to !== range.to) {
            range = { from: next.from, to: next.to };
            floating.update();
          }
          if (next.scroll !== null && next.scroll !== scroll) scrollSelectedIntoView(node);
          scroll = next.scroll;
        })).pipe(Effect.as(Component.noop));
    }),
);

/**
 * Places the submenu to the right of its parent row (right-start, 12px,
 * flipping to the other corners), one step above the menu, and keeps its
 * selected row in view.
 */
const PlaceSlashSubMenu = Mount.make(
  "PlaceSlashSubMenu",
  { args: { row: Schema.String, selected: Schema.Number } },
  (node: HTMLElement, args, changes) =>
    Effect.gen(function*() {
      const anchor = node.parentElement?.querySelector(
        `[data-doc-slash-menu="true"] [data-doc-slash-menu-row="${CSS.escape(args.row)}"]`,
      );
      if (anchor === null || anchor === undefined) return Component.noop;
      node.style.zIndex = "calc(var(--ds-z-popover) + 1)";
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          followFloating(anchor, node, {
            placement: "right-start",
            middleware: menuMiddleware(12, ["right-end", "left-start", "left-end"]),
          })
        ),
        (floating) => Effect.sync(() => floating.stop()),
      );
      return yield* Stream.runForEach(changes, () => Effect.sync(() => scrollSelectedIntoView(node))).pipe(
        Effect.as(Component.noop),
      );
    }),
);

// ---------------------------------------------------------------------------
// The popover
// ---------------------------------------------------------------------------

const GROUP_LABELS: Record<string, string> = {
  Basic: "Basic",
  Blocks: "Blocks",
};

function groupNameOf(item: SlashCommandItem): string {
  if (!item.group) return "";
  const name = item.group.split("_")[1]?.split("@")[0] ?? "";
  return GROUP_LABELS[name] ?? name;
}

/**
 * AFFiNE-style popover container + row styling, shared by the top-level menu
 * and submenus: 280px wide, max 390px tall (scrolling), 8px/4px padding on
 * the overlay-panel background.
 */
const PANEL_CLASS =
  "max-h-97.5 w-70 overflow-y-auto rounded-[var(--radius)] border bg-popover py-2 pl-2 pr-1 text-popover-foreground shadow-[var(--ds-shadow-glass)]";

const SlashMenuPopoverProps = Schema.Struct({
  /** The DocEditor session whose editor the menu writes to. */
  session: Schema.String,
  menu: SlashMenuData,
});
type SlashMenuPopoverProps = typeof SlashMenuPopoverProps.Type;

export const SlashMenuPopoverMessage = UiSchema.TaggedEnum({
  HoveredRow: { index: Schema.Number },
  PressedRow: { index: Schema.Number },
  HoveredSubMenuRow: { index: Schema.Number },
  PressedSubMenuRow: { index: Schema.Number },
  /** A press on the panel's padding or a header: its default is cancelled, so the editor keeps focus. */
  PressedPanel: {},
});
export type SlashMenuPopoverMessage = typeof SlashMenuPopoverMessage.Type;

/**
 * One 44px menu row: 28px bordered icon box, name + single-line truncated
 * description column, and (for submenu rows) a trailing chevron. Hover and
 * keyboard selection share the same `bg-muted` state — mousemove routes
 * hover through the same selection state the keyboard uses, so they can't
 * disagree.
 */
const SlashMenuRow = <M>(
  h: Html.H<M>,
  options: { readonly item: SlashCommandItem; readonly selected: boolean; readonly onMove: M; readonly onPress: M },
) => {
  const { item } = options;
  return h.button
    .attrs({
      type: "button",
      "data-doc-slash-menu-row": item.name,
      "data-selected": String(options.selected),
    })
    .class("flex h-11 w-full cursor-pointer items-center justify-start gap-2.5 rounded-[var(--radius)] px-2 py-0.5 text-left hover:bg-muted data-[selected=true]:bg-muted")
    .on("pointermove", options.onMove)
    .on("mousedown", options.onPress, { preventDefault: true })
    .children(
      h.span
        .attrs({ "data-doc-slash-menu-icon": "true", "aria-hidden": "true" })
        .class("flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius)] border bg-popover")
        .children(item.icon ? item.icon(h, { class: "h-4.5 w-4.5" }) : null),
      h.span.class("flex min-w-0 flex-1 flex-col items-start overflow-hidden").children(
        h.span.class("text-[length:var(--ds-font-size-ui-lg)] text-foreground").children(item.name),
        item.description
          ? h.span.class("w-full truncate text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground").children(item.description)
          : null,
      ),
      isSubMenuCommand(item)
        ? ChevronRightIcon(h, { "aria-hidden": "true", class: "ml-auto h-4 w-4 shrink-0 text-muted-foreground" })
        : null,
    );
};

const SlashMenuPopoverDef = Html.component({
  name: "SlashMenuPopover",
  props: SlashMenuPopoverProps,
  model: Schema.Null,
  message: SlashMenuPopoverMessage,
});

/**
 * Floating popup for the slash menu — DocEditor draws it from the menu's
 * plugin state while the menu is open. It sits at the `/` trigger position
 * (PlaceSlashMenu: `posToDOMRect` + floating-ui), and renders the
 * fuzzy-filtered, grouped command list in AFFiNE's visual style (group
 * headers hidden while searching; submenu rows open a second panel to the
 * right). Rows act on mousedown with the default cancelled, so the editor
 * keeps focus and the command lands at the tracked range. It renders nothing
 * when no row matches the query.
 */
export const SlashMenuPopoverNoDeps = SlashMenuPopoverDef.make({
  init: () => null,
  update: {
    HoveredRow: ($, { index }) => {
      const { menu, session } = $.props;
      const row = rowsFor(menu.query)[index];
      // Hovering a submenu row opens it; hovering any other row closes
      // whatever submenu was open.
      const wantSubMenu = row && isSubMenuCommand(row) ? index : null;
      if (menu.selectedIndex === index && menu.subMenuOpenIndex === wantSubMenu) return $.model;
      return $.run(PatchSlashMenu.make({
        session,
        patch: { selectedIndex: index, subMenuOpenIndex: wantSubMenu, subSelectedIndex: 0 },
      }));
    },
    PressedRow: ($, { index }) => {
      const row = rowsFor($.props.menu.query)[index];
      if (row === undefined) return $.model;
      return isSubMenuCommand(row)
        ? $.run(PatchSlashMenu.make({
          session: $.props.session,
          patch: { selectedIndex: index, subMenuOpenIndex: index, subSelectedIndex: 0 },
        }))
        : $.run(RunSlashCommand.make({ session: $.props.session, index, subIndex: null }));
    },
    HoveredSubMenuRow: ($, { index }) =>
      index === $.props.menu.subSelectedIndex
        ? $.model
        : $.run(PatchSlashMenu.make({ session: $.props.session, patch: { subSelectedIndex: index } })),
    PressedSubMenuRow: ($, { index }) => {
      const parent = $.props.menu.subMenuOpenIndex;
      return parent === null
        ? $.model
        : $.run(RunSlashCommand.make({ session: $.props.session, index: parent, subIndex: index }));
    },
    PressedPanel: ($) => $.model,
  },
  view: (h) => {
    const { menu, session } = h.props;
    const visible = rowsFor(menu.query);
    // No matching rows: nothing to draw (an empty text node holds the place).
    if (!menu.open || visible.length === 0) return h.text("");
    const searching = menu.query.length > 0;
    const openSubMenu = openSubMenuOf(menu, visible);

    let lastGroup = "";
    const rows = visible.map((item, index) => {
      // Group headers are hidden entirely while searching (upstream
      // `searching` behavior) — the filtered rows render flat.
      const group = searching ? "" : groupNameOf(item);
      const showHeader = !searching && group !== lastGroup && group !== "";
      lastGroup = group;
      return h.div.key(`${item.name}-${index}`).children(
        showHeader
          ? h.div
            .attr("data-doc-slash-menu-group", group)
            .class("px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-medium text-muted-foreground")
            .children(group)
          : null,
        SlashMenuRow(h, {
          item,
          selected: index === menu.selectedIndex,
          onMove: SlashMenuPopoverMessage.HoveredRow({ index }),
          onPress: SlashMenuPopoverMessage.PressedRow({ index }),
        }),
      );
    });

    const panel = h.div
      .key("menu")
      .attr("data-doc-slash-menu", "true")
      .class(`z-[var(--ds-z-popover)] ${PANEL_CLASS}`)
      // Cancelled so clicks on padding/headers never blur the editor.
      .on("mousedown", SlashMenuPopoverMessage.PressedPanel(), { preventDefault: true })
      .onMount(PlaceSlashMenu({
        session,
        from: menu.from,
        to: menu.to,
        scroll: menu.subMenuOpenIndex === null ? `${menu.selectedIndex}:${menu.query}` : null,
      }))
      .children(h.div.children(rows));

    const subMenu = openSubMenu && menu.subMenuOpenIndex !== null
      ? h.div
        .key(`submenu-${menu.subMenuOpenIndex}`)
        .attr("data-doc-slash-submenu", "true")
        .class(PANEL_CLASS)
        // Keep the editor focused, matching the row-level handlers.
        .on("mousedown", SlashMenuPopoverMessage.PressedPanel(), { preventDefault: true })
        .onMount(PlaceSlashSubMenu({ row: openSubMenu.name, selected: menu.subSelectedIndex }))
        .children(
          openSubMenu.subMenu.map((item, index) =>
            SlashMenuRow(h, {
              item,
              selected: index === menu.subSelectedIndex,
              onMove: SlashMenuPopoverMessage.HoveredSubMenuRow({ index }),
              onPress: SlashMenuPopoverMessage.PressedSubMenuRow({ index }),
            }).key(`${item.name}-${index}`)
          ),
        )
      : null;

    return Fragment(h, { slots: { children: [panel, subMenu] } });
  },
});

/** The slash menu's popover, with the Commands it writes the editor through. DocEditor provides the registry. */
export const SlashMenuPopover = SlashMenuPopoverNoDeps.pipe(
  Component.provide([PatchSlashMenu.layer, RunSlashCommand.layer]),
);
