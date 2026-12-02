import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import { columnsFlashRange, rowsFlashRange } from "../components/structured-table/editor/BirthFlash";
import { ensureCellEditor } from "../components/structured-table/editor/EditableCell";
import { HEADER_ROW } from "../components/structured-table/editor/geometry";
import { buildColumnMenuItems, buildRowMenuItems } from "../components/structured-table/editor/HandleMenu";
import type { TableData } from "../components/structured-table/editor/mutations";
import { ADD_DRAG_COLUMN_STEP_PX } from "../components/structured-table/editor/add-drag";
import { cleanup, query, renderBlock, renderCell, renderGrid, renderView, settle } from "./structured-table-harness";

afterEach(cleanup);

const DATA: TableData = {
  columns: ["A", "B"],
  rows: [
    ["x", "y"],
    ["z", "w"],
  ],
};

/**
 * Unlike the static furniture-test mock, this harness feeds each attrs write
 * back into the node's blockProps — the same render cycle a real editor
 * produces — so freshly added cells actually mount, the pending-focus target
 * resolves against them, and the birth flash measures real cells.
 */
function renderLive(initial: TableData = DATA) {
  return renderView({ columns: initial.columns, rows: initial.rows }, { live: true });
}

/** mousedown + mouseup inside the drag dead zone = a plain add-bar click. */
async function clickBar(bar: HTMLElement) {
  fireEvent.mouseDown(bar, { button: 0, clientX: 0, clientY: 0 });
  fireEvent.mouseUp(document);
  await settle();
}

async function clickHandle(handle: HTMLElement) {
  fireEvent.mouseDown(handle, { button: 0, clientX: 0, clientY: 0 });
  fireEvent.mouseUp(document);
  await settle();
}

async function hover(cell: Element) {
  fireEvent.pointerEnter(cell);
  await settle();
}

async function click(element: HTMLElement) {
  fireEvent.click(element);
  await settle();
}

function menuButton(label: string): HTMLElement {
  const menu = query(document.body, "[data-table-handle-menu]")!;
  return Array.from(menu.querySelectorAll("button")).find(
    (button) => button.textContent === label,
  )!;
}

