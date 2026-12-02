import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import type { DocBlockRenderContext } from "../../../render/block-registry";
import { mountView } from "../../../effect-ui/testing/mount";
import { descriptors } from "../descriptor";

const RENDER_CTX: DocBlockRenderContext = {
  renderText: () => null,
  renderChildren: () => null,
  renderMarkdown: () => null,
};

const BASE = "packages/docs-model/src/components/file-tree";
const ENTRIES = [
  { path: `${BASE}/actions/update-entry.ts`, change: "added" },
  { path: `${BASE}/agent-view.ts`, change: "modified", note: "tree drawing" },
  { path: `${BASE}/lib.ts`, change: "renamed", from: `${BASE}/render.ts` },
  { path: `${BASE}/manifest.ts` },
  { path: `${BASE}/state.ts`, note: "entry schema + tolerant read" },
];

const mounted: Array<{ unmount: () => Promise<void> }> = [];
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function renderBlock(props: Record<string, unknown>) {
  const block = { id: "tree", type: "file-explorer", props } as unknown as DocBlock;
  const mount = await mountView((h) => descriptors[0]!.render(h, block, RENDER_CTX));
  mounted.push(mount);
}

async function cleanup() {
  for (const mount of mounted.splice(0)) await mount.unmount();
}

/** Fires a DOM event, then waits for the render it set off. */
async function fire(event: (element: Element, init?: object) => boolean, element: Element, init?: object) {
  event(element, init);
  for (let round = 0; round < 3; round += 1) await settle();
}

const rowNames = () =>
  Array.from(document.querySelectorAll('[role="treeitem"] [data-docs-file-tree-name]')).map(
    (node) => node.textContent,
  );

afterEach(async () => {
  await await cleanup();
});

