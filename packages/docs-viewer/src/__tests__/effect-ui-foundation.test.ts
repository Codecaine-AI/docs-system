import { describe, expect, test } from "bun:test"
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema"
import { DocsMdxBlock, type DocsMdxParsedBlock } from "../components/base"
import { DescribedName } from "../components/described-name"
import { DisclosureChevron } from "../components/disclosure"
import { ChipBreaks, ListChipBreaks, MonoBreaks, WHOLE_CHIP_CLASSES } from "../components/mono-breaks"
import { chipKind } from "../components/typed-chip"
import { LucideIcon } from "../effect-ui/icon"
import { Maximize2Icon } from "../effect-ui/icons"
import { mountView, viewHtml } from "../effect-ui/testing/mount"
import type { DocBlockRenderContext } from "../render/block-registry"
import { DeltaSpans } from "../render/delta-spans"
import { El, InvalidBlockPlaceholder, mdxAdapterDescriptor, parsedMdxAdapterDescriptor } from "../render/descriptor-helpers"
import { CanvasEmbedUnavailable, SequenceEmbedUnavailable } from "../render/embed-unavailable"
import { MarkdownContent } from "../render/markdown"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Textarea } from "../ui/textarea"

// The shared Effect UI helpers of the package draw the DOM their React versions drew.

const ctx: DocBlockRenderContext = {
  renderText: DeltaSpans,
  renderChildren: (h, block) => block.children.map((id) => h.i.key(id).children(id)),
  renderMarkdown: MarkdownContent,
}
const block = (extra: Partial<DocBlock> = {}): DocBlock =>
  ({ id: "b1", type: "callout", props: {}, children: [], ...extra }) as DocBlock

describe("mono breaks", () => {
  test("MonoBreaks puts a <wbr> after each separator, and after `_` and camel humps on request", async () => {
    expect(await viewHtml((h) => MonoBreaks(h, "packages/docs-model/src"))).toBe("packages/<wbr>docs-<wbr>model/<wbr>src")
    expect(await viewHtml((h) => MonoBreaks(h, "DocsChangeEvent"))).toBe("DocsChangeEvent")
    expect(await viewHtml((h) => MonoBreaks(h, "commercial_interpretation", { underscore: true }))).toBe("commercial_<wbr>interpretation")
    expect(await viewHtml((h) => MonoBreaks(h, "NoncommercialTopic", { camel: true }))).toBe("Noncommercial<wbr>Topic")
  })

  test("ChipBreaks cuts a long path into nowrap pieces, and leaves a short word as text", async () => {
    expect(await viewHtml((h) => ChipBreaks(h, "docs_read"))).toBe("docs_read")
    expect(await viewHtml((h) => ChipBreaks(h, "packages/docs-viewer/src/render/delta-spans.tsx"))).toBe(
      ["packages/", "docs-viewer/", "src/", "render/", "delta-spans.tsx"]
        .map((piece) => `<span data-chip-piece="" style="white-space:nowrap">${piece}</span>`)
        .join("<wbr>"),
    )
  })

  test("ListChipBreaks breaks a whole chip only after a list separator", async () => {
    expect(await viewHtml((h) => ListChipBreaks(h, "--root <path>"))).toBe("--root &lt;path&gt;")
    expect(await viewHtml((h) => ListChipBreaks(h, "climb|held-out"))).toBe(
      `<span data-chip-piece="" class="${WHOLE_CHIP_CLASSES}">climb|</span><wbr><span data-chip-piece="" class="${WHOLE_CHIP_CLASSES}">held-out</span>`,
    )
  })
})

