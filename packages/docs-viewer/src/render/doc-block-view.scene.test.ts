import { describe, expect, test } from "bun:test"
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema"
import { mountComponent } from "../effect-ui/testing/mount"
import type { DocBlockDescriptor } from "./block-registry"
import { WIDE_LEFT_BLOCK_LAYOUT, docBlockLaneName, docBlockLayoutClasses } from "./block-layout"
import { blockAttrs } from "./descriptor-helpers"
import {
  DocBlockRendererEvents,
  DocBlockRendererMessage,
  makeDocBlockRenderer,
  makeDocBlockRendererContent,
  type DocBlockRendererHost,
} from "./doc-block-view"

// A registry of the test's own: the renderer is checked apart from the real blocks.
const base = { targetKind: "test", label: "Test", agentDescription: "", patchOps: [] } as const
const descriptors: Record<string, DocBlockDescriptor> = {
  paragraph: {
    ...base,
    type: "paragraph",
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(
        h.p.children(ctx.renderText(h, block.text)),
        ctx.renderChildren(h, block),
      ),
  },
  callout: {
    ...base,
    type: "callout",
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(
        ctx.renderMarkdown(h, String(block.props["body"] ?? "")),
        ctx.renderChildren(h, block),
      ),
  },
  canvas: {
    ...base,
    type: "canvas",
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(
        ctx.renderCanvas?.(h, {
          id: block.id,
          src: block.props["src"] as string | undefined,
          view: block.props["view"] as string | undefined,
          title: block.props["title"] as string | undefined,
        }),
      ),
  },
  sequence: {
    ...base,
    type: "sequence",
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(
        ctx.renderSequence?.(h, { id: block.id, src: block.props["src"] as string | undefined }),
      ),
  },
  image: {
    ...base,
    type: "image",
    render: (h, block, ctx) =>
      h.img.key(block.id).attr("src", ctx.resolveAssetSrc?.(String(block.props["src"])) ?? String(block.props["src"])),
  },
}
const lookup = (type: string) => descriptors[type] ?? null
const Renderer = makeDocBlockRenderer(lookup)
const Content = makeDocBlockRendererContent(lookup)

const block = (id: string, type: string, extra: Partial<DocBlock> = {}): DocBlock =>
  ({ id, type, props: {}, children: [], ...extra }) as DocBlock
const doc = (blocks: ReadonlyArray<DocBlock>, top: ReadonlyArray<string>): DocDocument =>
  ({
    schemaVersion: 1,
    id: "doc-1",
    root: "root",
    blocks: Object.fromEntries([block("root", "paragraph", { children: [...top] }), ...blocks].map((b) => [b.id, b])),
  }) as DocDocument

