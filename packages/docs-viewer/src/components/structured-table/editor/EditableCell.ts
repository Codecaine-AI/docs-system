import { Editor, Extension, Node, getSchema } from "@tiptap/core";
import { DOMSerializer, type Schema } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import type { TableCell } from "@codecaine-ai/docs-model";
import { INLINE_CODE_CLASSES } from "../../../render/block-classes";
import { cn } from "../../../ui/cn";
import { DocCode, DocItalic, DocStrike } from "../../rich-text/editor-marks";
import type { PMNode } from "../../../editor/core/convert";
import { pmDocToTableCell, tableCellEquals, tableCellToPMDoc } from "../cell-content";
import { WHOLE_CHIP_MAX_CHARS } from "../column-layout";
import { WHOLE_CHIP_CLASSES, applyWholeChips } from "../../mono-breaks";
import { TABLE_CELL_MIN_HEIGHT_CLASS } from "../table-classes";
import { placeCaretAtEnd } from "./caret";
import { HEADER_ROW, resolveNavigation, type CellNavigation, type CellPosition } from "./geometry";
import type { TableData } from "./mutations";

/**
 * The cell editors of an edit-mode structured-table grid. TableGrid draws each
 * cell as a rich-text island inside the node view's non-editable wrapper: a
 * wrapper div (`relative cursor-text`, the header's ghost placeholder inside
 * it) around the cell element. `attachCellEditors` runs those islands for
 * one `<table>`; TableGrid's AttachCellEditors Mount calls it.
 *
 * In edit mode each cell hosts its OWN tiny TipTap instance (single-paragraph
 * doc; bold/italic/strike/inline-code/link marks — the exact mark set and
 * StarterKit config the main editor uses, so shortcuts and markdown input
 * rules behave identically). The node view's `stopEvent` keeps events from
 * an editable island away from the OUTER ProseMirror editor; the table's
 * listeners stopPropagation as well so editor-level listeners above the
 * node view (window keymaps, slash menu) never fire while typing here.
 * Commits are debounced while typing so the editor's auto-save catches
 * mid-typing changes, and flushed on blur/Tab/Enter/Escape.
 *
 * The mini editor is LAZY: a big table would otherwise mount one ProseMirror
 * per cell (a 1,400-cell doc froze the page ~1 s on mount and ~650 ms on
 * teardown). An idle edit-mode cell is a focusable element holding the exact
 * markup the editor would render (renderStaticCellInto); the editor mounts
 * INTO that same element when the pointer rests on it for HOVER_DWELL_MS (a
 * sweep across the table mounts nothing), on pointerdown, or when it takes
 * focus (Tab, grid navigation, focusCellElement), and is released at idle
 * once the cell is neither focused nor hovered. The element itself never
 * changes, so overlay measurements and focus checks hold the same node
 * throughout.
 */

const COMMIT_DEBOUNCE_MS = 300;

/** How long the pointer must rest on one idle cell before its editor mounts; leaving earlier cancels it. */
export const HOVER_DWELL_MS = 120;

/** How long after blur/leave an unused cell editor may wait for the browser to go idle before it is released anyway. */
const RELEASE_IDLE_TIMEOUT_MS = 1000;
/** Fallback delay where requestIdleCallback is missing (Safari). */
const RELEASE_FALLBACK_MS = 200;

/**
 * The classes the plaintext island carried, on the cell element in both of
 * its states (the focus ring lives on the enclosing th/td via :focus-within).
 * `relative` restates the `.ProseMirror` rule's position for the idle cell.
 * `whitespace-pre-wrap` matches what a LIVE cell computes: TipTap's
 * `.ProseMirror [contenteditable="false"] [contenteditable="true"]` rule
 * (pre-wrap) outranks the `.ProseMirror` break-spaces rule for an editor
 * nested in the node view, so idle and live cells wrap spaces the same way.
 */
export const CELL_TEXT_CLASSES = cn(
  TABLE_CELL_MIN_HEIGHT_CLASS,
  "relative whitespace-pre-wrap break-words rounded-[var(--radius)] outline-none cursor-text",
);

/** The positional accessible name of a cell (row moves renumber cells). */
export function cellLabel(row: number, col: number): string {
  return row === HEADER_ROW ? `Column ${col + 1} header` : `Row ${row + 1}, column ${col + 1}`;
}