describe("DeltaSpans", () => {
  test("marks nest with the reference or link outermost and the code innermost", async () => {
    const mounted = await mountView((h) =>
      DeltaSpans(h, [
        { insert: "plain " },
        { insert: "both", attributes: { bold: true, italic: true, strike: true, code: true, link: "https://example.com" } },
        { insert: "src", attributes: { reference: { kind: "source", path: "src/a.ts", symbol: "foo" } } },
        { insert: "doc", attributes: { reference: { kind: "doc", path: "docs/a", label: "A page" } } },
      ])
    )
    const link = mounted.container.querySelector("a")!
    expect(link.getAttribute("href")).toBe("https://example.com")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noreferrer")
    expect(link.querySelector("del > em > strong > code")!.getAttribute("data-chip-kind")).toBe(chipKind("both"))
    const refs = [...mounted.container.querySelectorAll("[data-spectre-ref]")]
    expect(refs.map((ref) => [ref.getAttribute("data-ref-kind"), ref.getAttribute("data-ref-path"), ref.getAttribute("title"), ref.textContent])).toEqual([
      ["source", "src/a.ts", "src/a.ts", "src"],
      ["doc", "docs/a", "docs/a", "A page"],
    ])
    expect(refs[0]!.getAttribute("data-ref-symbol")).toBe("foo")
    expect(refs[0]!.hasAttribute("data-ref-section")).toBe(false)
    // A doc reference wraps its label, and a source reference does not.
    expect(refs.map((ref) => ref.children.length)).toEqual([0, 1])
    expect(mounted.container.firstChild!.textContent).toBe("plain ")
    await mounted.unmount()
  })

  test("a whole chip in a table cell takes the whole-chip classes", async () => {
    const mounted = await mountView((h) => DeltaSpans(h, [{ insert: "a,b", attributes: { code: true } }], { wholeChipMaxChars: 24 }))
    const code = mounted.container.querySelector("code")!
    expect(code.getAttribute("class")!.endsWith(WHOLE_CHIP_CLASSES)).toBe(true)
    expect(code.querySelectorAll("[data-chip-piece]").length).toBe(2)
    await mounted.unmount()
  })

  test("no spans render nothing", async () => {
    expect(await viewHtml((h) => DeltaSpans(h, undefined))).toBe("")
    expect(await viewHtml((h) => DeltaSpans(h, []))).toBe("")
  })
})

describe("DescribedName", () => {
  test("the name is focusable and described by its tooltip, and the children sit between them", async () => {
    const html = await viewHtml((h) =>
      DescribedName(h, {
        id: "tip-1",
        name: "field",
        tip: "What it is",
        children: h.span("?"),
        nameAttrs: { class: "n", "data-field": "a" },
        tipAttrs: { class: "t" },
      })
    )
    expect(html).toBe(
      '<span data-described="true"><span class="n" data-field="a" data-has-description="true" tabindex="0" aria-describedby="tip-1">field</span><span>?</span><span class="t" role="tooltip" id="tip-1" data-description-tip="true">What it is</span></span>',
    )
  })

  test("a name inside a control takes no tab stop of its own", async () => {
    const mounted = await mountView((h) => DescribedName(h, { id: "tip-2", name: "op", tip: "Tip", focusable: false }))
    const name = mounted.container.querySelector("[data-has-description]")!
    expect(name.hasAttribute("tabindex")).toBe(false)
    expect(name.hasAttribute("aria-describedby")).toBe(false)
    await mounted.unmount()
  })
})

describe("icons", () => {
  test("a lucide icon has lucide-react's svg: defaults, classes and aria-hidden", async () => {
    expect(await viewHtml((h) => DisclosureChevron(h))).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-right" aria-hidden="true" data-disclosure-chevron="true"><path d="m9 18 6-6-6-6"></path></svg>',
    )
    const mounted = await mountView((h) => [
      Maximize2Icon(h, { size: 14, class: "size-3", "stroke-width": "1.5" }),
      LucideIcon("x", [["path", { d: "M18 6 6 18" }]])(h, { "aria-label": "Close" }),
    ])
    const [sized, labelled] = [...mounted.container.querySelectorAll("svg")]
    expect(sized!.getAttribute("class")).toBe("lucide lucide-maximize2 lucide-maximize-2 size-3")
    expect([sized!.getAttribute("width"), sized!.getAttribute("height"), sized!.getAttribute("stroke-width")]).toEqual(["14", "14", "1.5"])
    expect(sized!.querySelectorAll("path").length).toBe(4)
    // An icon with a label of its own is not hidden from assistive tech.
    expect(labelled!.hasAttribute("aria-hidden")).toBe(false)
    expect(labelled!.getAttribute("aria-label")).toBe("Close")
    await mounted.unmount()
  })
})