describe("file explorer", () => {
  it("compacts the single-child folder chain and lists rows dirs-first", async () => {
    await renderBlock({ entries: ENTRIES });
    expect(rowNames()).toEqual([
      BASE,
      "actions",
      "update-entry.ts",
      "agent-view.ts",
      "lib.ts",
      "manifest.ts",
      "state.ts",
    ]);
    const renamed = document.querySelector('[data-docs-file-tree-change="renamed"]');
    expect(renamed?.querySelector(".docs-tree__from")?.textContent).toBe("render.ts");
    expect(renamed?.querySelector(".docs-tree__from")?.getAttribute("title")).toBe(`${BASE}/render.ts`);
    expect(document.querySelector(".docs-tree__note")?.textContent).toBe("tree drawing");
  });

  it("signals a change by the gutter glyph alone, with no letter badge", async () => {
    await renderBlock({ entries: ENTRIES });
    const marks = Array.from(document.querySelectorAll('[role="treeitem"]')).map(
      (row) => row.querySelector(".docs-tree__mark")?.textContent,
    );
    // actions/ holds only added files, so it is a new folder and shows "+" too.
    expect(marks).toEqual(["", "+added", "+added", "~modified", ">renamed", "", ""]);
    for (const badge of ["A", "M", "R"]) {
      expect(Array.from(document.querySelectorAll('[role="treeitem"] span')).some((node) => node.textContent === badge)).toBe(false);
    }
  });

  it("heads with the title alone, and has no header without one", async () => {
    await renderBlock({ entries: ENTRIES, title: "File-tree refactor" });
    expect(document.querySelector("figcaption")?.textContent).toBe("File-tree refactor");
    await cleanup();
    await renderBlock({ entries: ENTRIES });
    expect(document.querySelector("figcaption")).toBeNull();
  });

  const folderRow = (name: string) =>
    Array.from(document.querySelectorAll("[role='treeitem'][aria-expanded]")).find(
      (node) => node.querySelector("[data-docs-file-tree-name]")?.textContent === name,
    ) as HTMLElement;

  it("collapses a folder when its row is clicked", async () => {
    await renderBlock({ entries: ENTRIES });
    const actions = folderRow("actions");
    await fire(fireEvent.click, actions);
    expect(rowNames()).not.toContain("update-entry.ts");
    expect(actions.getAttribute("aria-expanded")).toBe("false");
  });

  it("toggles a folder from the keyboard", async () => {
    await renderBlock({ entries: ENTRIES });
    const actions = folderRow("actions");
    expect(actions.tabIndex).toBe(0);
    await fire(fireEvent.keyDown, actions, { key: "Enter" });
    expect(rowNames()).not.toContain("update-entry.ts");
    await fire(fireEvent.keyDown, actions, { key: " " });
    expect(rowNames()).toContain("update-entry.ts");
  });

  it("folds past maxRows, names the hidden count, and toggles between all and first rows", async () => {
    await renderBlock({ entries: ENTRIES, maxRows: 3 });
    expect(rowNames()).toHaveLength(3);
    const more = Array.from(document.querySelectorAll("button")).find((node) =>
      node.textContent?.startsWith("Show"),
    )!;
    expect(more.textContent).toBe("Show 4 more rows");
    await fire(fireEvent.click, more);
    expect(rowNames()).toHaveLength(7);
    expect(more.textContent).toBe("Show first 3 rows");
  });

  it("shows a list whole when the fold would hide 3 rows or fewer", async () => {
    await renderBlock({ entries: ENTRIES, maxRows: 4 });
    expect(rowNames()).toHaveLength(7);
    expect(document.querySelector("button")).toBeNull();
  });

  it("folds at 24 rows by default", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ path: `src/file-${String(i).padStart(2, "0")}.ts` }));
    await renderBlock({ entries: many });
    expect(rowNames()).toHaveLength(24);
  });

  /** Each rendered row as "name color head seam", e.g. "app/src blue head". */
  const colorRows = () =>
    Array.from(document.querySelectorAll('[role="treeitem"]')).map((row) =>
      [
        row.querySelector("[data-docs-file-tree-name]")?.textContent,
        row.getAttribute("data-color"),
        row.hasAttribute("data-color-head") && "head",
        row.hasAttribute("data-color-seam") && "seam",
      ]
        .filter(Boolean)
        .join(" "),
    );

  it("colors a folder's subtree and starts a new row at a folder with its own color", async () => {
    await renderBlock({
      entries: [
        { path: "app/", color: "blue" },
        { path: "app/src/main.ts" },
        { path: "pkg/core/", color: "teal" },
        { path: "pkg/core/a.ts" },
      ],
    });
    // app/src compacts (its head is the chain's first node); pkg/core does
    // not, because core sets its own color.
    expect(colorRows()).toEqual(["app/src blue head", "main.ts blue", "pkg", "core teal head", "a.ts teal"]);
  });

  it("draws seams over the rows as rendered, so collapsing a folder can drop one", async () => {
    await renderBlock({
      entries: [
        { path: "p/", color: "blue" },
        { path: "p/f/d.ts", color: "pink" },
        { path: "p/r.ts" },
      ],
    });
    expect(colorRows()).toEqual(["p blue head", "f blue", "d.ts pink head seam", "r.ts blue seam"]);
    await fire(fireEvent.click, folderRow("f"));
    expect(colorRows()).toEqual(["p blue head", "f blue", "r.ts blue"]);
  });

  it("marks a folder new only when every file under it is new", async () => {
    await renderBlock({
      entries: [
        { path: "src/fresh/a.ts", change: "added" },
        { path: "src/fresh/deep/b.ts", change: "added" },
        { path: "src/mixed/c.ts", change: "added" },
        { path: "src/mixed/d.ts" },
      ],
    });
    const changeOf = (name: string) =>
      Array.from(document.querySelectorAll('[role="treeitem"]'))
        .find((row) => row.querySelector("[data-docs-file-tree-name]")?.textContent === name)
        ?.getAttribute("data-change");
    expect(changeOf("fresh")).toBe("added");
    expect(changeOf("deep")).toBe("added");
    expect(changeOf("mixed")).toBeNull();
    await cleanup();
    // A sub-folder's own change counts: a new file beside a removed folder is no new parent.
    await renderBlock({ entries: [{ path: "src/new.ts", change: "added" }, { path: "src/old/", change: "removed" }] });
    expect(changeOf("src")).toBeNull();
    expect(changeOf("old")).toBe("removed");
  });

  it("keys each change kind the tree holds under the rows, and shows no key without a change", async () => {
    await renderBlock({ entries: ENTRIES });
    const keys = Array.from(document.querySelectorAll(".docs-explorer__key")).map((key) => key.textContent);
    expect(keys).toEqual(["+added", "~modified", ">renamed"]);
    await cleanup();
    await renderBlock({ entries: [{ path: "src/a.ts" }] });
    expect(document.querySelector(".docs-explorer__legend")).toBeNull();
  });

  it("gives an empty folder no twisty and no toggle", async () => {
    await renderBlock({ entries: [{ path: "out/" }, { path: "src/a.ts" }] });
    const out = Array.from(document.querySelectorAll('[role="treeitem"]')).find(
      (row) => row.querySelector("[data-docs-file-tree-name]")?.textContent === "out",
    )!;
    expect(out.hasAttribute("aria-expanded")).toBe(false);
    expect(out.querySelector(".docs-tree__twisty svg")).toBeNull();
  });

  it("sets each backticked span of a note as code, and leaves an unpaired backtick as text", async () => {
    await renderBlock({ entries: [{ path: "src/a.ts", note: "Exports `patchIds` and `undo` for the `store" }] });
    const note = document.querySelector(".docs-tree__note")!;
    expect(Array.from(note.querySelectorAll("code")).map((code) => code.textContent)).toEqual(["patchIds", "undo"]);
    expect(note.textContent).toBe("Exports patchIds and undo for the `store");
  });
});