describe("post-add focus target", () => {
  it("add-column bar click moves the caret into the new column's header cell", async () => {
    const { container, history } = await renderLive();
    await clickBar(query(container, "[data-table-add-column]")!);

    const headers = container.querySelectorAll('thead [role="textbox"]');
    expect(headers.length).toBe(3);
    expect(document.activeElement).toBe(headers[2]!);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Column 3 header");
    // The cell focus REPLACES the editor-view refocus.
    expect(history).not.toContain("focus");
  });

  it("add-row bar click moves the caret into the new row's first cell", async () => {
    const { container } = await renderLive();
    await clickBar(query(container, "[data-table-add-row]")!);

    expect(container.querySelectorAll("tbody tr").length).toBe(3);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Row 3, column 1");
  });

  it("corner add-both focuses the new column's header cell", async () => {
    const { container } = await renderLive();
    await click(query(container, "[data-table-add-both]")!);

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Column 3 header");
  });

  it("menu inserts focus the new column header / new row first cell", async () => {
    const { container } = await renderLive();
    await hover(container.querySelectorAll("thead th")[0]!);
    await clickHandle(query(container, "[data-table-column-handle]")!);
    await click(menuButton("Insert right"));

    // Inserted between A and B: the new (empty) header at index 1 has focus.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Column 2 header");
    expect(document.activeElement?.textContent).toBe("");

    await hover(container.querySelectorAll("tbody td")[0]!);
    await clickHandle(query(container, "[data-table-row-handle]")!);
    await click(menuButton("Insert above"));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Row 1, column 1");
  });

  it("duplicate and drag-to-add-many hand focus back to the editor view instead", async () => {
    const { container, history } = await renderLive();
    await hover(container.querySelectorAll("thead th")[0]!);
    await clickHandle(query(container, "[data-table-column-handle]")!);
    await click(menuButton("Duplicate"));
    expect(document.activeElement?.getAttribute("role")).not.toBe("textbox");
    expect(history).toContain("focus");

    history.length = 0;
    fireEvent.mouseDown(query(container, "[data-table-add-column]")!, {
      button: 0,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.mouseMove(document, { clientX: 2 * ADD_DRAG_COLUMN_STEP_PX + 20, clientY: 0 });
    fireEvent.mouseUp(document);
    await settle();
    expect(document.activeElement?.getAttribute("role")).not.toBe("textbox");
    expect(history).toContain("focus");
  });

  it("Mod-Z inside the freshly focused cell still reaches the editor history", async () => {
    const { container, history } = await renderLive();
    await clickBar(query(container, "[data-table-add-column]")!);
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute("aria-label")).toBe("Column 3 header");
    // prosemirror-keymap resolves "Mod-" to Ctrl outside macOS (happy-dom).
    fireEvent.keyDown(active, { key: "z", ctrlKey: true });
    await settle();
    expect(history).toContain("undo");
  });
});

describe("birth flash", () => {
  it("appears after a bar-click add and clears on animationend", async () => {
    const { container } = await renderLive();
    await clickBar(query(container, "[data-table-add-column]")!);

    const slab = query(container, "[data-table-birth-flash]")!;
    expect(slab).toBeTruthy();
    expect(slab.className).toContain("pointer-events-none");
    expect(slab.className).toContain("var(--docs-editor-accent");
    expect(slab.style.animation).toContain("docs-table-birth-flash");

    fireEvent.animationEnd(slab);
    await settle();
    expect(query(container, "[data-table-birth-flash]")).toBeNull();
  });

  it("flashes one slab over the whole drag-added region", async () => {
    const { container } = await renderLive();
    fireEvent.mouseDown(query(container, "[data-table-add-column]")!, {
      button: 0,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.mouseMove(document, { clientX: 2 * ADD_DRAG_COLUMN_STEP_PX + 20, clientY: 0 });
    fireEvent.mouseUp(document);
    await settle();

    expect(container.querySelectorAll("[data-table-birth-flash]").length).toBe(1);
  });

  it("flashes menu inserts and duplicates", async () => {
    const { container } = await renderLive();
    await hover(container.querySelectorAll("thead th")[0]!);
    await clickHandle(query(container, "[data-table-column-handle]")!);
    await click(menuButton("Insert left"));
    expect(query(container, "[data-table-birth-flash]")).toBeTruthy();
    fireEvent.animationEnd(query(container, "[data-table-birth-flash]")!);
    await settle();

    await hover(container.querySelectorAll("tbody td")[0]!);
    await clickHandle(query(container, "[data-table-row-handle]")!);
    await click(menuButton("Duplicate"));
    expect(query(container, "[data-table-birth-flash]")).toBeTruthy();
  });

  it("never flashes structural ops that add nothing (delete, move)", async () => {
    const { container } = await renderLive();
    await hover(container.querySelectorAll("thead th")[0]!);
    await clickHandle(query(container, "[data-table-column-handle]")!);
    await click(menuButton("Move right"));
    expect(query(container, "[data-table-birth-flash]")).toBeNull();

    await hover(container.querySelectorAll("tbody td")[0]!);
    await clickHandle(query(container, "[data-table-row-handle]")!);
    await click(menuButton("Delete row"));
    expect(query(container, "[data-table-birth-flash]")).toBeNull();
  });

  it("builds column ranges header-through-last-row and row ranges full-width", async () => {
    const three: TableData = {
      columns: ["A", "B", ""],
      rows: [
        ["x", "y", ""],
        ["z", "w", ""],
      ],
    };
    expect(columnsFlashRange(three, 2, 2)).toEqual({
      anchor: { row: HEADER_ROW, col: 2 },
      head: { row: 1, col: 2 },
    });
    expect(columnsFlashRange(three, 1, 2)).toEqual({
      anchor: { row: HEADER_ROW, col: 1 },
      head: { row: 1, col: 2 },
    });
    // No body rows: the column range degrades to the header cells alone.
    expect(columnsFlashRange({ columns: ["A", ""], rows: [] }, 1, 1)).toEqual({
      anchor: { row: HEADER_ROW, col: 1 },
      head: { row: HEADER_ROW, col: 1 },
    });
    expect(rowsFlashRange(three, 2, 2)).toEqual({
      anchor: { row: 2, col: 0 },
      head: { row: 2, col: 2 },
    });
  });

  it("menu items carry `adds` metadata for inserts and duplicates only", async () => {
    const column = buildColumnMenuItems(1, 3);
    expect(column.find((item) => item.label === "Insert left")!.adds).toEqual({
      index: 1,
      focus: true,
    });
    expect(column.find((item) => item.label === "Insert right")!.adds).toEqual({
      index: 2,
      focus: true,
    });
    expect(column.find((item) => item.label === "Duplicate")!.adds).toEqual({
      index: 2,
      focus: false,
    });
    expect(column.find((item) => item.label === "Move left")!.adds).toBeUndefined();
    expect(column.find((item) => item.label === "Delete column")!.adds).toBeUndefined();

    const row = buildRowMenuItems(1, 3);
    expect(row.find((item) => item.label === "Insert above")!.adds).toEqual({
      index: 1,
      focus: true,
    });
    expect(row.find((item) => item.label === "Insert below")!.adds).toEqual({
      index: 2,
      focus: true,
    });
    expect(row.find((item) => item.label === "Duplicate")!.adds).toEqual({
      index: 2,
      focus: false,
    });
    expect(row.find((item) => item.label === "Clear row")!.adds).toBeUndefined();
  });
});

describe("header ghost placeholder", () => {
  /** Ghost labels of the container's header cells (null where no ghost shows). */
  function headerGhosts(container: HTMLElement): Array<string | null> {
    return Array.from(container.querySelectorAll<HTMLElement>("thead th")).map(
      (th) => th.querySelector("[data-cell-placeholder]")?.textContent ?? null,
    );
  }

  it("EMPTY header cells carry a position-based ghost label; body cells never", async () => {
    const { container } = await renderGrid({ columns: ["", "B"], rows: [["", ""]] });
    // Only the empty header shows its ghost; a filled header shows none.
    expect(headerGhosts(container)).toEqual(["Column 1", null]);
    for (const td of container.querySelectorAll<HTMLElement>("tbody td")) {
      expect(td.querySelector("[data-cell-placeholder]")).toBeNull();
    }
  });

  it("numbering follows the column's current position after a reorder", async () => {
    const { container, rerender } = await renderGrid({ columns: ["", "B"], rows: [] });
    expect(headerGhosts(container)).toEqual(["Column 1", null]);
    await rerender({ columns: ["B", ""], rows: [] });
    // The empty column moved to position 2 — its ghost says so.
    expect(headerGhosts(container)).toEqual([null, "Column 2"]);
  });

  it("read mode renders no placeholder at all", async () => {
    const grid = await renderGrid({ columns: ["", "B"], rows: [["", ""]] }, { editable: false });
    expect(grid.container.querySelectorAll("[data-cell-placeholder]").length).toBe(0);

    const read = await renderBlock({ id: "tbl-1", columns: ["", "B"], rows: [["", ""]] });
    expect(read.container.querySelectorAll("[data-cell-placeholder]").length).toBe(0);
    expect(read.container.textContent).not.toContain("Column 1");
  });

  it("the ghost hides when text lands and returns when the cell clears", async () => {
    const { container, element: cell } = await renderCell("", { header: true });
    expect(container.querySelector("[data-cell-placeholder]")?.textContent).toBe("Column 1");

    const editor = ensureCellEditor(cell)!;
    editor.commands.insertContentAt(1, "Name");
    await settle();
    expect(container.querySelector("[data-cell-placeholder]")).toBeNull();

    // Select-all + delete: the ghost must come straight back.
    editor.chain().selectAll().deleteSelection().run();
    await settle();
    expect(container.querySelector("[data-cell-placeholder]")?.textContent).toBe("Column 1");
  });
});
