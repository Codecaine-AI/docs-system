import { afterEach, describe, expect, it } from "bun:test";
import { AllSelection } from "@tiptap/pm/state";
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { componentHtml } from "../effect-ui/testing/mount";
import { DocBlockRenderer } from "../render/DocBlockRenderer";
import { mountEditor, unmountAll } from "../editor/__tests__/doc-editor-harness";

// A screen-capture tool names the page and the block a person clicks from the
// `id` of the element and its parents, read through accessibility (Chromium
// exposes `id`, not `data-*`). Both the reader and the editor must write them.

const text = (insert: string) => [{ insert }];
const blocks: DocBlock[] = [
  { id: "p1", type: "paragraph", props: {}, text: text("Plain words"), children: [] },
  { id: "h1", type: "heading", props: { level: 2 }, text: text("A heading"), children: [] },
  { id: "li1", type: "list-item", props: { listType: "bullet" }, text: text("An item"), children: [] },
  { id: "t1", type: "structured-table", props: { columns: ["A", "B"], rows: [["1", "2"]] }, children: [] },
  { id: "x1", type: "html", props: { html: "<p>hi</p>", title: "Hi" }, children: [] },
  { id: "c1", type: "callout", props: { tone: "info" }, text: text("Note"), children: [] },
];
const page: DocDocument = {
  schemaVersion: 1,
  id: "doc-place-ids",
  root: "root",
  blocks: Object.fromEntries(
    [{ id: "root", type: "paragraph", props: {}, children: blocks.map((b) => b.id) } as DocBlock, ...blocks].map((b) => [b.id, b]),
  ),
};

// [block id, tag of the element that carries the block id in the reader, in the editor]
const cases: ReadonlyArray<readonly [string, string, string]> = [
  ["p1", "DIV", "P"],
  ["h1", "DIV", "H2"],
  ["li1", "DIV", "LI"],
  ["t1", "DIV", "DIV"],
  ["x1", "DIV", "DIV"],
  ["c1", "DIV", "DIV"],
];

/** The place ids from the element up to the page, as the capture tool climbs them. */
const placeIdsUp = (element: Element | null): string[] => {
  const ids: string[] = [];
  for (let at = element; at; at = at.parentElement) if (/^[a-z][a-z0-9-]*:/.test(at.id)) ids.push(at.id);
  return ids;
};

afterEach(unmountAll);

describe("place ids", () => {
  it("the reader names the page and each block, and a click inside a block climbs to both", async () => {
    const host = document.createElement("div");
    host.innerHTML = await componentHtml(DocBlockRenderer, { document: page });
    for (const [id, readerTag] of cases) {
      const element = host.querySelector(`[id="block:${id}"]`);
      expect([id, element?.tagName]).toEqual([id, readerTag]);
      const innermost = element!.querySelector("p, td, th, iframe, span") ?? element!;
      expect(placeIdsUp(innermost).slice(-2)).toEqual([`block:${id}`, "doc:doc-place-ids"]);
    }
  });

  it("the editor names the page and each block in the node DOM it creates", async () => {
    const mounted = await mountEditor({ document: page, onApplyOps: async () => ({ ok: true }) });
    for (const [id, , editorTag] of cases) {
      const element = mounted.container.querySelector(`[id="block:${id}"]`);
      expect([id, element?.tagName]).toEqual([id, editorTag]);
      expect(placeIdsUp(element).slice(-2)).toEqual([`block:${id}`, "doc:doc-place-ids"]);
    }
  });

  it("copied editor HTML keeps data-block-id and carries no place id", async () => {
    const mounted = await mountEditor({ document: page, onApplyOps: async () => ({ ok: true }) });
    const { view } = mounted.editor()!;
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    const { dom } = view.serializeForClipboard(view.state.selection.content());
    const blockIds = [...dom.querySelectorAll("[data-block-id]")].map((element) => element.getAttribute("data-block-id"));
    expect(blockIds).toEqual(expect.arrayContaining(["p1", "h1", "li1", "t1"]));
    const placeIds = [...dom.querySelectorAll("[id]")].map((element) => element.id).filter((id) => /^(block|doc):/.test(id));
    expect(placeIds).toEqual([]);
    // The live editor DOM still names each block.
    expect(mounted.container.querySelector('[id="block:t1"]')).not.toBeNull();
  });

  it("two pages that hold the same block id give two different pages", async () => {
    const other: DocDocument = { ...page, id: "doc-other" };
    const host = document.createElement("div");
    host.innerHTML =
      (await componentHtml(DocBlockRenderer, { document: page })) + (await componentHtml(DocBlockRenderer, { document: other }));
    const pages = [...host.querySelectorAll('[id="block:p1"]')].map((element) => placeIdsUp(element).at(-1));
    expect(pages).toEqual(["doc:doc-place-ids", "doc:doc-other"]);
  });
});
