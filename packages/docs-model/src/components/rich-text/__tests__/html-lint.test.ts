import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { htmlLintRules } from "../html-lint";

function docWithHtml(props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: "html-doc",
    title: "HTML Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["h1"] },
      h1: { id: "h1", type: "html", props, children: [] },
    },
  };
}

describe("html block lint rules (cp10)", () => {
  test("self-contained HTML (anchors, SVG xmlns, data URIs, comments, data-src, pre text, JSON script) passes cleanly", () => {
    const doc = docWithHtml({
      title: "Interactive Panel Mockup",
      allowScripts: true,
      html: `
        <!-- <img src="https://ignored.example.com/x.png" /><script>ignored()</script> -->
        <style>.box { padding: 12px; background: url(data:image/svg+xml;utf8,<svg/>); }</style>
        <div class="box">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" /></svg>
          <img src="data:image/png;base64,iVBORw0KGgo=" data-src="https://example.com/lazy.png" />
          <pre>CSS syntax example: background: url(https://example.com/a.png)</pre>
          <a href="https://example.com/docs">Reference</a>
          <button onclick="toggle()">Toggle</button>
        </div>
        <script type="application/json">{"ok":true}</script>
        <script>document.querySelector(".box").dataset.ready = "1";</script>
      `,
    });
    expect(runLintRules(doc, { phase: "complete" }, htmlLintRules).findings).toEqual([]);

    // Non-executing JSON script without allowScripts also passes.
    const jsonOnly = docWithHtml({
      title: "Data Payload",
      html: `<div>Ready</div><script type="application/json">{"v":1}</script>`,
    });
    expect(runLintRules(jsonOnly, { phase: "complete" }, htmlLintRules).findings).toEqual([]);
  });

  test("unused script permission warns without blocking static or data-only HTML", () => {
    const html = `<!-- <script>ignored()</script> --><p title="example onclick=run()">Ready</p>
      <script type="application/json">{"value":1}</script>`;
    for (const phase of ["draft", "complete"] as const) {
      const report = runLintRules(docWithHtml({ title: "Data", html, allowScripts: true }), { phase }, htmlLintRules);
      expect(report.blocking).toEqual([]);
      expect(report.findings).toMatchObject([{
        ruleId: "html.unused-allow-scripts", severity: "warning", field: "props.allowScripts", blockId: "h1",
      }]);
    }
  });

  test("script permission covers modules, handlers and script URLs", () => {
    for (const html of [
      '<script type="module">draw()</script>',
      '<button title="A > B" ONCLICK = "run()">Run</button>',
      '<svg onload="draw()"></svg>',
      '<a href="javascript:run()">Run</a>',
    ]) {
      const doc = docWithHtml({ title: "Interactive", html, allowScripts: true });
      expect(runLintRules(doc, { phase: "complete" }, htmlLintRules).findings).toEqual([]);
    }
  });

  test("flags empty title/html, remote & relative subresources, unflagged scripts/inline handlers, and heavy copy", () => {
    const empty = docWithHtml({ title: "  ", html: "   " });
    expect(runLintRules(empty, { phase: "complete" }, htmlLintRules).findings.map((f) => f.evidence)).toEqual([
      "empty title",
      "empty html",
    ]);

    const externalAndScript = docWithHtml({
      title: "Broken External Mockup",
      html: `
        <link rel="stylesheet" href="/app.css" />
        <style>@import "https://fonts.example.com/inter.css"; .bg { background: url(https://img.example.com/a.png); }</style>
        <img src="logo.png" />
        <img src=https://cdn.example.com/unquoted.png />
        <button onclick="run()">Run</button>
        <script>console.log("blocked");</script>
      `,
    });
    const findings = runLintRules(externalAndScript, { phase: "complete" }, htmlLintRules).findings;
    expect(findings.filter((f) => f.ruleId === "html.external-resource").map((f) => f.evidence)).toEqual([
      "/app.css",
      "logo.png",
      "https://cdn.example.com/unquoted.png",
      "https://img.example.com/a.png",
      "https://fonts.example.com/inter.css",
    ]);
    expect(findings.filter((f) => f.ruleId === "html.script-flag").map((f) => f.evidence)).toEqual([
      "script-without-allowScripts",
      "inline-handler-without-allowScripts",
    ]);

    const heavy = docWithHtml({
      title: "Wordy Graphic",
      html: `<div>${Array(360).fill("paragraph").join(" ")}</div>`,
    });
    expect(runLintRules(heavy, { phase: "complete" }, htmlLintRules).findings.map((f) => f.ruleId)).toEqual([
      "html.text-heavy",
    ]);
  });

  test("stable baseline keys keep legacy html findings non-blocking across unrelated edits", () => {
    const baseline = docWithHtml({
      title: "Legacy Graphic",
      html: `<img src="https://cdn.example.com/old.png" /><div>${Array(380).fill("copy").join(" ")}</div>`,
    });
    const edited = docWithHtml({
      title: "Legacy Graphic Updated",
      html: `<section><img src="https://cdn.example.com/old.png" /><div>${Array(360).fill("copy").join(" ")}</div></section>`,
    });
    const findings = runLintRules(edited, { phase: "complete", baseline }, htmlLintRules).findings;
    expect(findings.length).toBe(2);
    expect(findings.every((f) => f.introduced === false)).toBe(true);
  });
});