/** Mini-editor lookup by its cell element — used by the grid's programmatic focus routing and by tests. Undefined while the cell is idle (no editor mounted). */
const CELL_EDITORS = new WeakMap<HTMLElement, Editor>();

/** Per-cell "mount your editor now" hooks, keyed by the same cell element. */
const CELL_ACTIVATORS = new WeakMap<HTMLElement, () => Editor | null>();

/** The running cell editors of each table. */
const TABLES = new WeakMap<Element, CellEditors>();

export function getCellEditor(element: HTMLElement): Editor | undefined {
  return CELL_EDITORS.get(element);
}

/**
 * The cell's live editor, mounting it first if the cell is idle. Returns
 * undefined for elements that are not edit-mode cells.
 */
export function ensureCellEditor(element: HTMLElement): Editor | undefined {
  const live = CELL_EDITORS.get(element);
  if (live && !live.isDestroyed) return live;
  return CELL_ACTIVATORS.get(element)?.() ?? undefined;
}

/** Focus a cell island with the caret ready at the end of its text — grid navigation and the node view's post-add focus routing. */
export function focusCellElement(element: HTMLElement) {
  // Rich cells route through their mini editor so ProseMirror's own
  // selection state moves with the DOM caret (an idle cell mounts its editor
  // first); the DOM-range path stays as the fallback for any plain element.
  const editor = ensureCellEditor(element);
  if (editor && !editor.isDestroyed) {
    // focus("end") places the PM selection synchronously but defers the DOM
    // focus a frame (TipTap's rAF) — view.focus() makes it land NOW, so
    // grid navigation reads coherent focus state immediately.
    editor.commands.focus("end");
    editor.view.focus();
    return;
  }
  element.focus();
  placeCaretAtEnd(element);
}

/** A cell edit the furniture flushed before a structural change. */
export type FlushedCellEdit = { row: number; col: number; value: TableCell };

/**
 * Commits the focused cell's pending edit of this table, if any, and blurs
 * the cell. A structural change under a focused cell would otherwise leave the
 * island showing pre-change text that its blur or debounce later commits at
 * its grid position, clobbering the moved data. The caller applies the
 * returned edit before its own change.
 */
export function flushCellEdit(table: Element | null): FlushedCellEdit | null {
  return table === null ? null : TABLES.get(table)?.flush() ?? null;
}

/** The edits of this table's cells that its data does not have yet. No cell loses its focus. */
export function takePendingCellEdits(table: Element | null): FlushedCellEdit[] {
  return table === null ? [] : TABLES.get(table)?.takePending() ?? [];
}

