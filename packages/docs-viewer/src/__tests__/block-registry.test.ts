import { describe, expect, it } from "bun:test";
import { componentHtml, viewHtml } from "../effect-ui/testing/mount";
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { DOC_BLOCK_TYPES } from "@codecaine-ai/docs-model/doc-schema";
import { DocBlockRenderer } from "../render/DocBlockRenderer";
import { deltaToMarkdown, type DocBlockRenderContext, getDocBlockDescriptor } from "../render/block-registry";

/** Minimal render context — enough to drive descriptors directly. */
function makeCtx(overrides: Partial<DocBlockRenderContext> = {}): DocBlockRenderContext {
  return {
    renderText: () => null,
    renderChildren: () => null,
    renderMarkdown: () => null,
    ...overrides,
  };
}

function block(blockType: DocBlock["type"], props: Record<string, unknown> = {}): DocBlock {
  return { id: `${blockType}-1`, type: blockType, props, children: [] };
}

/** Wraps a single block in a minimal one-page DocDocument. */
function singleBlockDoc(example: DocBlock): DocDocument {
  return {
    schemaVersion: 1,
    id: `registry-${example.type}`,
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: [example.id] },
      [example.id]: example,
    },
  };
}

describe("block registry", () => {
  it("resolves a descriptor for every doc.json block type", async () => {
    for (const blockType of DOC_BLOCK_TYPES) {
      const descriptor = getDocBlockDescriptor(blockType);
      expect(descriptor).not.toBeNull();
      if (!descriptor) continue;
      expect(descriptor.type).toBe(blockType);
      expect(descriptor.targetKind.length).toBeGreaterThan(0);
      expect(descriptor.agentDescription.length).toBeGreaterThan(0);
      expect(descriptor.patchOps.length).toBeGreaterThan(0);
      expect(typeof descriptor.render).toBe("function");
    }
  });

  it("returns null for unknown and retired block types", async () => {
    expect(getDocBlockDescriptor("wormhole")).toBeNull();
    // Retired types never reach the registry: doc-schema validation coerces
    // them to callout, so the registry must not resurrect descriptors.
    for (const retired of [
      "decision",
      "checklist",
      "attachment",
      "agent-contract",
      "tabs",
      "data-model",
      "api-surface",
      "mermaid",
    ]) {
      expect(getDocBlockDescriptor(retired)).toBeNull();
    }
  });

  it.each([
    ["appends a body-format hint to the parse-reuse block types' agentDescription", async () => {
      expect(getDocBlockDescriptor("code")?.agentDescription).toContain("annotations");
    }],
    ["documents the v2 entry fields in the agentDescription", async () => {
      const description = getDocBlockDescriptor("file-tree")?.agentDescription ?? "";
      expect(description).toContain("change?");
      expect(description).toContain("renamed");
      expect(description).toContain("from?");
      expect(description).toContain('trailing "/"');
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("file-tree — mdx adapter + tree rendering", () => {
  function fileTreeDoc(props: Record<string, unknown>): DocDocument {
    return singleBlockDoc({ id: "tree-1", type: "file-tree", props, children: [] });
  }

  async function renderTree(props: Record<string, unknown>): Promise<string> {
    return await componentHtml(DocBlockRenderer, { document: fileTreeDoc(props) });
  }

  async function treeDom(props: Record<string, unknown>): Promise<HTMLElement> {
    const host = document.createElement("div");
    host.innerHTML = await renderTree(props);
    return host;
  }

  /** One summary per row: guides, change glyph, visible name (sr-only words dropped). */
  function rowSummaries(host: HTMLElement): string[] {
    return Array.from(host.querySelectorAll("[role='listitem']")).map((row) => {
      const guides = Array.from(row.querySelectorAll("[data-g]"))
        .map((guide) => guide.getAttribute("data-g"))
        .join(",");
      const name = row.querySelector(".docs-tree__name")?.textContent ?? "";
      const change = row.getAttribute("data-change");
      return [guides || "-", change, name].filter(Boolean).join(" ");
    });
  }

  it("nests flat paths under derived directories with joined elbow guides", async () => {
    const host = await treeDom({
      entries: [
        { path: "src/runtime/registry.ts" },
        { path: "src/runtime/dispatch.ts" },
        { path: "src/index.ts" },
      ],
    });
    expect(host.querySelector('[data-docs-block-type="file-tree"]')?.getAttribute("data-source-id")).toBe("tree-1");
    expect(rowSummaries(host)).toEqual([
      "- src/",
      "tee runtime/",
      "pipe,tee dispatch.ts",
      "pipe,end registry.ts",
      "end index.ts",
    ]);
    // Full paths live in the entry attribute; derived dirs carry none.
    expect(host.querySelector('[data-docs-file-tree-entry="src/runtime/registry.ts"]')).not.toBeNull();
    expect(host.querySelector('[data-docs-file-tree-entry="src/"]')).toBeNull();
    // No "." root row and no box-drawing glyphs: guides are drawn, not typed.
    expect(host.textContent).not.toContain("└");
  });

  it("sorts directories before files, then alphabetically", async () => {
    const host = await treeDom({
      entries: [{ path: "zeta.ts" }, { path: "alpha.ts" }, { path: "beta/inner.ts" }],
    });
    expect(rowSummaries(host).map((row) => row.split(" ").pop())).toEqual([
      "beta/",
      "inner.ts",
      "alpha.ts",
      "zeta.ts",
    ]);
  });

  it("marks each change with a gutter glyph and its word, only on explicit entries", async () => {
    const host = await treeDom({
      entries: [
        { path: "src/a.ts", change: "added" },
        { path: "src/b.ts", change: "removed" },
        { path: "src/c.ts", change: "modified" },
      ],
    });
    const marks = Array.from(host.querySelectorAll(".docs-tree__mark")).map((mark) => mark.textContent);
    expect(marks).toEqual(["", "+added", "−removed", "~modified"]);
    expect(host.querySelector("[data-diff]")).not.toBeNull();
    // Derived parent dirs never carry change state.
    expect(rowSummaries(host)[0]).toBe("- src/");
  });

  it("has no diff gutter when nothing changed", async () => {
    const host = await treeDom({ entries: [{ path: "src/lib/doc-ops.ts" }, { path: "README.md" }] });
    expect(host.querySelector("[data-diff]")).toBeNull();
    expect(host.querySelector(".docs-tree__mark")).toBeNull();
    expect(host.querySelector("[data-docs-file-tree-change]")).toBeNull();
  });

  it("shows a renamed entry's old path relative to its new folder, full path in the title", async () => {
    const host = await treeDom({
      entries: [
        { path: "src/agents/planner.ts", change: "renamed", from: "src/agents/orchestrator.ts" },
        { path: "src/flows/lib.ts", change: "renamed", from: "src/waterfall/lib.ts" },
      ],
    });
    const froms = Array.from(host.querySelectorAll(".docs-tree__from"));
    expect(froms.map((from) => from.textContent)).toEqual(["orchestrator.ts", "../waterfall/lib.ts"]);
    expect(froms.map((from) => from.getAttribute("title"))).toEqual([
      "src/agents/orchestrator.ts",
      "src/waterfall/lib.ts",
    ]);
    expect(host.querySelector('[data-docs-file-tree-entry="src/agents/planner.ts"] .docs-tree__name')?.textContent).toBe(
      "planner.ts",
    );
  });

  it("filters malformed entries and strips malformed optional fields without crashing", async () => {
    const host = await treeDom({
      entries: [
        null,
        "not an object",
        { note: "no path" },
        { path: 42 },
        { path: "ok.ts", change: "exploded", note: 7, from: 3 },
        { path: "   " },
      ],
    });
    expect(rowSummaries(host)).toEqual(["- ok.ts"]);
    expect(host.querySelector("[data-docs-file-tree-change]")).toBeNull();
  });

  it("renders the empty-tree placeholder when entries are absent or not an array", async () => {
    for (const props of [{}, { entries: "nope" }, { entries: [] }]) {
      const html = await renderTree(props as Record<string, unknown>);
      expect(html).toContain('data-docs-block-type="file-tree"');
      expect(html).toContain("(no entries)");
    }
  });
});

describe("structured-table / interaction-surface — props-driven descriptors", () => {
  it("structured-table renders the component from typed props", async () => {
    const doc = singleBlockDoc({
      id: "table-1",
      type: "structured-table",
      props: {
        title: "Agent roster",
        density: "compact",
        columns: ["Agent", "Model"],
        rows: [["planner", "fable-5"], ["worker"]],
      },
      children: [],
    });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    expect(html).toContain('data-doc-block="structured-table"');
    expect(html).toContain('data-docs-block-type="structured-table"');
    expect(html).toContain("Agent roster");
    expect(html).toContain("planner");
    expect(html).not.toContain("Invalid Structured Table block");
  });

  it("structured-table falls back to the placeholder on malformed columns/rows", async () => {
    for (const props of [
      {}, // no columns at all
      { columns: ["A"], rows: [[1]] }, // non-string cell
      { columns: [], rows: [] }, // empty header
      { columns: ["A"], rows: "nope" }, // rows not an array
    ]) {
      const doc = singleBlockDoc({
        id: "table-1",
        type: "structured-table",
        props: props as Record<string, unknown>,
        children: [],
      });
      const html = await componentHtml(DocBlockRenderer, { document: doc });
      expect(html).toContain("Invalid Structured Table block");
      expect(html).toContain('data-block-id="table-1"');
      expect(html).not.toContain('data-docs-block-type="structured-table"');
    }
  });

  it("interaction-surface renders operation signatures from typed props", async () => {
    const doc = singleBlockDoc({
      id: "surface-1",
      type: "interaction-surface",
      props: {
        title: "File-tree block surface",
        operations: [
          {
            name: "file-tree.addEntry",
            description: "Append a path entry",
            params: [
              { name: "path", type: "string", required: true },
              { name: "note", type: "string", required: false },
            ],
            returns: "props patch",
            kind: "action",
          },
          { name: "file-tree.entries", returns: "FileTreeEntry[]", kind: "query" },
        ],
      },
      children: [],
    });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    expect(html).toContain('data-doc-block="interaction-surface"');
    expect(html).toContain('data-docs-block-type="interaction-surface"');
    expect(html).toContain('data-interaction-operation="file-tree.addEntry"');
    expect(html).toContain("Append a path entry");
    // The title heads the panel as written (no title-casing).
    expect(html).toContain("File-tree block surface");
    // The collapsed line is one line per operation: the real dotted name,
    // an elided param list (`()` with no params), then `→ returns`. The name's
    // tooltip (kind badge + purpose) is dropped here to read the visible line.
    // Params sit in a "Parameters" card when the operation is opened.
    const text = html
      .replace(/<span[^>]*role="tooltip"[^>]*>.*?<\/span><\/span>(?:<span data-operation-tip-purpose[^>]*>.*?<\/span>)?<\/span>/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/&gt;/g, ">");
    expect(text).toContain("file-tree.addEntry(…) → props patch");
    expect(text).toContain("file-tree.entries() → FileTreeEntry[]");
    expect(text).toContain("Parameters");
    expect(html).toContain('data-sig-token="name"');
    expect(html).not.toContain("data-card-shell");
    // Kind and purpose live in the name's tooltip.
    expect(html).toContain('data-operation-tip-purpose="true"');
    expect(html).toContain('data-operation-kind-badge="query"');
    expect(html).not.toContain("Invalid Interaction Surface block");
  });

  it("interaction-surface falls back to the placeholder on malformed operations", async () => {
    for (const operations of [
      undefined, // absent
      [], // empty
      [{ params: [] }], // operation without a name
      [{ name: "op", kind: "mutation" }], // unknown kind
      [{ name: "op", params: [{ type: "string" }] }], // param without a name
      [{ name: "op", params: "nope" }], // params not an array
    ]) {
      const doc = singleBlockDoc({
        id: "surface-1",
        type: "interaction-surface",
        props: operations === undefined ? {} : { operations },
        children: [],
      });
      const html = await componentHtml(DocBlockRenderer, { document: doc });
      expect(html).toContain("Invalid Interaction Surface block");
      expect(html).toContain('data-block-id="surface-1"');
      expect(html).not.toContain('data-docs-block-type="interaction-surface"');
    }
  });
});

describe("code — optional props.annotations", () => {
  function codeDoc(props: Record<string, unknown>): DocDocument {
    return singleBlockDoc({
      id: "code-1",
      type: "code",
      props,
      text: [{ insert: "const a = 1;\nconst b = 2;\nconst c = a + b;" }],
      children: [],
    });
  }

  it("renders the annotated code block when valid annotations exist", async () => {
    const doc = codeDoc({
      language: "ts",
      annotations: [
        { lines: "1", label: "Setup", note: "Declares the first operand." },
        { lines: "3", note: "The sum." },
      ],
    });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    expect(html).toContain('data-doc-block="code"');
    expect(html).toContain('data-code-annotations="code-1"');
    expect(html).toContain("Declares the first operand.");
    // Code text survives highlighting (hljs token spans split the raw text,
    // so compare with tags stripped) and carries ts token spans.
    expect(html.replace(/<[^>]+>/g, "")).toContain("const c = a + b;");
    expect(html).toContain("hljs-keyword");
  });

  it("skips malformed annotation entries but keeps the valid ones", async () => {
    const doc = codeDoc({
      annotations: [
        { lines: 2, note: "numeric lines — malformed" },
        { lines: "2", note: "" }, // empty note — malformed
        { lines: "2", note: "The second operand." },
        "not an object",
      ],
    });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    expect(html).toContain('data-code-annotations="code-1"');
    expect(html).toContain("The second operand.");
    expect(html).not.toContain("malformed");
  });

  it("renders plain code with no notes column when annotations are absent or entirely malformed, one wrapping row per line", async () => {
    for (const props of [
      {},
      { annotations: [] },
      { annotations: [{ lines: 4, note: 7 }] },
      { annotations: "nope" },
    ]) {
      const doc = codeDoc(props as Record<string, unknown>);
      const html = await componentHtml(DocBlockRenderer, { document: doc });
      expect(html).toContain('data-doc-block="code"');
      expect(html).not.toContain("data-code-annotations");
      expect(html).not.toContain("data-code-layout");
      expect(html).toContain("<pre");
      expect(html).toContain("const a = 1;");
      // Each line is its own row whose text cell wraps, so a long line never scrolls the panel sideways.
      expect(html).toContain('data-code-line="1"');
      expect(html).toMatch(/<code class="hljs [^"]*whitespace-pre-wrap/);
    }
  });
});

describe("code — syntax highlighting on the plain path", () => {
  function codeDoc(text: string, props: Record<string, unknown> = {}): DocDocument {
    return singleBlockDoc({
      id: "code-1",
      type: "code",
      props,
      text: [{ insert: text }],
      children: [],
    });
  }

  it("renders hljs token spans for a declared language", async () => {
    const doc = codeDoc("const a = 1;", { language: "ts" });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    expect(html).toContain('data-language="ts"');
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html).toContain('<span class="hljs-number">1</span>');
    expect(html.replace(/<[^>]+>/g, "")).toContain("const a = 1;");
  });

  it("pretty-prints one-liner JSON into nested form (display only) with tokens", async () => {
    const doc = codeDoc('{"name":"app","ok":true}', { language: "json" });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    // Nested multi-line structure, never the one-liner: one row per displayed line (hljs escapes quotes).
    const rows = [...html.matchAll(/<code class="hljs[^"]*"[^>]*>(.*?)<\/code>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"'));
    // Effect UI's HTML writer leaves quotes in text unescaped; React's wrote &quot;. The text is the same.
    expect(rows).toEqual(["{", '  "name": "app",', '  "ok": true', "}"]);
    expect(html).toContain("hljs-attr");
  });

  it("escapes markup in code with no matching grammar", async () => {
    const doc = codeDoc('<script>alert("x")</script>', { language: "klingon" });
    const html = await componentHtml(DocBlockRenderer, { document: doc });
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("delta projections", () => {
  it("projects marks to markdown", async () => {
    expect(
      deltaToMarkdown([
        { insert: "plain " },
        { insert: "bold", attributes: { bold: true } },
        { insert: " and " },
        { insert: "code", attributes: { code: true } },
        { insert: " and " },
        { insert: "site", attributes: { link: "https://example.com" } },
        { insert: " and " },
        {
          insert: "schema",
          attributes: { reference: { kind: "source", path: "apps/frontend/src/lib/docs-model/doc-schema.ts" } },
        },
      ]),
    ).toBe(
      "plain **bold** and `code` and [site](https://example.com) and [schema](apps/frontend/src/lib/docs-model/doc-schema.ts)",
    );
  });
});

describe("image block type — resolveAssetSrc (TG7.3)", () => {
  it.each([
    ["image block resolves its src through ctx.resolveAssetSrc when provided", async () => {
      const descriptor = getDocBlockDescriptor("image");
      expect(descriptor).not.toBeNull();
      const ctx = makeCtx({
        resolveAssetSrc: (src) => `https://api.example.com/asset?path=${encodeURIComponent(src)}`,
      });
      const html = await viewHtml((h) => descriptor!.render(h, block("image", { src: "./assets/images/sample.png", alt: "Sample" }), ctx));
      expect(html).toContain(
        'src="https://api.example.com/asset?path=.%2Fassets%2Fimages%2Fsample.png"',
      );
      expect(html).not.toContain('src="./assets/images/sample.png"');
    }],
    ["image block falls back to the raw src when resolveAssetSrc is omitted (non-regression)", async () => {
      const descriptor = getDocBlockDescriptor("image");
      expect(descriptor).not.toBeNull();
      const ctx = makeCtx();
      const html = await viewHtml((h) => descriptor!.render(h, block("image", { src: "./assets/images/sample.png" }), ctx));
      expect(html).toContain('src="./assets/images/sample.png"');
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("HTML block type — descriptor", () => {
  it("shows a saved title and caption outside the sandbox, with no generated name on untitled blocks", async () => {
    const render = (props: Record<string, unknown>) => componentHtml(DocBlockRenderer, {
      document: singleBlockDoc(block("html", { html: "<p>Map</p>", ...props })),
    });
    const saved = await render({ title: "HTML diagram", caption: "Routes <north>" });
    const page = new DOMParser().parseFromString(saved, "text/html");
    expect(page.querySelector("iframe")?.title).toBe("HTML diagram");
    expect(page.querySelector("figcaption")?.textContent).toBe("Routes <north>");
    expect(page.body.textContent).toBe("HTML diagramRoutes <north>");
    const fresh = await render({});
    expect(fresh).toContain('title="HTML content"');
    expect(fresh).not.toContain(">HTML content<");
    expect(fresh).not.toContain("<figcaption");
  });
});

describe("video block type — descriptor", () => {
  it.each([
    ["shows the saved title and caption and names the provider link", async () => {
      const descriptor = getDocBlockDescriptor("video");
      expect(descriptor).not.toBeNull();
      const html = await viewHtml((h) => descriptor!.render(h, block("video", {
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            title: "Docs walkthrough",
            caption: "An external video.",
          }),
          makeCtx(),
        ));
      expect(html).toContain('data-doc-block="video"');
      // The player loads only when the reader asks (VideoDocsBlock.test.tsx).
      expect(html).not.toContain("<iframe");
      expect(html).toContain('data-video-provider="youtube"');
      expect(html).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
      expect(html).toContain('aria-label="Watch Docs walkthrough (youtube.com/watch?v=dQw4w9WgXcQ)"');
      expect(html).toContain(">Docs walkthrough<");
      expect(html).toContain("An external video.");
    }],
    ["renders a link card (never an iframe) for a non-provider url", async () => {
      const descriptor = getDocBlockDescriptor("video");
      const html = await viewHtml((h) => descriptor!.render(h, block("video", { url: "https://example.com/talk" }), makeCtx()));
      expect(html).not.toContain("<iframe");
      expect(html).toContain('href="https://example.com/talk"');
      expect(html).toContain('rel="noopener noreferrer"');
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it.each([
    ["resolves a bundle-relative src through ctx.resolveAssetSrc like image (TG7.3)", async () => {
      const descriptor = getDocBlockDescriptor("video");
      const ctx = makeCtx({
        resolveAssetSrc: (src) => `https://api.example.com/asset?path=${encodeURIComponent(src)}`,
      });
      const html = await viewHtml((h) => descriptor!.render(h, block("video", { src: "./assets/videos/demo.mp4" }), ctx));
      expect(html).toContain("<video");
      expect(html).toContain(
        'src="https://api.example.com/asset?path=.%2Fassets%2Fvideos%2Fdemo.mp4"',
      );
      expect(html).not.toContain('src="./assets/videos/demo.mp4"');
    }],
    ["falls back to the raw src when resolveAssetSrc is omitted (non-regression)", async () => {
      const descriptor = getDocBlockDescriptor("video");
      const html = await viewHtml((h) => descriptor!.render(h, block("video", { src: "./assets/videos/demo.mp4" }), makeCtx()));
      expect(html).toContain('src="./assets/videos/demo.mp4"');
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});