describe("DocBlockRenderer", () => {
  test("the root's children are the page: one lane per top-level block, with its descriptor's layout", async () => {
    const document = doc(
      [
        block("p1", "paragraph", { text: [{ insert: "Hello " }, { insert: "world", attributes: { bold: true } }], children: ["p2"] }),
        block("p2", "paragraph", { text: [{ insert: "nested" }] }),
        block("c1", "canvas", { props: { src: "./assets/a.canvas.json", title: "Flow" } }),
        block("u1", "mystery"),
      ],
      ["p1", "c1", "u1", "missing"],
    )
    const mounted = await mountComponent(Renderer, { document })
    const root = mounted.container.firstElementChild!
    expect(mounted.container.children.length).toBe(1)
    expect(root.getAttribute("data-doc-id")).toBe("doc-1")
    expect(root.getAttribute("data-doc-root")).toBe("root")

    // A missing block claims no lane. A nested block gets no lane of its own.
    const lanes = [...root.children]
    expect(lanes.map((lane) => lane.getAttribute("data-doc-block-type"))).toEqual(["paragraph", "canvas", "mystery"])
    expect(lanes.map((lane) => lane.getAttribute("data-doc-lane"))).toEqual([
      docBlockLaneName(undefined),
      docBlockLaneName(WIDE_LEFT_BLOCK_LAYOUT),
      docBlockLaneName(undefined),
    ])
    expect(lanes[1]!.getAttribute("class")).toBe(docBlockLayoutClasses(WIDE_LEFT_BLOCK_LAYOUT))
    expect(root.querySelectorAll("[data-doc-lane]").length).toBe(3)

    // The block's own element, its marked text and its child, inside the lane.
    const first = lanes[0]!.firstElementChild!
    expect(first.getAttribute("data-block-id")).toBe("p1")
    expect(first.getAttribute("data-docs-target-type")).toBe("paragraph")
    expect(first.querySelector("p")!.innerHTML).toBe("Hello <strong>world</strong>")
    expect(first.querySelector('[data-block-id="p2"] p')!.textContent).toBe("nested")

    // A block type with no descriptor shows the unknown-block card.
    const unknown = lanes[2]!.querySelector('section[data-doc-block="unknown"]')!
    expect(unknown.getAttribute("data-block-id")).toBe("u1")
    expect(unknown.textContent).toBe("Unknown block type: mystery")
    await mounted.unmount()
  })

  test("with no host renderer, a canvas and a sequence block show the unavailable card with the bundle's src", async () => {
    const document = doc(
      [
        block("c1", "canvas", { props: { src: "./assets/a.canvas.json", title: "Flow" } }),
        block("s1", "sequence", { props: { src: "assets/b.sequence.json" } }),
      ],
      ["c1", "s1"],
    )
    const mounted = await mountComponent(Renderer, { document, bundlePath: "guides/intro" })
    const canvas = mounted.container.querySelector("[data-canvas-embed-unavailable]")!
    expect(canvas.textContent).toBe(
      "Canvas embed unavailableFlow (guides/intro/assets/a.canvas.json) — no canvas renderer is wired into this viewer.",
    )
    const sequence = mounted.container.querySelector("[data-sequence-embed-unavailable]")!
    expect(sequence.textContent).toContain("Sequence diagram (guides/intro/assets/b.sequence.json)")
    await mounted.unmount()
  })

  test("the host draws the embeds, resolves assets, and hears a selected canvas object", async () => {
    const seen: Array<unknown> = []
    const host: DocBlockRendererHost = {
      renderCanvas: (h, embed) => {
        seen.push(embed)
        return h.button
          .attrs({ type: "button", "data-testid": "object" })
          .on("click", DocBlockRendererMessage.SelectedCanvasObject({ canvasSrc: embed.src ?? "", objectId: "user-brief" }))
          .children(embed.title ?? "untitled")
      },
      renderSequence: (h, embed) => h.span.attr("data-testid", "sequence").children(embed.src ?? ""),
      resolveAssetSrc: (src) => `/asset?path=${src}`,
    }
    const document = doc(
      [
        block("c1", "canvas", { props: { src: "./assets/a.canvas.json", view: "main", title: "Flow" } }),
        block("s1", "sequence", { props: { src: "/abs/b.sequence.json" } }),
        block("i1", "image", { props: { src: "./a.png" } }),
      ],
      ["c1", "s1", "i1"],
    )
    const mounted = await mountComponent(Renderer, {
      document,
      projectId: "proj-1",
      documentPath: "docs/a.md",
      bundlePath: "guides/intro",
      host,
    })
    expect(seen).toEqual([{
      projectId: "proj-1",
      documentPath: "docs/a.md",
      id: "c1",
      canvasId: undefined,
      src: "guides/intro/assets/a.canvas.json",
      title: "Flow",
      view: "main",
    }])
    expect(mounted.container.querySelector('[data-testid="sequence"]')!.textContent).toBe("/abs/b.sequence.json")
    expect(mounted.container.querySelector("img")!.getAttribute("src")).toBe("/asset?path=./a.png")

    ;(mounted.container.querySelector('[data-testid="object"]') as HTMLElement).click()
    await mounted.settle()
    expect(mounted.emitted).toEqual([
      DocBlockRendererEvents.SelectedCanvasObject({ canvasSrc: "guides/intro/assets/a.canvas.json", objectId: "user-brief" }),
    ])
    await mounted.unmount()
  })

  test("markdown content keeps the React renderer's DOM", async () => {
    const document = doc(
      [block("k1", "callout", { props: { body: "Use `docs_read`.\n\n```ts\nconst a = null\n```" } })],
      ["k1"],
    )
    const mounted = await mountComponent(Renderer, { document })
    const callout = mounted.container.querySelector('[data-block-id="k1"]')!
    expect(callout.querySelector("pre")!.getAttribute("data-code-surface")).toBe("true")
    expect(callout.querySelector("pre code")!.getAttribute("class")).toBe("hljs language-ts")
    expect(callout.querySelector(".hljs-null")!.textContent).toBe("null")
    const glue = callout.querySelector("p > span[data-chip-glue]")!
    expect(glue.textContent).toBe("docs_read.")
    expect(glue.querySelector("code")!.getAttribute("data-chip-kind")).toBe("prop")
    await mounted.unmount()
  })

  test("a new document re-renders in place and keeps the blocks it still has", async () => {
    const first = doc([block("p1", "paragraph", { text: [{ insert: "one" }] }), block("p2", "paragraph", { text: [{ insert: "two" }] })], ["p1", "p2"])
    const mounted = await mountComponent(Renderer, { document: first })
    const kept = mounted.container.querySelector('[data-block-id="p2"]')
    const next = doc([block("p2", "paragraph", { text: [{ insert: "two!" }] }), block("p3", "paragraph", { text: [{ insert: "three" }] })], ["p3", "p2"])
    await mounted.setProps({ document: next })
    const ids = [...mounted.container.querySelectorAll("[data-block-id]")].map((el) => el.getAttribute("data-block-id"))
    expect(ids).toEqual(["p3", "p2"])
    expect(mounted.container.querySelector('[data-block-id="p2"]')).toBe(kept!)
    expect(kept!.textContent).toBe("two!")
    await mounted.unmount()
  })

  test("a document with no root block renders no page", async () => {
    const mounted = await mountComponent(Renderer, { document: { schemaVersion: 1, id: "d", root: "gone", blocks: {} } as DocDocument })
    expect(mounted.container.children.length).toBe(0)
    await mounted.unmount()
  })
})

describe("DocBlockRendererContent", () => {
  test("the lanes are direct children of the host's element", async () => {
    const document = doc([block("p1", "paragraph"), block("p2", "paragraph")], ["p1", "p2"])
    const mounted = await mountComponent(Content, { document })
    expect([...mounted.container.children].map((lane) => lane.getAttribute("data-doc-lane"))).toEqual([
      docBlockLaneName(undefined),
      docBlockLaneName(undefined),
    ])
    await mounted.unmount()
  })
})
