import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import type { Editor } from "@tiptap/core";
import { ensureCellEditor, getCellEditor } from "../components/structured-table/editor/EditableCell";
import { HEADER_ROW, resolveNavigation } from "../components/structured-table/editor/geometry";
import type { TableData } from "../components/structured-table/editor/mutations";
import { cleanup, gridCells, renderGrid, renderView, settle } from "./structured-table-harness";

afterEach(cleanup);

const DATA: TableData = {
  columns: ["Stage", "Owner"],
  rows: [
    ["Alpha", "ford"],
    ["Beta", "ana"],
  ],
};

/** Replace a cell's mini-editor content, as typing does (emits update -> debounced commit). */
function typeInto(cell: HTMLElement, text: string) {
  cell.focus();
  const editor = getCellEditor(cell)!;
  editor.commands.setContent(
    {
      type: "doc",
      content: [
        { type: "paragraph", content: text ? [{ type: "text", text }] : [] },
      ],
    },
    { emitUpdate: true },
  );
}

/** Fire one typed character through PM's handleTextInput so input rules run (same technique as input-rules.test.ts). */
function typeChar(editor: Editor, triggerChar: string) {
  const { from, to } = editor.state.selection;
  let handled = false;
  editor.view.someProp("handleTextInput", (handler) => {
    handled =
      handler(
        editor.view,
        from,
        to,
        triggerChar,
        () => editor.view.state.tr.insertText(triggerChar, from, to),
      ) || handled;
    return handled;
  });
  if (!handled) editor.commands.insertContent(triggerChar);
}

