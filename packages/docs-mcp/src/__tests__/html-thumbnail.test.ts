import { expect, test } from "bun:test";
import { LazyChromiumRenderer } from "../chromium-renderer";

test("script-only previews ignore legacy titles and preserve authored static alternatives", async () => {
  const renderer = new LazyChromiumRenderer();
  const preview = (html: string, title?: string, allowScripts = true) =>
    renderer.renderBlockPreview({ id: "chart", type: "html", props: { html, ...(title ? { title } : {}), allowScripts }, children: [] });
  try {
    const script = "<script>document.body.textContent = 'This must never run'</script>";
    const blank = await renderer.renderHtml("<div></div>");
    const fallback = await preview("<canvas></canvas>" + script);
    expect(fallback?.data).toBeTruthy();
    expect(fallback?.data === blank.data).toBe(false);
    expect((await preview('<svg id="root"></svg>' + script))?.data === fallback?.data).toBe(true);
    expect((await preview(script, "Other"))?.data === fallback?.data).toBe(true);
    expect((await preview(script, "<b>Trend</b>"))?.data === fallback?.data).toBe(true);
    expect((await preview(script, "Trend", false))?.data === blank.data).toBe(true);
    for (const html of [
      '<div style="width:20px;height:30px;background:red"></div>',
      "<noscript>Static trend</noscript>",
      '<svg><circle cx="15" cy="15" r="10"/></svg>',
    ]) {
      const staticImage = await renderer.renderHtml(html);
      expect((await preview(html + script))?.data === staticImage.data).toBe(true);
    }
  } finally {
    await renderer.close();
  }
}, 15_000);