/** Run `callback` when the main thread is idle; returns a cancel function. */
function scheduleIdle(callback: () => void): () => void {
  const requestIdle = globalThis.requestIdleCallback;
  if (typeof requestIdle === "function") {
    const handle = requestIdle(callback, { timeout: RELEASE_IDLE_TIMEOUT_MS });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(callback, RELEASE_FALLBACK_MS);
  return () => clearTimeout(handle);
}

function cellEditorAttributes(ariaLabel: string): Record<string, string> {
  return {
    class: CELL_TEXT_CLASSES,
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": ariaLabel,
  };
}

let cellSchemaCache: { schema: Schema; serializer: DOMSerializer } | null = null;

/** The mini editor's schema (built once from the same extension set) and its DOM serializer. */
function cellSchema() {
  if (!cellSchemaCache) {
    const schema = getSchema(buildCellExtensions({ current: null }));
    cellSchemaCache = { schema, serializer: DOMSerializer.fromSchema(schema) };
  }
  return cellSchemaCache;
}

/**
 * Render a cell value into `element` as the mounted editor would: the same
 * schema's toDOM output (a `<p>` with the same mark elements and classes),
 * plus ProseMirror's trailing `<br>` hack for an empty paragraph or one that
 * ends in a hard break, so swapping the editor in or out moves no pixels.
 */
export function renderStaticCellInto(element: HTMLElement, value: TableCell) {
  const { schema, serializer } = cellSchema();
  const document = element.ownerDocument;
  const doc = schema.nodeFromJSON(tableCellToPMDoc(value));
  const fragment = serializer.serializeFragment(doc.content, { document });
  const paragraph = fragment.firstChild;
  if (paragraph && (!paragraph.lastChild || paragraph.lastChild.nodeName === "BR")) {
    const trailing = document.createElement("br");
    trailing.className = "ProseMirror-trailingBreak";
    paragraph.appendChild(trailing);
  }
  // The read cell's code rule (cell-render.ts): a short chip stays whole and breaks only at a list separator.
  applyWholeChips(fragment, WHOLE_CHIP_MAX_CHARS);
  element.replaceChildren(fragment);
}

/** Put back the idle cell's attributes after ProseMirror (which leaves its own on a mounted element) is destroyed. */
function restoreIdleAttributes(element: HTMLElement, ariaLabel: string) {
  element.removeAttribute("contenteditable");
  element.removeAttribute("translate");
  element.className = CELL_TEXT_CLASSES;
  element.setAttribute("role", "textbox");
  element.setAttribute("aria-multiline", "true");
  element.setAttribute("aria-label", ariaLabel);
}

/** Single-paragraph document: a cell is one flow of rich text; in-cell newlines are hard breaks, never extra paragraphs. */
const CellDocument = Node.create({ name: "doc", topNode: true, content: "paragraph" });

type CellHandlers = {
  commit: () => void;
  navigate: (move: CellNavigation) => void;
  undo: () => void;
  redo: () => void;
};

/**
 * Cell keymap. Tab/Shift-Tab/Enter commit + hand navigation to the grid;
 * Escape commits + blurs; Shift-Enter stays with the HardBreak extension
 * (an in-cell newline, preserving the plaintext island's behavior).
 * Mod-Z/Mod-Shift-Z/Mod-Y commit the pending edit, then run the OUTER
 * editor's history — the mini editor registers no history of its own
 * (StarterKit `undoRedo: false`), so undo/redo stays document-level; the
 * bindings still return true so the browser's native contenteditable undo
 * never fires either. Mod-A needs no binding: TipTap core's own Mod-A
 * select-all is scoped to this editor's single-paragraph doc.
 */
function cellKeymap(handlers: { readonly current: CellHandlers | null }) {
  const run = (action: (h: CellHandlers) => void) => () => {
    const h = handlers.current;
    if (h) action(h);
    return true;
  };
  return Extension.create({
    name: "cellKeymap",
    addKeyboardShortcuts() {
      return {
        Tab: run((h) => {
          h.commit();
          h.navigate("next");
        }),
        "Shift-Tab": run((h) => {
          h.commit();
          h.navigate("previous");
        }),
        Enter: run((h) => {
          h.commit();
          h.navigate("down");
        }),
        Escape: ({ editor }) => {
          handlers.current?.commit();
          // Direct DOM blur, not commands.blur() — TipTap defers that a
          // frame (rAF), and the blur must land synchronously so focus
          // state is coherent for whatever the keystroke's caller does next
          // (matches the old island's elementRef.blur()).
          (editor.view.dom as HTMLElement).blur();
          return true;
        },
        "Mod-z": run((h) => {
          h.commit();
          h.undo();
        }),
        "Mod-Shift-z": run((h) => {
          h.commit();
          h.redo();
        }),
        "Mod-y": run((h) => {
          h.commit();
          h.redo();
        }),
      };
    },
  });
}

/**
 * The cell's extension set mirrors DocEditor's StarterKit config for the
 * shared pieces so mark behavior matches the main editor exactly:
 * - inline `code` is DocCode (keeps bold/italic/strike/link on code runs)
 *   with the same Notion-style chip classes as the read surface;
 * - italic/strike re-register WITHOUT markdown typing shortcuts (DocItalic/
 *   DocStrike — bold + inline code are the only auto-converting marks, per
 *   the main editor's policy);
 * - link keeps autolink/openOnClick off like the main editor, so a click on
 *   a link bubbles to the host as a main-editor link's does (settleCellLinkClick
 *   opens it only when no host takes the click), but linkOnPaste ON: the main editor turns it off only because its own
 *   LinkEditor paste plugin owns paste-URL-over-selection, and cells have no
 *   link UI in v1 — the stock extension supplies the same Notion semantics.
 * Everything block-level is disabled; `undoRedo: false` is load-bearing (see
 * cellKeymap).
 */
function buildCellExtensions(handlers: { readonly current: CellHandlers | null }) {
  return [
    CellDocument,
    StarterKit.configure({
      blockquote: false,
      bulletList: false,
      code: false,
      codeBlock: false,
      document: false,
      dropcursor: false,
      gapcursor: false,
      heading: false,
      horizontalRule: false,
      italic: false,
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        HTMLAttributes: { class: "text-primary underline underline-offset-2" },
      },
      listItem: false,
      listKeymap: false,
      orderedList: false,
      strike: false,
      trailingNode: false,
      underline: false,
      undoRedo: false,
    }),
    // Live code runs never break, like a read cell's short chip. A mark cannot see its text's length,
    // so the live editor does not split list chips at a separator; the idle cell does (renderStaticCellInto).
    DocCode.configure({ HTMLAttributes: { class: `${INLINE_CODE_CLASSES} ${WHOLE_CHIP_CLASSES}` } }),
    DocItalic,
    DocStrike,
    cellKeymap(handlers),
  ];
}