describe("ui primitives", () => {
  test("Button carries its slot, its variant and its merged classes", async () => {
    const mounted = await mountView((h) => [
      Button(h).children("Save"),
      Button(h, { variant: "ghost", size: "icon-xs", class: "ml-2 size-7" }).attr("type", "button").attr("aria-label", "Close").children("x"),
    ])
    const [save, close] = [...mounted.container.querySelectorAll("button")]
    expect([save!.getAttribute("data-slot"), save!.getAttribute("data-variant"), save!.getAttribute("data-size")]).toEqual(["button", "default", "default"])
    expect(save!.getAttribute("class")).toContain("bg-primary text-primary-foreground")
    expect(save!.getAttribute("class")).toContain("h-9 px-4 py-2")
    expect([close!.getAttribute("data-variant"), close!.getAttribute("data-size"), close!.getAttribute("type")]).toEqual(["ghost", "icon-xs", "button"])
    // tailwind-merge drops the variant's `size-6` for the caller's `size-7`.
    expect(close!.getAttribute("class")).toContain("ml-2 size-7")
    expect(close!.getAttribute("class")).not.toContain("size-6")
    await mounted.unmount()
  })

  test("Input and Textarea carry their slot and the caller's classes", async () => {
    const mounted = await mountView((h) => [
      Input(h, { class: "w-40" }).attr("type", "text").attr("placeholder", "Name"),
      Textarea(h, { class: "min-h-24" }).attr("placeholder", "Note"),
    ])
    const input = mounted.container.querySelector("input")!
    expect([input.getAttribute("data-slot"), input.getAttribute("type"), input.getAttribute("placeholder")]).toEqual(["input", "text", "Name"])
    expect(input.getAttribute("class")).toContain("w-40")
    expect(input.getAttribute("class")).not.toContain("w-full")
    const textarea = mounted.container.querySelector("textarea")!
    expect(textarea.getAttribute("data-slot")).toBe("textarea")
    expect(textarea.getAttribute("class")).toContain("min-h-24")
    expect(textarea.getAttribute("class")).not.toContain("min-h-16")
    await mounted.unmount()
  })
})

