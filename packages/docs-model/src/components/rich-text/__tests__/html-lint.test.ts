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
  test("self-contained HTML (including anchor links and allowScripts: true) passes with zero findings", () => {
    const doc = docWithHtml({
      title: "Interactive Panel Mockup",
      allowScripts: true,
      html: `
        <style>.box { padding: 12px; color: #e6ebf5; }</style>
        <div class="box">
          <span>Status: ready</span>
          <a href="https://example.com/docs">Reference</a>
        </div>
        <script>document.querySelector(".box").dataset.ready = "1";</script>
      `,
    });
    expect(runLintRules(doc, { phase: "complete" }, htmlLintRules).findings).toEqual([]);
  });

  test("flags empty title/html, external subresources, script without allowScripts, and heavy prose copy", () => {
    const empty = docWithHtml({ title: "  ", html: "   " });
    expect(runLintRules(empty, { phase: "complete" }, htmlLintRules).findings.map((f) => f.evidence)).toEqual([
      "empty title",
      "empty html",
    ]);

    const externalAndScript = docWithHtml({
      title: "Broken External Mockup",
      html: `
        <link rel="stylesheet" href="https://cdn.example.com/app.css" />
        <style>@import "https://fonts.example.com/inter.css"; .bg { background: url(https://img.example.com/a.png); }</style>
        <img src="https://img.example.com/logo.png" />
        <script>console.log("blocked");</script>
      `,
    });
    const findings = runLintRules(externalAndScript, { phase: "complete" }, htmlLintRules).findings;
    expect(findings.filter((f) => f.ruleId === "html.external-resource")).toHaveLength(4);
    expect(findings.filter((f) => f.ruleId === "html.script-flag").map((f) => f.evidence)).toEqual([
      "script-without-allowScripts",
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
    // Trim 380 -> 360 words and tweak markup while keeping the legacy external image.
    const edited = docWithHtml({
      title: "Legacy Graphic Updated",
      html: `<section><img src="https://cdn.example.com/old.png" /><div>${Array(360).fill("copy").join(" ")}</div></section>`,
    });
    const findings = runLintRules(edited, { phase: "complete", baseline }, htmlLintRules).findings;
    expect(findings.length).toBe(2);
    expect(findings.every((f) => f.introduced === false)).toBe(true);
  });
});