/** What the cell editors of one table report to its grid. */
export interface CellEditorEvents {
  readonly commit: (row: number, col: number, value: TableCell) => void;
  /** Focus/blur of a cell, so the grid reports the focused cell (focus notches; the whole-cell ring lives on the enclosing th/td). */
  readonly focus: (row: number, col: number, focused: boolean) => void;
  /** The live editor's emptiness (drives the header placeholder); null once the editor is released. */
  readonly liveEmpty: (row: number, col: number, empty: boolean | null) => void;
  /** Mod-Z/Mod-Shift-Z/Mod-Y inside a cell, after its pending edit committed. */
  readonly undo: () => void;
  readonly redo: () => void;
}

/** The cell editors of one table, as `attachCellEditors` returns them. */
export interface CellEditors {
  /**
   * Follows new table data: idle cells redraw, clean live cells take the new value, new cells join, gone cells go.
   * `afterHistory` says an undo or redo ran: a cell that holds a value the data lacks takes the data's.
   */
  readonly sync: (data: TableData, afterHistory?: boolean) => void;
  readonly flush: () => FlushedCellEdit | null;
  /** Every edit the grid's data does not have yet, typed or committed. The cells keep their focus. */
  readonly takePending: () => FlushedCellEdit[];
  readonly destroy: () => void;
}

interface Grid {
  readonly doc: Document;
  readonly events: CellEditorEvents;
  data: TableData;
  readonly cellAt: (position: CellPosition) => HTMLElement | undefined;
}

/** One edit-mode cell: its element, its committed value and its lazy editor. */
class Cell {
  editor: Editor | null = null;
  private commitTimer: ReturnType<typeof setTimeout> | null = null;
  private dwellTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelReleaseHandle: (() => void) | null = null;
  private hovered = false;
  private liveEmpty: boolean | null = null;
  /** The value the grid gave last; a new one runs the value sync. */
  private given: TableCell;
  private readonly handlers: { current: CellHandlers };

  constructor(
    readonly element: HTMLElement,
    readonly wrapper: HTMLElement,
    public row: number,
    public col: number,
    /** The committed value: what the grid gave, or the last edit this cell committed. */
    private value: TableCell,
    private readonly grid: Grid,
  ) {
    this.given = value;
    this.handlers = {
      current: {
        commit: () => this.commit(),
        navigate: (move) => this.navigate(move),
        undo: () => this.grid.events.undo(),
        redo: () => this.grid.events.redo(),
      },
    };
    renderStaticCellInto(element, value);
    CELL_ACTIVATORS.set(element, () => this.activate());
  }

  private get label() {
    return cellLabel(this.row, this.col);
  }

  move(row: number, col: number) {
    if (row === this.row && col === this.col) return;
    this.row = row;
    this.col = col;
    // Keep the positional aria-label current on a live editor; the idle element takes it from the view.
    const editor = this.editor;
    if (editor && !editor.isDestroyed) {
      editor.setOptions({ editorProps: { attributes: cellEditorAttributes(this.label) } });
    }
  }

  private clearPending() {
    if (this.commitTimer) {
      clearTimeout(this.commitTimer);
      this.commitTimer = null;
    }
  }

  /** The live editor's content when it differs from the committed value, which it then becomes. */
  takePending(): TableCell | null {
    this.clearPending();
    const editor = this.editor;
    if (!editor || editor.isDestroyed) return null;
    const next = pmDocToTableCell(editor.getJSON() as PMNode);
    if (tableCellEquals(next, this.value)) return null;
    this.value = next;
    return next;
  }