describe("TableGrid", () => {
  it("renders span cells with inline mark elements in edit mode", async () => {
    const { container } = await renderGrid({
      columns: [[{ insert: "Stage", attributes: { bold: true } }], "Owner"],
      rows: [
        [
          [
            { insert: "Al", attributes: { italic: true } },
            { insert: "pha", attributes: { code: true } },
          ],
          [{ insert: "ford", attributes: { link: "https://example.com" } }],
        ],
      ],
    });
    const cells = gridCells(container);
    expect(cells[0]!.querySelector("strong")?.textContent).toBe("Stage");
    expect(cells[2]!.querySelector("em")?.textContent).toBe("Al");
    expect(cells[2]!.querySelector("code")?.textContent).toBe("pha");
    const link = cells[3]!.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.textContent).toBe("ford");
  });

  it("reports hover coordinates per cell and clears on leave", async () => {
    const { container, events } = await renderGrid(DATA);

    const headerCells = container.querySelectorAll("thead th");
    const bodyCells = container.querySelectorAll("tbody td");
    fireEvent.pointerEnter(headerCells[1]!);
    fireEvent.pointerEnter(bodyCells[2]!);
    fireEvent.pointerLeave(container.querySelector("div")!);
    await settle();
    const hovers = events.flatMap((event): Array<[number | null, number | null]> =>
      event._tag === "HoveredCell" ? [[event.row, event.col]] : event._tag === "LeftGrid" ? [[null, null]] : []
    );

    expect(hovers).toEqual([
      [HEADER_ROW, 1],
      [1, 0],
      [null, null],
    ]);
  });

  it("commits an edited body cell on blur with row/column coordinates", async () => {
    const { container, commits } = await renderGrid(DATA);

    const cell = gridCells(container)[3]!;
    typeInto(cell, "ana");
    fireEvent.blur(cell);
    await settle();

    expect(commits()).toEqual([[0, 1, "ana"]]);
  });

  it("commits header edits as the header's event", async () => {
    const { container, events } = await renderGrid(DATA);

    const header = gridCells(container)[0]!;
    typeInto(header, "Phase");
    fireEvent.blur(header);
    await settle();

    expect(events.filter((event) => event._tag === "CommittedHeader")).toEqual([
      { _tag: "CommittedHeader", col: 0, value: "Phase" },
    ]);
  });

  it("commits marked content as DeltaSpan[], unmarked as the plain string", async () => {
    const grid = await renderGrid(DATA);
    const commits = () => grid.commits().map(([, , value]) => value);

    const cell = gridCells(grid.container)[2]!;
    const editor = ensureCellEditor(cell)!;
    cell.focus();
    editor.chain().selectAll().toggleBold().run();
    fireEvent.blur(cell);
    await settle();
    expect(commits()).toEqual([[{ insert: "Alpha", attributes: { bold: true } }]]);

    cell.focus();
    editor.chain().selectAll().unsetBold().run();
    fireEvent.blur(cell);
    await settle();
    expect(commits()).toEqual([
      [{ insert: "Alpha", attributes: { bold: true } }],
      "Alpha",
    ]);
  });

  it("commits on a debounce while typing, without duplicate commits on blur", async () => {
    const grid = await renderGrid(DATA);
    const commits = () => grid.commits().map(([, , value]) => value);

    const cell = gridCells(grid.container)[2]!;
    typeInto(cell, "Alpha 2");
    await settle();
    expect(commits()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 350));
    await settle();
    expect(commits()).toEqual(["Alpha 2"]);
    fireEvent.blur(cell);
    await settle();
    expect(commits()).toEqual(["Alpha 2"]);
  });

  it("moves focus with Tab/Shift-Tab across the header-then-body order", async () => {
    const { container } = await renderGrid(DATA);
    const cells = gridCells(container);

    cells[0]!.focus();
    fireEvent.keyDown(cells[0]!, { key: "Tab" });
    expect(document.activeElement).toBe(cells[1]!);

    // Header row wraps into the first body row.
    fireEvent.keyDown(cells[1]!, { key: "Tab" });
    expect(document.activeElement).toBe(cells[2]!);

    fireEvent.keyDown(cells[2]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cells[1]!);

    // No-ops at the very ends.
    cells[5]!.focus();
    fireEvent.keyDown(cells[5]!, { key: "Tab" });
    expect(document.activeElement).toBe(cells[5]!);
    cells[0]!.focus();
    fireEvent.keyDown(cells[0]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cells[0]!);
  });

  it("Enter moves down the same column and commits; Escape blurs", async () => {
    const { container, commits } = await renderGrid(DATA);
    const cells = gridCells(container);

    typeInto(cells[3]!, "ana!");
    fireEvent.keyDown(cells[3]!, { key: "Enter" });
    await settle();
    expect(commits()).toEqual([[0, 1, "ana!"]]);
    expect(document.activeElement).toBe(cells[5]!);

    // Last row: Enter is a no-op for focus.
    fireEvent.keyDown(cells[5]!, { key: "Enter" });
    expect(document.activeElement).toBe(cells[5]!);

    fireEvent.keyDown(cells[5]!, { key: "Escape" });
    expect(document.activeElement).not.toBe(cells[5]!);
  });

  it("markdown input rules: **bold** and `code` auto-convert; *italic* stays literal (main-editor policy)", async () => {
    const { container } = await renderGrid(DATA);
    const cell = gridCells(container)[2]!;
    const editor = ensureCellEditor(cell)!;

    typeInto(cell, "**bold*");
    editor.commands.focus("end");
    typeChar(editor, "*");
    let inline = (editor.getJSON().content as Array<{ content?: unknown[] }>)[0]!
      .content as Array<{ text?: string; marks?: Array<{ type: string }> }>;
    expect(inline.some((n) => n.text === "bold" && n.marks?.[0]?.type === "bold")).toBe(true);

    typeInto(cell, "`mono");
    editor.commands.focus("end");
    typeChar(editor, "`");
    inline = (editor.getJSON().content as Array<{ content?: unknown[] }>)[0]!
      .content as Array<{ text?: string; marks?: Array<{ type: string }> }>;
    expect(inline.some((n) => n.text === "mono" && n.marks?.[0]?.type === "code")).toBe(true);

    // Italic/strike typing shortcuts are stripped (DocItalic/DocStrike):
    // "*italic*" must stay literal, exactly like the main editor.
    typeInto(cell, "*italic");
    editor.commands.focus("end");
    typeChar(editor, "*");
    inline = (editor.getJSON().content as Array<{ content?: unknown[] }>)[0]!
      .content as Array<{ text?: string; marks?: Array<{ type: string }> }>;
    expect(inline.map((n) => n.text).join("")).toBe("*italic*");
    expect(inline.every((n) => !n.marks)).toBe(true);
  });

  it("Shift-Enter inserts an in-cell hard break that commits as a newline", async () => {
    const grid = await renderGrid(DATA);
    const cell = gridCells(grid.container)[2]!;
    const editor = ensureCellEditor(cell)!;
    editor.commands.focus("end");
    fireEvent.keyDown(cell, { key: "Enter", shiftKey: true });
    editor.commands.insertContent("two");
    fireEvent.blur(cell);
    await settle();
    expect(grid.commits().map(([, , value]) => value)).toEqual(["Alpha\ntwo"]);
  });

  it("keeps the pure navigation math consistent at the boundaries", () => {
    expect(resolveNavigation({ row: HEADER_ROW, col: 1 }, "next", DATA)).toEqual({
      row: 0,
      col: 0,
    });
    expect(resolveNavigation({ row: 0, col: 0 }, "previous", DATA)).toEqual({
      row: HEADER_ROW,
      col: 1,
    });
    expect(resolveNavigation({ row: HEADER_ROW, col: 0 }, "previous", DATA)).toBeNull();
    expect(resolveNavigation({ row: 1, col: 1 }, "next", DATA)).toBeNull();
    expect(resolveNavigation({ row: HEADER_ROW, col: 1 }, "down", DATA)).toEqual({
      row: 0,
      col: 1,
    });
    expect(resolveNavigation({ row: 1, col: 0 }, "down", DATA)).toBeNull();
  });
});

