import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import type { TableCell } from "@codecaine-ai/docs-model";
import { HOVER_DWELL_MS, ensureCellEditor, getCellEditor } from "../components/structured-table/editor/EditableCell";
import type { TableData } from "../components/structured-table/editor/mutations";
import { cleanup, renderCell, renderGrid, renderView, settle } from "./structured-table-harness";

/**
 * Lazy cell editors: an edit-mode structured-table cell renders the editor's
 * markup statically and mounts its TipTap instance only on focus, pointerdown
 * or a resting pointer, releasing it at idle afterwards. Idle callbacks are
 * queued by a fake requestIdleCallback and flushed explicitly, so release
 * timing is deterministic.
 */

let idleQueue: Array<() => void> = [];

beforeEach(() => {
  idleQueue = [];
  globalThis.requestIdleCallback = ((callback: IdleRequestCallback) => {
    idleQueue.push(() => callback({ didTimeout: false, timeRemaining: () => 50 }));
    return idleQueue.length;
  }) as typeof requestIdleCallback;
  globalThis.cancelIdleCallback = ((handle: number) => {
    idleQueue[handle - 1] = () => {};
  }) as typeof cancelIdleCallback;
});

afterEach(async () => {
  // Bun 1.4 stops running real 0 ms timers when the last fake-clock advance had a callback that set
  // a 0 ms timer, as a dwell that mounts an editor does. One more advance puts the clock right.
  if (jest.isFakeTimers()) jest.advanceTimersByTime(0);
  jest.useRealTimers();
  await cleanup();
  delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;
  delete (globalThis as { cancelIdleCallback?: unknown }).cancelIdleCallback;
});

function flushIdle() {
  const queued = idleQueue;
  idleQueue = [];
  for (const run of queued) run();
}

/** A resting pointer arrives on, or leaves, a cell's wrapper: the browser's pointerover and pointerout. */
const pointerEnter = (cell: HTMLElement) => fireEvent.pointerOver(cell.parentElement!, { pointerType: "mouse" });
const pointerLeave = (cell: HTMLElement) => fireEvent.pointerOut(cell.parentElement!, { pointerType: "mouse" });

function liveEditors(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(".ProseMirror"));
}

function cells(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[role="textbox"]'));
}

/** ~20-colours scale: 7 columns x 200 rows + header = 1,407 cells. */
function bigTable(): TableData {
  const columns = ["Name", "Hex", "Pigment", "Lightfast", "Notes", "Code", "Link"];
  const rows: TableCell[][] = Array.from({ length: 200 }, (_, row) => [
    `Colour ${row}`,
    `#${(row * 4099).toString(16).padStart(6, "0").slice(0, 6)}`,
    [{ insert: "PB", attributes: { bold: true } }, { insert: ` ${row}` }],
    row % 3 === 0 ? "I" : "II",
    `Line one\nline two for ${row}`,
    [{ insert: `c${row}`, attributes: { code: true } }],
    [{ insert: "ref", attributes: { link: `https://example.com/${row}` } }],
  ]);
  return { columns, rows };
}