  /** The committed value when the grid has not given it back yet, with the live editor's content taken in. */
  takeUndrawn(): TableCell | null {
    this.takePending();
    return tableCellEquals(this.value, this.given) ? null : this.value;
  }

  commit() {
    const next = this.takePending();
    if (next !== null) this.grid.events.commit(this.row, this.col, next);
  }

  private scheduleCommit() {
    this.clearPending();
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null;
      this.commit();
    }, COMMIT_DEBOUNCE_MS);
  }

  private navigate(move: CellNavigation) {
    const target = resolveNavigation({ row: this.row, col: this.col }, move, this.grid.data);
    if (!target) return;
    const element = this.grid.cellAt(target);
    if (element) focusCellElement(element);
  }

  private setLiveEmpty(empty: boolean | null) {
    if (empty === this.liveEmpty) return;
    this.liveEmpty = empty;
    this.grid.events.liveEmpty(this.row, this.col, empty);
  }

  private cancelDwell() {
    if (this.dwellTimer) {
      clearTimeout(this.dwellTimer);
      this.dwellTimer = null;
    }
  }

  private cancelRelease() {
    this.cancelReleaseHandle?.();
    this.cancelReleaseHandle = null;
  }

  // Tear the editor down and put the idle markup back. Commits first, so an
  // edit made without focus (programmatic) is never dropped.
  private release() {
    this.cancelRelease();
    const editor = this.editor;
    if (!editor) return;
    this.commit();
    this.clearPending();
    this.editor = null;
    CELL_EDITORS.delete(this.element);
    editor.destroy();
    restoreIdleAttributes(this.element, this.label);
    renderStaticCellInto(this.element, this.value);
    this.setLiveEmpty(null);
  }

  // Release once the browser is idle, unless the cell is focused or hovered
  // again by then (the next blur/leave schedules another try).
  private scheduleRelease() {
    this.cancelRelease();
    this.cancelReleaseHandle = scheduleIdle(() => {
      this.cancelReleaseHandle = null;
      if (!this.editor) return;
      if (this.hovered || this.grid.doc.activeElement === this.element) return;
      this.release();
    });
  }

  // Mount the mini editor into the cell element (idempotent). The element
  // keeps its identity, so every measurement and focus check stays valid.
  activate(): Editor | null {
    const existing = this.editor;
    if (existing && !existing.isDestroyed) return existing;
    const element = this.element;
    this.cancelDwell();
    this.cancelRelease();
    element.replaceChildren();
    const editor = new Editor({
      element: { mount: element },
      extensions: buildCellExtensions(this.handlers),
      content: tableCellToPMDoc(this.value) as unknown as Record<string, unknown>,
      editorProps: { attributes: cellEditorAttributes(this.label) },
      onUpdate: () => this.scheduleCommit(),
      onTransaction: ({ editor: current }) => this.setLiveEmpty(current.isEmpty),
      onFocus: () => {
        this.cancelRelease();
        this.grid.events.focus(this.row, this.col, true);
      },
      onBlur: () => {
        this.commit();
        this.grid.events.focus(this.row, this.col, false);
        this.scheduleRelease();
      },
    });
    this.editor = editor;
    CELL_EDITORS.set(element, editor);
    this.setLiveEmpty(editor.isEmpty);
    return editor;
  }

  /**
   * Idle cells redraw their markup from the value. A live cell never has its
   * content touched while it holds a PENDING local edit — typing and
   * reconciliation can't fight over the caret. A focused cell whose content
   * still equals the previously committed value is CLEAN, though: structural
   * moves and undo/redo may legitimately change its value out from under it,
   * so sync the editor anyway and drop the caret at the end of the new text.
   */
  receive(value: TableCell, force: boolean) {
    // A commit that an undo reverted before it was drawn leaves the given value as it was, and this cell's ahead of it.
    if (value === this.given && (!force || (!this.editor && value === this.value))) return;
    this.given = value;
    const previousCommitted = this.value;
    this.value = value;
    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      renderStaticCellInto(this.element, value);
      return;
    }
    const current = pmDocToTableCell(editor.getJSON() as PMNode);
    if (tableCellEquals(current, value)) return;
    if (!force && editor.view.hasFocus() && !tableCellEquals(current, previousCommitted)) return;
    this.clearPending();
    const wasFocused = editor.view.hasFocus();
    editor.commands.setContent(tableCellToPMDoc(value) as unknown as Record<string, unknown>, {
      emitUpdate: false,
    });
    if (wasFocused) editor.commands.focus("end");
  }

  // A mouse resting HOVER_DWELL_MS on the cell mounts the editor BEFORE
  // the click, so the click's caret placement, drag selection and
  // double-click are the browser's own. Passing over never mounts.
  pointerEnter(pointerType: string) {
    if (pointerType === "touch") return;
    this.hovered = true;
    if (this.editor) {
      this.cancelRelease();
      return;
    }
    this.cancelDwell();
    this.dwellTimer = setTimeout(() => {
      this.dwellTimer = null;
      if (this.hovered) this.activate();
    }, HOVER_DWELL_MS);
  }

  pointerLeave() {
    this.hovered = false;
    this.cancelDwell();
    if (this.editor && this.grid.doc.activeElement !== this.element) this.scheduleRelease();
  }

  // No hover first (touch, pen, a table that appeared under a still
  // pointer): mount on pointerdown and place the caret at the press.
  pointerDown(event: PointerEvent) {
    this.cancelDwell();
    if (this.editor) return;
    if (cellLinkAt(event.target)) return;
    const editor = this.activate();
    if (!editor) return;
    const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (at) editor.commands.setTextSelection(at.pos);
    else selectEnd(editor);
    editor.view.focus();
  }

  // Keyboard or programmatic focus on an idle cell: mount the editor in
  // place and hand it the focus, caret at the end of the text.
  focusIn() {
    if (this.editor) return;
    const editor = this.activate();
    if (editor) focusEditorAtEnd(editor);
  }

  destroy() {
    this.cancelRelease();
    this.cancelDwell();
    this.clearPending();
    const editor = this.editor;
    this.editor = null;
    CELL_ACTIVATORS.delete(this.element);
    CELL_EDITORS.delete(this.element);
    editor?.destroy();
  }
}