describe("StructuredTableNodeView", () => {
  it("labels the table with its title, never drawing it, and normalizes ragged rows", async () => {
    const { container } = await renderView({
      title: "Rollout",
      columns: ["A", "B"],
      rows: [["only-a"]],
    });

    const section = container.querySelector('[data-docs-block-type="structured-table"]');
    expect(section?.getAttribute("data-source-id")).toBe("tbl-1");
    expect(section?.className).toBe("not-prose my-4");
    // No title bar: the frame (inside the overlay surface) is the section's
    // whole content, and the title only names the table for assistive tech.
    expect(container.textContent).not.toContain("Rollout");
    expect(container.querySelector("table")?.getAttribute("aria-label")).toBe("Rollout");
    const surface = container.querySelector("[data-structured-table-surface]");
    expect(section?.firstElementChild).toBe(surface);
    // The surface hugs the shrink-to-content frame, so the add bars sit on
    // the table's own edges rather than the lane's.
    expect(surface?.className).toContain("w-fit");
    expect(surface?.className).toContain("max-w-full");
    // Ragged row padded to the column count.
    expect(gridCells(container as HTMLElement).map((cell) => cell.textContent)).toEqual([
      "A",
      "B",
      "only-a",
      "",
    ]);
  });

  it("accepts span cells in block props and renders their marks", async () => {
    const { container } = await renderView({
      columns: [[{ insert: "A", attributes: { bold: true } }], "B"],
      rows: [[[{ insert: "x", attributes: { strike: true } }], "y"]],
    });
    const cells = gridCells(container as HTMLElement);
    expect(cells[0]!.querySelector("strong")?.textContent).toBe("A");
    expect(cells[2]!.querySelector("s")?.textContent).toBe("x");
  });

  it("funnels cell edits into one attrs write preserving title and density", async () => {
    const { container, calls } = await renderView({
      title: "Rollout",
      density: "compact",
      columns: ["A", "B"],
      rows: [["x", "y"]],
    });

    const cell = gridCells(container)[2]!;
    typeInto(cell, "x-edited");
    fireEvent.blur(cell);
    await settle();

    expect(calls).toEqual([
      {
        blockProps: {
          title: "Rollout",
          density: "compact",
          columns: ["A", "B"],
          rows: [["x-edited", "y"]],
        },
      },
    ]);
  });

  it("commits header edits through updateHeader", async () => {
    const { container, calls } = await renderView({
      columns: ["A", "B"],
      rows: [["x", "y"]],
    });

    const header = gridCells(container)[1]!;
    typeInto(header, "B2");
    fireEvent.blur(header);
    await settle();

    expect(calls).toEqual([
      { blockProps: { columns: ["A", "B2"], rows: [["x", "y"]] } },
    ]);
  });

  it("commits a marked cell edit as DeltaSpan[] in blockProps", async () => {
    const { container, calls } = await renderView({
      columns: ["A", "B"],
      rows: [["x", "y"]],
    });

    const cell = gridCells(container)[2]!;
    const editor = ensureCellEditor(cell)!;
    cell.focus();
    editor.chain().selectAll().toggleItalic().run();
    fireEvent.blur(cell);
    await settle();

    expect(calls).toEqual([
      {
        blockProps: {
          columns: ["A", "B"],
          rows: [[[{ insert: "x", attributes: { italic: true } }], "y"]],
        },
      },
    ]);
  });

  it("renders the invalid-block placeholder instead of crashing on malformed props", async () => {
    for (const blockProps of [
      {},
      { columns: [], rows: [] },
      { columns: ["A"], rows: "nope" },
      { columns: [1, 2], rows: [] },
      { columns: ["A"], rows: [[{ not: "a span" }]] },
    ]) {
      const { container, unmount } = await renderView(blockProps as Record<string, unknown>);
      expect(container.textContent).toContain("Invalid Structured Table block");
      expect(container.querySelector("table")).toBeNull();
      await unmount();
    }
  });
});
