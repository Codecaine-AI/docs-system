import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { validateInteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { validateDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import { validateSequenceDocument } from "@codecaine-ai/sequence/schema";
import { loadCorpus } from "./corpus";

const embeds = "e2e/fixtures/corpus/40-embeds";
const sealPath = "private/seal/seal.json";
const draft = "private/rounds/01/0/drafts/astra";
const diagram = "assets/sequences/login-flow.sequence.json";
let base: string;

function sha(data: Buffer | string) {
  return createHash("sha256").update(data).digest("hex");
}

function save(path: string, data: Buffer | string) {
  mkdirSync(dirname(join(base, path)), { recursive: true });
  writeFileSync(join(base, path), data);
  return sha(data);
}

function visualDoc() {
  const doc: DocDocument = JSON.parse(readFileSync(join(embeds, "doc.json"), "utf8"));
  doc.blocks.root.props = { generated_by: "private-author", upstream_path: "private-location" };
  doc.blocks["b-lead"].text = [
    { insert: "Read", attributes: { bold: true, link: "https://private-link" } },
    { insert: "this", attributes: { reference: { kind: "doc", path: "private-doc", label: "Guide", section: "private-part" } } },
  ];
  doc.blocks["private-table"] = {
    id: "private-table", type: "structured-table", children: [],
    props: { columns: ["Title"], rows: [[[{ insert: "Cell", attributes: { link: "private-target" } }]]] },
  };
  doc.blocks["private-diagram"] = {
    id: "private-diagram", type: "html", children: [],
    props: {
      title: "Visual",
      html: '<!--private-comment--><style>/*private-style*/ #private-arrow{fill:red}</style>' +
        '<a href="private-page">Text</a><svg><path marker-end="url(#private-arrow)"/><marker id="private-arrow"/></svg>',
    },
  };
  doc.blocks["private-chart"] = {
    id: "private-chart", type: "chart", children: [],
    props: {
      chartType: "bar", title: "Releases", summary: "Two releases.", source: "private-source",
      data: { categories: ["Monday"], series: [{ name: "Count", values: [2] }] },
    },
  };
  doc.blocks.root.children.push("private-table", "private-diagram", "private-chart");
  return doc;
}

function bundle(dir: string, id: string, text = "Source") {
  const files: Record<string, string> = {};
  const doc = id === "01" ? visualDoc() : {
    schemaVersion: 1, id: "private-page-" + id, title: "Embeds", root: "private-root",
    blocks: {
      "private-root": { id: "private-root", type: "paragraph", props: {}, children: ["private-content"] },
      "private-content": { id: "private-content", type: "paragraph", props: {}, text: [{ insert: text }], children: [] },
    },
  };
  files["doc.json"] = save(join(dir, "doc.json"), JSON.stringify(doc));
  if (id === "01") {
    for (const path of [diagram, "assets/canvases/interaction-surfaces.canvas.json", "assets/images/two-renders.svg"]) {
      files[path] = save(join(dir, path), readFileSync(join(embeds, path)));
    }
  }
  return files;
}

function sealFixture() {
  const inputs: Record<string, string> = {};
  const manifest = Array.from({ length: 20 }, (_, index) => {
    const id = String(index + 1).padStart(2, "0");
    const file = id + ".txt";
    const sha256 = save("frozen/" + file, "Source " + id);
    inputs["frozen/" + file] = sha256;
    for (const [path, hash] of Object.entries(bundle("originals/" + id, id))) {
      inputs["originals/" + id + "/" + path] = hash;
    }
    return { file, docId: "space:codebases/project/docs/" + id + "/doc.json", title: "Embeds", sha256 };
  });
  inputs["frozen/manifest.json"] = save("frozen/manifest.json", JSON.stringify(manifest));
  inputs["rules/brief.txt"] = save("rules/brief.txt", "Brief");
  save("inputs.sha256.json", JSON.stringify(inputs));
  const pins = { inputs, sources: {}, bun: Bun.version };
  const pin = save("private/pins/pins.json", JSON.stringify(pins));
  const finals = manifest.flatMap(({ file, sha256 }) => ["astra", "neon"].map(model => {
    const id = file.slice(0, 2);
    const round = join("private/rounds", id, "0");
    const dir = join(round, "drafts", model);
    const attempt = { prompt: "private-prompt" };
    const final = {
      model, round: 0, sourceSha256: sha256, bundle: join(base, dir, "bundle"),
      readable: true, final: true, attempt, promptSha256: sha(attempt.prompt),
      attemptSha256: save(join(dir, "attempt.json"), JSON.stringify(attempt)),
      findings: [],
      lintSha256: save(join(round, "checks", model + ".json"), '{"findings":[]}'),
      bundleSha256: bundle(join(dir, "bundle"), id, model === "astra" ? "Sun" : "Moon"),
    };
    return { id, model, history: [final], final };
  }));
  const seal = { pin, ...pins, finals: finals.reverse() };
  const sha256 = save(sealPath, JSON.stringify(seal));
  save("sealed-counts.json", JSON.stringify({ sha256 }));
  return seal;
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "arena-corpus-"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

test("loads all 60 pages with no private identities and keeps embedded visuals connected", () => {
  sealFixture();
  const corpus = loadCorpus(base);
  expect(corpus.manifestHash).toBe(sha(readFileSync(join(base, sealPath))));
  expect(corpus.sources).toHaveLength(20);
  const ids = new Set<string>();
  for (const source of corpus.sources) {
    expect(source.project).toBe("project");
    for (const writer of ["original", "astra", "neon"] as const) {
      const page = corpus.page(source.id, writer);
      const { doc, assets } = page;
      expect(validateDocDocument(doc).ok).toBe(true);
      ids.add(doc.id);
      expect(JSON.stringify(page)).not.toMatch(/private-|login-flow|interaction-surfaces|two-renders|40-embeds|b-lead|astra|neon/);
      if (source.id !== "01") {
        const first = doc.blocks[doc.blocks[doc.root].children[0]];
        expect(first.text?.[0].insert).toBe({ original: "Source", astra: "Sun", neon: "Moon" }[writer]);
        continue;
      }
      const [lead, sequence, canvas, image, table, html, chart] = doc.blocks[doc.root].children.map(id => doc.blocks[id]);
      expect(chart.props.data).toEqual({ categories: ["Monday"], series: [{ name: "Count", values: [2] }] });
      expect(doc.blocks[doc.root].props).toEqual({});
      expect(lead.text).toEqual([
        { insert: "Read", attributes: { bold: true, link: "#" } },
        { insert: "this", attributes: { reference: { kind: "doc", path: "#", label: "Guide" } } },
      ]);
      expect(table.props.rows).toEqual([[[{ insert: "Cell", attributes: { link: "#" } }]]]);
      const markup = String(html.props.html);
      const marker = /<marker id="([^"]+)"/.exec(markup)?.[1];
      expect(marker).toBeTruthy();
      expect(markup).toContain("url(#" + marker + ")");
      expect(markup).toContain("#" + marker + "{fill:red}");
      expect(markup).toContain("Text");
      expect(Object.keys(assets)).toHaveLength(3);
      expect(validateSequenceDocument(assets[String(sequence.props.src)]).ok).toBe(true);
      const board = validateInteractiveCanvasDocument(assets[String(canvas.props.src)]);
      expect(board.ok && board.document.objects.some(node => node.id === canvas.props.view)).toBe(true);
      expect(assets[String(image.props.src)]).toMatch(/^data:image\/svg\+xml;base64,/);
    }
  }
  expect(ids.size).toBe(60);
  expect(() => corpus.page("not-a-source", "original")).toThrow();
});

test("serves only the verified snapshot and blocks changed files on the next load", () => {
  sealFixture();
  const corpus = loadCorpus(base);
  const snapshot = corpus.page("01", "astra");
  const copy = corpus.page("01", "astra");
  copy.doc.title = "edited";
  copy.assets.extra = "edited";
  for (const path of [
    sealPath, "private/pins/pins.json", "inputs.sha256.json", "rules/brief.txt", "frozen/01.txt",
    "originals/01/doc.json", "originals/01/" + diagram, draft + "/attempt.json", "private/rounds/01/0/checks/astra.json",
    draft + "/bundle/doc.json", draft + "/bundle/" + diagram,
  ]) {
    const bytes = readFileSync(join(base, path));
    // The separate input index is compared by content. All sealed files
    // must also reject a byte-only change, including harmless whitespace.
    save(path, path === "inputs.sha256.json" ? "{}" : Buffer.concat([bytes, Buffer.from(" ")]));
    expect(corpus.page("01", "astra")).toEqual(snapshot);
    expect(() => loadCorpus(base)).toThrow();
    save(path, bytes);
  }
});

test("rejects extra files, missing assets and matching bytes behind symlinks", () => {
  sealFixture();
  const extra = draft + "/bundle/extra";
  save(extra, "added");
  expect(() => loadCorpus(base)).toThrow(/Unexpected corpus file/);
  rmSync(join(base, extra));
  const path = join(base, draft, "bundle", diagram);
  rmSync(path);
  expect(() => loadCorpus(base)).toThrow(/Missing corpus file/);
  symlinkSync(join(base, "originals/01", diagram), path);
  expect(() => loadCorpus(base)).toThrow(/regular corpus file/);
});

test("a seal with duplicate writers cannot substitute a different page", () => {
  const seal = sealFixture();
  seal.finals[1] = seal.finals[0];
  const sha256 = save(sealPath, JSON.stringify(seal));
  save("sealed-counts.json", JSON.stringify({ sha256 }));
  expect(() => loadCorpus(base)).toThrow(/Invalid corpus final/);
});