describe("descriptor helpers", () => {
  test("El maps a React-style attribute bag onto one element", async () => {
    const html = await viewHtml((h) =>
      El(h, "div", { key: "k", className: "a b", "data-x": 1, "aria-hidden": true, hidden: false, title: null, style: { textAlign: "left", "--w": "2px" } }, "text", El(h, "br", null))
    )
    expect(html).toBe('<div class="a b" data-x="1" aria-hidden="true" style="text-align:left;--w:2px">text<br></div>')
  })

  test("InvalidBlockPlaceholder names the block and still draws its children", async () => {
    const mounted = await mountView((h) => InvalidBlockPlaceholder(h, block({ children: ["c1"] }), ctx, "Callout"))
    const root = mounted.container.firstElementChild!
    expect(root.getAttribute("data-doc-block")).toBe("callout")
    expect(root.getAttribute("data-block-id")).toBe("b1")
    expect(root.firstElementChild!.textContent).toBe("Invalid Callout block — see agent description for the expected shape.")
    expect(root.querySelector("i")!.textContent).toBe("c1")
    await mounted.unmount()
  })

  class Note extends DocsMdxBlock<{ body: string; nested?: unknown }> {
    readonly tag = "Note"
    readonly type = "note"
    readonly targetKind = "note"
    readonly label = "Note"
    readonly agentDescription = "A note."
    render: DocsMdxBlock<{ body: string; nested?: unknown }>["render"] = (h, parsed, context) =>
      h.aside.attr("data-source", parsed.sourceId ?? "").children(
        context.renderMarkdown(h, parsed.data.body),
        parsed.data.nested === undefined ? null : h.footer.children(parsed.data.nested as string),
      )
    parse(input: { attrs: Record<string, string>; body: string }): DocsMdxParsedBlock<{ body: string }> | null {
      return input.body === "" ? null : { tag: this.tag, type: this.type, targetKind: this.targetKind, sourceId: input.attrs["id"] ?? null, data: { body: input.body } }
    }
  }

  test("mdxAdapterDescriptor draws the block in its own element, with its children after it or nested in it", async () => {
    const note = new Note()
    const plain = mdxAdapterDescriptor({ type: "callout", block: note, data: (_block, body) => ({ body }) })
    const nested = mdxAdapterDescriptor({ type: "callout", block: note, data: (_block, body) => ({ body }), nestChildren: true })
    const source = block({ text: [{ insert: "Hello " }, { insert: "there", attributes: { bold: true } }], children: ["c1"] })
    expect(await viewHtml((h) => plain.render(h, source, ctx))).toBe(
      '<div id="block:b1" data-doc-block="callout" data-block-id="b1" data-docs-target="true" data-docs-target-type="callout"><aside data-source="b1"><p>Hello <strong>there</strong></p></aside><i>c1</i></div>',
    )
    expect(await viewHtml((h) => nested.render(h, source, ctx))).toBe(
      '<div id="block:b1" data-doc-block="callout" data-block-id="b1" data-docs-target="true" data-docs-target-type="callout"><aside data-source="b1"><p>Hello <strong>there</strong></p><footer><i>c1</i></footer></aside></div>',
    )
    expect(plain.label).toBe("Note")
  })

  test("parsedMdxAdapterDescriptor shows the placeholder for a body that does not parse", async () => {
    const descriptor = parsedMdxAdapterDescriptor({ type: "callout", block: new Note(), bodyHint: "Body: text." })
    expect(descriptor.agentDescription).toBe("A note. Body: text.")
    expect(await viewHtml((h) => descriptor.render(h, block({ text: [{ insert: "ok" }] }), ctx))).toContain('<aside data-source="b1"><p>ok</p></aside>')
    expect(await viewHtml((h) => descriptor.render(h, block(), ctx))).toContain("Invalid Note block")
  })
})

describe("embed fallbacks", () => {
  test("the unavailable cards name the embed and its src", async () => {
    expect(await viewHtml((h) => CanvasEmbedUnavailable(h, { src: "a.canvas.json" }))).toContain(
      "Interactive canvas (a.canvas.json) — no canvas renderer is wired into this viewer.",
    )
    expect(await viewHtml((h) => SequenceEmbedUnavailable(h, { title: "Login" }))).toContain(
      "Login — no sequence renderer is wired into this viewer.",
    )
  })
})

describe("MarkdownContent", () => {
  test("draws GFM with react-markdown's DOM: tables, task lists, safe links and raw HTML as text", async () => {
    expect(await viewHtml((h) => MarkdownContent(h, "| a | b |\n|:--|--:|\n| 1 | 2 |"))).toBe(
      '<table><thead><tr><th style="text-align:left">a</th><th style="text-align:right">b</th></tr></thead><tbody><tr><td style="text-align:left">1</td><td style="text-align:right">2</td></tr></tbody></table>',
    )
    expect(await viewHtml((h) => MarkdownContent(h, "- [x] done"))).toBe(
      '<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" checked="" disabled=""> done</li>\n</ul>',
    )
    expect(await viewHtml((h) => MarkdownContent(h, "[bad](javascript:alert(1)) [ok](https://a.b) <b>raw</b>"))).toBe(
      '<p><a href="">bad</a> <a href="https://a.b">ok</a> &lt;b&gt;raw&lt;/b&gt;</p>',
    )
    expect(await viewHtml((h) => MarkdownContent(h, "Note[^1]\n\n[^1]: Text."))).toContain('data-footnote-ref="true"')
  })

  test("a fenced block is a code surface with the code block's token classes", async () => {
    expect(await viewHtml((h) => MarkdownContent(h, "```ts\nconst a: string = null\n```"))).toBe(
      '<pre data-code-surface="true"><code class="hljs language-ts"><span class="hljs-keyword">const</span> <span class="hljs-attr">a</span>: <span class="hljs-built_in hljs-type">string</span> = <span class="hljs-literal hljs-null">null</span>\n</code></pre>',
    )
  })
})
