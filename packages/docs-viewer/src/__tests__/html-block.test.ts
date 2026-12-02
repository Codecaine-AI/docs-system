import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { HTML_FRAME_BRIDGE, HTML_FRAME_BRIDGE_HASH, fitHtmlScale, inlineHtmlLayout } from "../components/rich-text/html-frame";
import { HtmlBlock, htmlEmbedDocument, type HtmlBlockProps } from "../components/rich-text/html";
import { mountComponent } from "../effect-ui/testing/mount";
import { checkStateProps } from "../../../docs-model/src/components/validate";
import { docToPM, pmToDoc } from "../editor/core/convert";
import { mdxToDoc } from "../../../docs-cli/src/migrate/mdx-to-doc";

/** The block's markup, and its frame's srcdoc: the author's HTML must live only in there. */
async function renderBlock(props: HtmlBlockProps) {
  const mounted = await mountComponent(HtmlBlock, props);
  const html = mounted.container.innerHTML;
  const frame = mounted.container.querySelector("iframe")!;
  const result = { html, srcdoc: frame.getAttribute("srcdoc") ?? "", scripts: mounted.container.querySelectorAll("script").length };
  await mounted.unmount();
  return result;
}

describe("portable HTML block", () => {
  it("keeps author HTML inside an opaque sandbox with scripts disabled by default", async () => {
    const author = '<script>parent.document.body.remove()</script><svg><text>Hello</text></svg>';
    const { html, srcdoc, scripts } = await renderBlock({ title: "Diagram", html: author });
    expect(html).toContain('sandbox="allow-scripts"');
    expect(srcdoc).toContain('sha256-');
    expect(htmlEmbedDocument('<script>bad()</script>')).not.toContain("script-src 'unsafe-inline'");
    expect(html).toContain('title="Diagram"');
    // The author's script is text of the frame's srcdoc, never an element of the page.
    expect(srcdoc).toContain(author);
    expect(scripts).toBe(0);
    expect(html).not.toContain('allow-same-origin');
    expect(html).not.toContain('download');
  });
  it("enables only explicit sandbox scripts and constrains resources before author markup", async () => {
    const raw = htmlEmbedDocument('<meta http-equiv="Content-Security-Policy" content="default-src *"><button onclick="this.textContent=42">Run</button>', true);
    expect(raw.indexOf("default-src 'none'")).toBeLessThan(raw.indexOf('default-src *'));
    expect(raw).toContain("script-src 'unsafe-inline'");
    expect(raw).toContain("img-src data:");
    expect(raw).toContain("connect-src 'none'");
    const rendered = await renderBlock({ html: raw, title: "Interactive diagram", allowScripts: true });
    expect(rendered.html).toContain('sandbox="allow-scripts"');
    expect(rendered.html).not.toContain('allow-same-origin');
    expect(rendered.srcdoc).toContain("script-src 'unsafe-inline'");
  });
  it("validates closed typed props and height limits", () => {
    expect(checkStateProps("html", { html: "<p>Hello</p>", title: "Hello", height: 400 })).toEqual([]);
    for (const invalid of [{ html: "", title: "", height: 10 }, { html: "", title: "", src: "external.html" }, { html: "", title: "", allowScripts: "yes" }]) {
      expect(checkStateProps("html", invalid).length).toBeGreaterThan(0);
    }
  });
  it("imports explicit Html components while ordinary HTML code examples remain code", () => {
    const source = '<Html title="My diagram" allowScripts="true" height="500">\n<style>p{color:red}</style><p>Hello</p>\n</Html>\n\n```html\n<p>Example only</p>\n```';
    const { doc, warnings } = mdxToDoc(source, "docs/example.mdx");
    const block = Object.values(doc.blocks).find(b => b.type === "html")!;
    expect(block.props).toEqual({ html: '<style>p{color:red}</style><p>Hello</p>', title: "My diagram", height: 500, allowScripts: true });
    expect(Object.values(doc.blocks).some(b => b.type === "code")).toBe(true);
    expect(warnings).toEqual([]);
    const roundTrip = pmToDoc(docToPM(doc), doc, () => "new-id");
    expect(roundTrip.blocks[block.id]).toEqual(block);
  });
});

 describe("HTML sizing policy", () => {
  it("authorizes only the exact measurement bridge when author scripts are disabled", () => {
    expect(createHash("sha256").update(HTML_FRAME_BRIDGE).digest("base64")).toBe(HTML_FRAME_BRIDGE_HASH);
    const source = htmlEmbedDocument('<button onclick="bad()">Run</button>');
    expect(source).toContain(`script-src 'sha256-${HTML_FRAME_BRIDGE_HASH}'`);
    expect(source.indexOf('Content-Security-Policy')).toBeLessThan(source.indexOf('<script>'));
  });
  it("fits both axes without enlarging small content in the expanded viewer", () => {
    expect(fitHtmlScale(1600, 1000, 800, 600)).toBe(0.5);
    expect(fitHtmlScale(800, 2000, 800, 600)).toBe(0.3);
    expect(fitHtmlScale(200, 100, 800, 600)).toBe(1);
  });
  it("fits the inline preview to the width only and scrolls past min(600px, 70vh)", () => {
    // Tall content keeps scale 1 (readable text) and scrolls inside a 600px area.
    expect(inlineHtmlLayout(800, 2000, 800, 1000)).toEqual({ scale: 1, areaHeight: 600, scrolls: true });
    // A wide artifact still scales down to the column; the scaled height decides the scroll.
    expect(inlineHtmlLayout(1600, 1000, 800, 1000)).toEqual({ scale: 0.5, areaHeight: 500, scrolls: false });
    // A short window caps the area at 70% of its height.
    expect(inlineHtmlLayout(800, 2000, 800, 500)).toEqual({ scale: 1, areaHeight: 350, scrolls: true });
    // Small content never scales up and sits at its own height.
    expect(inlineHtmlLayout(200, 100, 800, 1000)).toEqual({ scale: 1, areaHeight: 100, scrolls: false });
    // A scrolling area fits the width its vertical scrollbar leaves, so the right edge stays visible.
    expect(inlineHtmlLayout(800, 2000, 800, 1000, 16)).toEqual({ scale: 0.98, areaHeight: 600, scrolls: true });
    expect(inlineHtmlLayout(1600, 1000, 800, 1000, 16)).toEqual({ scale: 0.5, areaHeight: 500, scrolls: false });
  });
});
