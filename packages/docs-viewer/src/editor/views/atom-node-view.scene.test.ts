import { describe, expect, test } from "bun:test"
import { mountComponent } from "../../effect-ui/testing/mount"
import type { DocBlockDescriptor } from "../../render/block-registry"
import { WIDE_LEFT_BLOCK_LAYOUT, docBlockLaneName, docBlockLayoutClasses } from "../../render/block-layout"
import { blockAttrs } from "../../render/descriptor-helpers"
import { atomBlockOf, makeAtomBlockView } from "./atom-node-view"

const canvas: DocBlockDescriptor = {
  type: "canvas",
  targetKind: "canvas",
  label: "Canvas",
  agentDescription: "",
  patchOps: [],
  layout: WIDE_LEFT_BLOCK_LAYOUT,
  render: (h, block, ctx) =>
    h.div.key(block.id).attrs(blockAttrs(block)).children(
      h.span.attr("data-testid", "title").children(String(block.props["title"] ?? "")),
      h.span.attr("data-testid", "text").children(block.text?.map((span) => span.insert).join("") ?? ""),
      h.span.attr("data-testid", "markdown").children(ctx.renderMarkdown(h, "**raw**")),
      h.span.attr("data-testid", "children").children(ctx.renderChildren(h, block)),
      h.span.attr("data-testid", "asset").children(ctx.resolveAssetSrc?.("a.png") ?? "no asset host"),
      ctx.renderCanvas?.(h, { id: block.id, src: "a.canvas.json" }),
    ),
}
const AtomBlockView = makeAtomBlockView({
  blockTypeOf: (node) => (node === "docCanvas" ? "canvas" : undefined),
  descriptorOf: (type) => (type === "canvas" ? canvas : null),
})

const props = (node: string, context = {}) => ({
  attrs: { blockId: "c1", blockProps: { title: "Flow" }, blockText: [{ insert: "body" }] },
  node,
  view: 1,
  editable: true,
  context,
})

describe("AtomBlockView", () => {
  test("draws the block through its descriptor, in the wrapper tiptap's React node view had", async () => {
    const mounted = await mountComponent(AtomBlockView, props("docCanvas"))
    const wrapper = mounted.container.firstElementChild!
    expect(mounted.container.children.length).toBe(1)
    expect(wrapper.getAttribute("data-node-view-wrapper")).toBe("")
    expect(wrapper.getAttribute("style")).toBe("white-space:normal")
    expect(wrapper.getAttribute("data-doc-node")).toBe("docCanvas")
    expect(wrapper.getAttribute("data-doc-lane")).toBe(docBlockLaneName(WIDE_LEFT_BLOCK_LAYOUT))
    expect(wrapper.getAttribute("data-doc-block-type")).toBe("canvas")
    expect(wrapper.getAttribute("contenteditable")).toBe("false")
    expect(wrapper.getAttribute("class")).toBe(docBlockLayoutClasses(WIDE_LEFT_BLOCK_LAYOUT))

    const text = (id: string) => wrapper.querySelector(`[data-testid="${id}"]`)!.textContent
    expect(wrapper.querySelector("[data-block-id]")!.getAttribute("data-block-id")).toBe("c1")
    expect(text("title")).toBe("Flow")
    // `blockText` rides the atom node, so a body-parsing descriptor gets its text.
    expect(text("text")).toBe("body")
    // An atom has no rich-text children: markdown stays text, and children render nothing.
    expect(text("markdown")).toBe("**raw**")
    expect(text("children")).toBe("")
    expect(text("asset")).toBe("no asset host")
    await mounted.unmount()
  })

  test("the node-view context reaches the descriptor, and a new one re-renders in place", async () => {
    const mounted = await mountComponent(AtomBlockView, props("docCanvas"))
    const wrapper = mounted.container.firstElementChild
    await mounted.setProps(props("docCanvas", {
      resolveAssetSrc: (src: string) => `/asset/${src}`,
      renderCanvas: (h: { span: { attr(name: string, value: string): { children(text: string): unknown } } }, input: { src?: string }) =>
        h.span.attr("data-testid", "embed").children(input.src ?? ""),
    }))
    expect(mounted.container.firstElementChild).toBe(wrapper!)
    expect(mounted.container.querySelector('[data-testid="asset"]')!.textContent).toBe("/asset/a.png")
    expect(mounted.container.querySelector('[data-testid="embed"]')!.textContent).toBe("a.canvas.json")
    await mounted.unmount()
  })

  test("a node with no block type shows the unknown-block card", async () => {
    const mounted = await mountComponent(AtomBlockView, props("docMystery"))
    const wrapper = mounted.container.firstElementChild!
    expect(wrapper.getAttribute("data-doc-node")).toBe("docMystery")
    expect(wrapper.hasAttribute("data-doc-lane")).toBe(false)
    expect(wrapper.textContent).toBe("Unknown block type: docMystery")
    await mounted.unmount()
  })
})

describe("atomBlockOf", () => {
  test("rebuilds the block from the node's attrs, with null attrs as their defaults", () => {
    expect(atomBlockOf({ blockId: null, blockProps: null, blockText: null }, "divider")).toEqual({
      id: "",
      type: "divider",
      props: {},
      children: [],
    })
    expect(atomBlockOf({ blockId: "b", blockProps: { a: 1 }, blockText: [] }, "image")).toEqual({
      id: "b",
      type: "image",
      props: { a: 1 },
      children: [],
    })
  })
})