describe("lazy structured-table cell editors", () => {
  it("mounts a ~1,400-cell table without a single live editor", async () => {
    const data = bigTable();
    const mountStart = performance.now();
    const { container, unmount } = await renderGrid(data);
    const mountMs = performance.now() - mountStart;

    expect(cells(container).length).toBe(1407);
    expect(liveEditors(container).length).toBe(0);
    expect(cells(container)[16]!.textContent).toBe("PB 1");

    const unmountStart = performance.now();
    await unmount();
    const unmountMs = performance.now() - unmountStart;
    console.log(
      `[lazy-cells] 1,407-cell grid: mount ${mountMs.toFixed(0)} ms, unmount ${unmountMs.toFixed(0)} ms`,
    );
    // Loose ceiling (the eager grid took seconds under happy-dom); the
    // structural assertions above are the real contract.
    expect(mountMs).toBeLessThan(5000);
  });

  it("keeps a live editor only in the focused cell as focus moves", async () => {
    const { container } = await renderGrid({
      columns: ["A", "B"],
      rows: [
        ["a1", "b1"],
        ["a2", "b2"],
      ],
    });
    const all = cells(container);
    const first = all[2]!;
    const second = all[3]!;

    first.focus();
    expect(liveEditors(container)).toEqual([first]);
    expect(getCellEditor(first)?.isFocused ?? document.activeElement === first).toBe(true);

    // Tab inside the live editor commits, then focuses the next cell, which
    // mounts its own editor in place.
    fireEvent.keyDown(first, { key: "Tab" });
    expect(document.activeElement).toBe(second);
    expect(getCellEditor(second)).toBeDefined();

    flushIdle();
    expect(liveEditors(container)).toEqual([second]);
    expect(getCellEditor(first)).toBeUndefined();
    expect(first.getAttribute("contenteditable")).toBeNull();
    expect(first.textContent).toBe("a1");
  });

  it("an idle cell carries exactly the markup its mounted editor renders", async () => {
    const values: TableCell[] = [
      "",
      "plain",
      "two\nlines",
      "trailing\n",
      "uses `code` ticks",
      [
        { insert: "bold", attributes: { bold: true } },
        { insert: " it", attributes: { italic: true } },
        { insert: " gone", attributes: { strike: true } },
        { insert: " link", attributes: { link: "https://example.com" } },
      ],
    ];
    for (const value of values) {
      const { element, unmount } = await renderCell(value);
      const idleMarkup = element.innerHTML;
      ensureCellEditor(element);
      expect(element.classList.contains("ProseMirror")).toBe(true);
      expect(element.innerHTML).toBe(idleMarkup);
      await unmount();
    }
  });

  it("releases into the same element with its idle attributes and the committed value", async () => {
    const { container, element, commits } = await renderCell("before");
    const idleClass = element.className;

    // A resting pointer warms the editor; an edit made without focus still
    // commits when the pointer leaves and the idle release runs.
    jest.useFakeTimers();
    pointerEnter(element);
    expect(getCellEditor(element)).toBeUndefined();
    jest.advanceTimersByTime(HOVER_DWELL_MS);
    const editor = getCellEditor(element)!;
    expect(editor).toBeDefined();
    editor.commands.setContent(
      { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "after" }] }] },
      { emitUpdate: true },
    );
    pointerLeave(element);
    flushIdle();
    jest.advanceTimersByTime(0);
    jest.useRealTimers();
    await settle();

    expect(commits()).toEqual(["after"]);
    expect(editor.isDestroyed).toBe(true);
    expect(getCellEditor(element)).toBeUndefined();
    expect(element.className).toBe(idleClass);
    expect(element.getAttribute("contenteditable")).toBeNull();
    expect(element.getAttribute("aria-label")).toBe("Row 1, column 1");
    expect(element.textContent).toBe("after");
    // The element stayed the cell's one element throughout.
    expect(cells(container)[1]).toBe(element);
  });

  it("never releases a focused cell, even after the pointer leaves", async () => {
    const { element } = await renderCell("x");
    jest.useFakeTimers();
    pointerEnter(element);
    jest.advanceTimersByTime(HOVER_DWELL_MS);
    element.focus();
    pointerLeave(element);
    flushIdle();
    expect(getCellEditor(element)).toBeDefined();

    element.blur();
    flushIdle();
    expect(getCellEditor(element)).toBeUndefined();
  });

  it("mounts on pointerdown when no hover came first", async () => {
    const { element } = await renderCell("tap");
    fireEvent.pointerDown(element, { pointerType: "touch", clientX: 0, clientY: 0 });
    expect(getCellEditor(element)).toBeDefined();
    expect(document.activeElement).toBe(element);
  });

  it("opens a link on click in idle and live cells, and edits on a click beside it", async () => {
    const opened: Array<[string, string]> = [];
    const realOpen = window.open;
    window.open = ((url: string, target: string) => {
      opened.push([url, target]);
      return null;
    }) as typeof window.open;
    try {
      const value: TableCell = [{ insert: "see " }, { insert: "docs", attributes: { link: "https://example.com/docs" } }];
      const { element } = await renderCell(value);
      const link = () => element.querySelector("a[href]")!;

      // Idle cell: the press on the link starts no edit, and the click opens it.
      fireEvent.pointerDown(link(), { pointerType: "mouse", clientX: 0, clientY: 0 });
      fireEvent.mouseDown(link());
      fireEvent.click(link());
    
      expect(opened).toEqual([["https://example.com/docs", "_blank"]]);
      expect(getCellEditor(element)).toBeUndefined();
      expect(document.activeElement).not.toBe(element);

      // Live cell (hover warmed the editor): the click still opens the link.
      ensureCellEditor(element);
    
      fireEvent.mouseDown(link());
      fireEvent.click(link());
    
      expect(opened.length).toBe(2);
      expect(document.activeElement).not.toBe(element);

      // A press away from the link, on a fresh idle cell, starts the edit as before.
      await cleanup();
      const { element: fresh } = await renderCell(value);
      fireEvent.pointerDown(fresh, { pointerType: "mouse", clientX: 0, clientY: 0 });
      expect(getCellEditor(fresh)).toBeDefined();
      expect(document.activeElement).toBe(fresh);
      expect(opened.length).toBe(2);
    } finally {
      window.open = realOpen;
    }
  });

  describe("a link click under a host that listens on the editor's element", () => {
    const value: TableCell = [{ insert: "see " }, { insert: "detail", attributes: { link: "../20-detail" } }];
    let opened: string[] = [];
    let realOpen: typeof window.open;
    let host: HTMLElement;

    beforeEach(() => {
      opened = [];
      realOpen = window.open;
      window.open = ((url: string) => {
        opened.push(url);
        return null;
      }) as typeof window.open;
      host = document.body.appendChild(document.createElement("div"));
    });

    afterEach(async () => {
      window.open = realOpen;
      await cleanup();
      host.remove();
    });

    /** Mounts one edit-mode cell with the host element as the root, the way a host app mounts the editor. */
    async function linkInHost(): Promise<{ element: HTMLElement; link: () => Element }> {
      const { element } = await renderCell(value, { container: host });
      return { element, link: () => element.querySelector("a[href]")! };
    }

    it("leaves the link to a host that takes the click, in idle and live cells", async () => {
      const taken: Array<string | null> = [];
      host.addEventListener("click", (event) => {
        const anchor = (event.target as Element).closest("a[href]");
        if (!anchor) return;
        event.preventDefault();
        taken.push(anchor.getAttribute("href"));
      });
      const { element, link } = await linkInHost();

      fireEvent.pointerDown(link(), { pointerType: "mouse", clientX: 0, clientY: 0 });
      fireEvent.mouseDown(link());
      fireEvent.click(link());
    
      expect(taken).toEqual(["../20-detail"]);
      expect(opened).toEqual([]);
      expect(getCellEditor(element)).toBeUndefined();

      ensureCellEditor(element);
    
      fireEvent.mouseDown(link());
      fireEvent.click(link());
    
      expect(taken).toEqual(["../20-detail", "../20-detail"]);
      expect(opened).toEqual([]);
      expect(document.activeElement).not.toBe(element);
    });

    it("opens the link in a new tab, and keeps this tab on its page, when the host sees the click and leaves it", async () => {
      let seen = 0;
      host.addEventListener("click", () => {
        seen += 1;
      });
      const { element, link } = await linkInHost();

      let followedHere = true;
      fireEvent.mouseDown(link());
      followedHere = fireEvent.click(link());
    
      expect(seen).toBe(1);
      expect(opened).toEqual([(link() as HTMLAnchorElement).href]);
      expect(followedHere).toBe(false);
      expect(getCellEditor(element)).toBeUndefined();
    });

    /** A click as the browser sends it: `auxclick` for the middle button, `click` for the main one. */
    function linkClick(init: MouseEventInit): MouseEvent {
      return new MouseEvent(init.button === 1 ? "auxclick" : "click", { bubbles: true, cancelable: true, ...init });
    }

    it("gives a middle click on a link to the host and starts no edit, in idle and live cells", async () => {
      const taken: Array<string | null> = [];
      host.addEventListener("auxclick", (event) => {
        const anchor = (event.target as Element).closest("a[href]");
        if (!anchor) return;
        event.preventDefault();
        taken.push(anchor.getAttribute("href"));
      });
      const { element, link } = await linkInHost();

      let pressLeftToBrowser = true;
      fireEvent.pointerDown(link(), { pointerType: "mouse", button: 1, clientX: 0, clientY: 0 });
      pressLeftToBrowser = fireEvent.mouseDown(link(), { button: 1 });
      fireEvent(link(), linkClick({ button: 1 }));
    
      // A cancelled press moves no focus, so the idle cell keeps its link for the auxclick.
      expect(pressLeftToBrowser).toBe(false);
      expect(getCellEditor(element)).toBeUndefined();
      expect(taken).toEqual(["../20-detail"]);
      expect(opened).toEqual([]);

      ensureCellEditor(element);
    
      pressLeftToBrowser = fireEvent.mouseDown(link(), { button: 1 });
      fireEvent(link(), linkClick({ button: 1 }));
    
      expect(pressLeftToBrowser).toBe(false);
      expect(taken).toEqual(["../20-detail", "../20-detail"]);
      expect(opened).toEqual([]);
      expect(document.activeElement).not.toBe(element);
    });

    it.each([
      { click: "a ⌘-click", init: { button: 0, metaKey: true }, opens: true },
      { click: "a Ctrl-click", init: { button: 0, ctrlKey: true }, opens: true },
      { click: "a middle click", init: { button: 1 }, opens: true },
      { click: "a Shift-click", init: { button: 0, shiftKey: true }, opens: false },
      { click: "an Alt-click", init: { button: 0, altKey: true }, opens: false },
      { click: "a Shift middle click", init: { button: 1, shiftKey: true }, opens: false },
    ])("$click that the host leaves opens the link: $opens, in idle and live cells", async ({ init, opens }) => {
      const { element, link } = await linkInHost();
      const href = (link() as HTMLAnchorElement).href;

      let leftToBrowser = true;
      fireEvent.mouseDown(link(), { button: init.button });
      leftToBrowser = fireEvent(link(), linkClick(init));
    
      expect(opened).toEqual(opens ? [href] : []);
      // An idle cell is not editable: the browser would follow the link itself, a Shift-click into a new window.
      expect(leftToBrowser).toBe(false);
      expect(getCellEditor(element)).toBeUndefined();

      ensureCellEditor(element);
    
      fireEvent.mouseDown(link(), { button: init.button });
      leftToBrowser = fireEvent(link(), linkClick(init));
    
      expect(opened).toEqual(opens ? [href, href] : []);
      expect(leftToBrowser).toBe(false);
      expect(document.activeElement).not.toBe(element);
    });

    it("opens nothing on a click that a host leaves to a text selection over the link", async () => {
      const { element, link } = await linkInHost();
      ensureCellEditor(element);
    
      window.getSelection()!.selectAllChildren(element);

      let leftToBrowser = true;
      fireEvent.mouseDown(link());
      leftToBrowser = fireEvent.click(link());
    
      expect(opened).toEqual([]);
      expect(leftToBrowser).toBe(false);

      // With the selection gone, the same click opens the link.
      window.getSelection()!.removeAllRanges();
      fireEvent.mouseDown(link());
      fireEvent.click(link());
    
      expect(opened).toEqual([(link() as HTMLAnchorElement).href]);
    });

    it("leaves no listener on the window once a click that a host stopped is over", async () => {
      host.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      const { link } = await linkInHost();

      // The click listeners on the window, as the browser holds them, and the moment the last one comes off.
      const onWindow = new Set<EventListenerOrEventListenerObject>();
      const realAdd = window.addEventListener;
      const realRemove = window.removeEventListener;
      let letGo = () => {};
      const released = new Promise<void>((resolve) => {
        letGo = resolve;
      });
      window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type === "click") onWindow.add(listener);
        realAdd.call(window, type, listener, options);
      }) as typeof window.addEventListener;
      window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        realRemove.call(window, type, listener, options);
        if (type === "click" && onWindow.delete(listener) && onWindow.size === 0) letGo();
      }) as typeof window.removeEventListener;
      try {
        fireEvent.mouseDown(link());
        fireEvent.click(link());
      
        // The host stopped the click, so it never came to the window. The cell waits there until the click is over.
        expect(onWindow.size).toBe(1);
        await released;
        expect(opened).toEqual([]);
      } finally {
        window.addEventListener = realAdd;
        window.removeEventListener = realRemove;
      }
    });
  });

  it("redraws an idle cell when its value changes", async () => {
    const { container, element, rerender } = await renderCell("one");
    await rerender([{ insert: "two", attributes: { bold: true } }]);
    expect(element.querySelector("strong")?.textContent).toBe("two");
    expect(liveEditors(container).length).toBe(0);
  });

  it("a quick sweep across 50 cells mounts no editor", async () => {
    const { container } = await renderGrid({
      columns: ["A", "B", "C", "D", "E"],
      rows: Array.from({ length: 10 }, (_, row) => ["a", "b", "c", "d", "e"].map((c) => `${c}${row}`)),
    });
    const body = cells(container).slice(5);
    expect(body.length).toBe(50);
    jest.useFakeTimers();
    for (const cell of body) {
      pointerEnter(cell);
      jest.advanceTimersByTime(HOVER_DWELL_MS - 100);
      pointerLeave(cell);
    }
    jest.advanceTimersByTime(HOVER_DWELL_MS * 10);
    expect(liveEditors(container).length).toBe(0);

    // Resting on the last one does mount it.
    const last = body[49]!;
    pointerEnter(last);
    jest.advanceTimersByTime(HOVER_DWELL_MS);
    expect(liveEditors(container)).toEqual([last]);
  });

  it("idle and live cells compute the same white-space for spaces and newlines", async () => {
    // TipTap's own stylesheet (injected when a cell editor mounts) plus the
    // utility the cell carries; the cell sits in a non-editable node-view
    // wrapper inside the outer .ProseMirror, as in the editor.
    const utilities = document.createElement("style");
    utilities.textContent = ".whitespace-pre-wrap { white-space: pre-wrap; } .whitespace-break-spaces { white-space: break-spaces; }";
    document.head.appendChild(utilities);
    const outer = document.createElement("div");
    outer.className = "ProseMirror";
    const wrapper = document.createElement("div");
    wrapper.setAttribute("contenteditable", "false");
    outer.appendChild(wrapper);
    document.body.appendChild(outer);
    try {
      const values: TableCell[] = ["two  spaces", "trailing   ", "line\nbreak  ", "  lead"];
      for (const value of values) {
        const { element, unmount } = await renderCell(value, { container: wrapper.appendChild(document.createElement("div")) });
        const idleText = element.textContent;
        const idleHtml = element.innerHTML;
        element.focus();
        expect(getCellEditor(element)).toBeDefined();
        expect(document.querySelector("style[data-tiptap-style]")).toBeTruthy();
        const live = getComputedStyle(element).whiteSpace;
        expect(live).toBe("pre-wrap");
        expect(element.innerHTML).toBe(idleHtml);
        expect(element.textContent).toBe(idleText);
        element.blur();
        flushIdle();
        expect(getCellEditor(element)).toBeUndefined();
        expect(getComputedStyle(element).whiteSpace).toBe(live);
        await unmount();
      }
    } finally {
      outer.remove();
      utilities.remove();
    }
  });

  it("undo/redo reach the document history across release and reactivation", async () => {
    // A stand-in for the outer editor: blockProps come back as the node's
    // attrs, every write is a history step, and undo/redo walk that history.
    const { container } = await renderView({ columns: ["A"], rows: [["x"]] }, { undoable: true });
    const cell = cells(container)[1]!; // row 0, col 0

    // Edit, blur, and let the idle release tear the editor down.
    cell.focus();
    getCellEditor(cell)!.commands.setContent(
      { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "edited" }] }] },
      { emitUpdate: true },
    );
    cell.blur();
    flushIdle();
    await settle();
    expect(getCellEditor(cell)).toBeUndefined();
    expect(cell.textContent).toBe("edited");

    // Reactivate; Mod-Z inside the cell undoes the earlier edit and the clean,
    // focused editor follows the restored value.
    cell.focus();
    const editor = getCellEditor(cell)!;
    fireEvent.keyDown(cell, { key: "z", ctrlKey: true });
    await settle();
    expect(editor.getText()).toBe("x");
    fireEvent.keyDown(cell, { key: "y", ctrlKey: true });
    await settle();
    expect(editor.getText()).toBe("edited");

    // Undo while idle redraws the static cell; the next editor starts from it.
    cell.blur();
    flushIdle();
    expect(getCellEditor(cell)).toBeUndefined();
    cell.focus();
    fireEvent.keyDown(cell, { key: "z", ctrlKey: true });
    cell.blur();
    flushIdle();
    await settle();
    expect(cell.textContent).toBe("x");
    cell.focus();
    expect(getCellEditor(cell)!.getText()).toBe("x");
  });
});