/**
 * Whether the row or column at `index` gave its place to another one: it changed, and either the
 * count changed too or its old content now sits at another index.
 */
function gavePlace(before: ReadonlyArray<TableCell[]>, after: ReadonlyArray<TableCell[]>, index: number): boolean {
  const old = before[index];
  const same = (line: TableCell[] | undefined) =>
    line !== undefined && old !== undefined && line.length === old.length &&
    line.every((value, at) => tableCellEquals(value, old[at]!));
  if (old === undefined || same(after[index])) return false;
  return before.length !== after.length || after.some((line, at) => same(line) && !same(before[at]));
}

/** The cell's wrapper and its cell element in a th/td of an edit-mode grid. */
function cellElementsOf(box: Element): { wrapper: HTMLElement; element: HTMLElement } | null {
  const element = box.querySelector<HTMLElement>('[role="textbox"]');
  const wrapper = element?.parentElement;
  return element && wrapper ? { wrapper, element } : null;
}

/**
 * Runs the cell editors of one edit-mode `<table>` drawn by TableGrid. It
 * listens on the table for the cells' pointer, focus, key, paste and link
 * events, and keeps one Cell per cell element. `sync` follows new data.
 */
export function attachCellEditors(
  table: HTMLTableElement,
  initial: TableData,
  events: CellEditorEvents,
): CellEditors {
  const doc = table.ownerDocument;
  const byElement = new Map<HTMLElement, Cell>();
  const byWrapper = new Map<HTMLElement, Cell>();
  const grid: Grid = {
    doc,
    events,
    data: initial,
    cellAt: ({ row, col }) => {
      const tr = row === HEADER_ROW
        ? table.querySelector(":scope > thead > tr")
        : table.querySelector(":scope > tbody")?.children[row];
      const box = tr?.children[col];
      return box ? cellElementsOf(box)?.element : undefined;
    },
  };

  const valueAt = (data: TableData, row: number, col: number): TableCell =>
    (row === HEADER_ROW ? data.columns[col] : data.rows[row]?.[col]) ?? "";

  const sync = (data: TableData, afterHistory = false) => {
    const before = grid.data;
    grid.data = data;
    // Text typed for a row or column that an outside edit moved must not commit to the one now in its
    // place. The furniture flushes a cell before its own structural changes, so those lose nothing.
    const replaced = (row: number, col: number) =>
      gavePlace(before.rows, data.rows, row) ||
      gavePlace(before.columns.map((column) => [column]), data.columns.map((column) => [column]), col);
    const seen = new Set<HTMLElement>();
    const visit = (box: Element, row: number, col: number) => {
      const found = cellElementsOf(box);
      if (!found) return;
      seen.add(found.element);
      const known = byElement.get(found.element);
      if (known) {
        known.move(row, col);
        known.receive(valueAt(data, row, col), afterHistory || (known.editor !== null && replaced(row, col)));
        return;
      }
      const cell = new Cell(found.element, found.wrapper, row, col, valueAt(data, row, col), grid);
      byElement.set(found.element, cell);
      byWrapper.set(found.wrapper, cell);
    };
    const head = table.querySelector(":scope > thead > tr");
    if (head) for (let col = 0; col < head.children.length; col++) visit(head.children[col]!, HEADER_ROW, col);
    const body = table.querySelector(":scope > tbody");
    if (body) {
      for (let row = 0; row < body.children.length; row++) {
        const tr = body.children[row]!;
        for (let col = 0; col < tr.children.length; col++) visit(tr.children[col]!, row, col);
      }
    }
    for (const [element, cell] of byElement) {
      if (seen.has(element)) continue;
      cell.destroy();
      byElement.delete(element);
      byWrapper.delete(cell.wrapper);
    }
  };

  // The cell whose wrapper holds the target, if any.
  const cellOf = (target: EventTarget | null): Cell | undefined => {
    for (let node = target instanceof Element ? target : null; node && node !== table; node = node.parentElement) {
      const cell = node instanceof HTMLElement ? byWrapper.get(node) : undefined;
      if (cell) return cell;
    }
    return undefined;
  };
  const crosses = (cell: Cell, related: EventTarget | null) =>
    !(related instanceof globalThis.Node && cell.wrapper.contains(related));

  const onPointerOver = (event: PointerEvent) => {
    const cell = cellOf(event.target);
    if (cell && crosses(cell, event.relatedTarget)) cell.pointerEnter(event.pointerType);
  };
  const onPointerOut = (event: PointerEvent) => {
    const cell = cellOf(event.target);
    if (cell && crosses(cell, event.relatedTarget)) cell.pointerLeave();
  };
  const onPointerDown = (event: PointerEvent) => cellOf(event.target)?.pointerDown(event);
  const onFocusIn = (event: FocusEvent) => {
    const cell = event.target instanceof HTMLElement ? byElement.get(event.target) : undefined;
    cell?.focusIn();
  };
  // stopPropagation keeps the keystroke/paste/mousedown from editor-level
  // listeners above the node view (window keymaps, menus); the OUTER
  // ProseMirror never sees events from an editable island thanks to the node
  // view's stopEvent.
  const onContained = (event: Event) => {
    if (cellOf(event.target)) event.stopPropagation();
  };
  // A press on a link never starts the edit: the capture phase runs before
  // the live editor's own mousedown, so no caret lands and no focus moves.
  // That holds for the two buttons that open a link, the main one and the
  // middle one: a focus would mount the editor over an idle cell's link
  // before its click arrives. A press anywhere else edits.
  const onMouseDownCapture = (event: MouseEvent) => {
    if (event.button > 1 || !cellOf(event.target) || !cellLinkAt(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // The click on a link (`auxclick` for the middle button) bubbles on
  // untouched, so a host that listens above the editor can open the link
  // its own way.
  const onClickCapture = (event: MouseEvent) => {
    if (cellOf(event.target)) settleCellLinkClick(event);
  };

  table.addEventListener("pointerover", onPointerOver);
  table.addEventListener("pointerout", onPointerOut);
  table.addEventListener("pointerdown", onPointerDown);
  table.addEventListener("focus", onFocusIn, true);
  table.addEventListener("keydown", onContained);
  table.addEventListener("paste", onContained);
  table.addEventListener("mousedown", onContained);
  table.addEventListener("mousedown", onMouseDownCapture, true);
  table.addEventListener("click", onClickCapture, true);
  table.addEventListener("auxclick", onClickCapture, true);

  sync(initial);

  const editors: CellEditors = {
    sync,
    flush: () => {
      const active = doc.activeElement;
      const cell = active instanceof HTMLElement ? byElement.get(active) : undefined;
      if (!cell || !(active instanceof HTMLElement)) return null;
      const value = cell.takePending();
      active.blur();
      return value === null ? null : { row: cell.row, col: cell.col, value };
    },
    takePending: () =>
      [...byElement.values()].flatMap((cell) => {
        const value = cell.takeUndrawn();
        return value === null ? [] : [{ row: cell.row, col: cell.col, value }];
      }),
    destroy: () => {
      table.removeEventListener("pointerover", onPointerOver);
      table.removeEventListener("pointerout", onPointerOut);
      table.removeEventListener("pointerdown", onPointerDown);
      table.removeEventListener("focus", onFocusIn, true);
      table.removeEventListener("keydown", onContained);
      table.removeEventListener("paste", onContained);
      table.removeEventListener("mousedown", onContained);
      table.removeEventListener("mousedown", onMouseDownCapture, true);
      table.removeEventListener("click", onClickCapture, true);
      table.removeEventListener("auxclick", onClickCapture, true);
      for (const cell of byElement.values()) cell.destroy();
      byElement.clear();
      byWrapper.clear();
      if (TABLES.get(table) === editors) TABLES.delete(table);
    },
  };
  TABLES.set(table, editors);
  return editors;
}

/** The link (an `<a href>`) under an event target inside a cell, if any. */
function cellLinkAt(target: EventTarget | null): HTMLAnchorElement | null {
  if (!target || typeof (target as Element).closest !== "function") return null;
  return (target as Element).closest<HTMLAnchorElement>("a[href]");
}

/**
 * True for the clicks that open a link, in the main editor of a host that
 * opens links and here: the main button, alone or with ⌘ or Ctrl, and the
 * middle button. Shift and Alt extend or change a text selection, so a click
 * with either one opens nothing. Nor does a click on a link that a text
 * selection covers: a host leaves that click to the selection, so the cell
 * must not open the link behind the host's back.
 */
function clickOpensLink(click: MouseEvent, link: HTMLAnchorElement): boolean {
  if (click.shiftKey || click.altKey) return false;
  const selection = link.ownerDocument.getSelection();
  return !selection || selection.isCollapsed || !selection.containsNode(link, true);
}

/**
 * Settle a click on a cell link once every host listener has seen it. A host
 * takes the click as it takes a main-editor link's click: it calls
 * preventDefault and opens the link its own way, such as a relative doc link
 * in a side peek.
 *
 * A click that no host took never reaches the browser's own handling. An idle
 * cell is not contenteditable, so the browser would follow the link in this
 * tab, or in a new window on a Shift-click. The cell opens the link itself, in
 * a new tab with no opener as a read-mode cell does, and only for the clicks
 * that open a link (clickOpensLink).
 *
 * The check runs on the window, the last stop of the click. The listener is
 * added while the click is still on its way there, so it runs after every
 * listener a host has on the path. It is removed when it has seen the click,
 * or right after the dispatch when a host stopped the click short of the
 * window, so it never outlives its click.
 */
function settleCellLinkClick(click: MouseEvent) {
  const link = cellLinkAt(click.target);
  // The main button sends `click` and the middle one `auxclick`. Any other button opens no link.
  if (!link || click.button !== (click.type === "auxclick" ? 1 : 0)) return;
  const view = link.ownerDocument.defaultView ?? globalThis;
  const settle = (event: Event) => {
    if (event !== click) return;
    stopWaiting();
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (clickOpensLink(click, link)) view.open(link.href, "_blank", "noopener,noreferrer");
  };
  const stopWaiting = () => view.removeEventListener(click.type, settle);
  view.addEventListener(click.type, settle);
  setTimeout(stopWaiting, 0);
}

/**
 * Caret to the end and focus. The cell element may ALREADY be the active
 * element (the focus that triggered the mount): ProseMirror missed that focus
 * event, so replay it for ProseMirror's own focus state and the onFocus hook.
 */
function focusEditorAtEnd(editor: Editor) {
  const dom = editor.view.dom as HTMLElement;
  selectEnd(editor);
  if (dom.ownerDocument.activeElement === dom) {
    dom.dispatchEvent(new FocusEvent("focus"));
  } else {
    editor.view.focus();
  }
}

function selectEnd(editor: Editor) {
  editor.view.dispatch(editor.state.tr.setSelection(Selection.atEnd(editor.state.doc)));
}
