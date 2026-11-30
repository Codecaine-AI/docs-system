import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  backlinksDbPath,
  extractCanvasRefs,
  extractDocRefs,
  openBacklinksDb,
  queryInbound,
  queryInboundToBlocks,
  queryInboundTolerant,
  removeForSource,
  rescanAll,
  upsertForSource,
  type BacklinkRef,
} from "../backlinks";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { CanvasDocumentWithLinks } from "../canvas-links";

describe("backlinks: CRUD against :memory:", () => {
  let db: Database;

  beforeEach(async () => {
    db = await openBacklinksDb(":memory:");
  });

  afterEach(() => {
    db.close();
  });

  test("upsertForSource then queryInbound finds the rows", () => {
    const refs: BacklinkRef[] = [
      { sourceBlockId: "block-1", targetKind: "doc", targetPath: "docs/foo/doc.json" },
      { sourceBlockId: "block-2", targetKind: "source", targetPath: "src/bar.ts", targetSymbol: "Bar" },
    ];
    upsertForSource(db, "docs/self/doc.json", refs);

    const inboundFoo = queryInbound(db, "docs/foo/doc.json");
    expect(inboundFoo).toHaveLength(1);
    expect(inboundFoo[0]).toMatchObject({
      sourcePath: "docs/self/doc.json",
      sourceBlockId: "block-1",
      targetKind: "doc",
      targetPath: "docs/foo/doc.json",
    });

    const inboundBar = queryInbound(db, "src/bar.ts");
    expect(inboundBar).toHaveLength(1);
    expect(inboundBar[0]).toMatchObject({
      sourceBlockId: "block-2",
      targetKind: "source",
      targetPath: "src/bar.ts",
      targetSymbol: "Bar",
    });
  });

  test("upsertForSource called again for same source replaces (not duplicates) rows", () => {
    upsertForSource(db, "docs/self/doc.json", [
      { sourceBlockId: "block-1", targetKind: "doc", targetPath: "docs/foo/doc.json" },
      { sourceBlockId: "block-2", targetKind: "doc", targetPath: "docs/baz/doc.json" },
    ]);
    upsertForSource(db, "docs/self/doc.json", [
      { sourceBlockId: "block-3", targetKind: "doc", targetPath: "docs/foo/doc.json" },
    ]);

    const inboundFoo = queryInbound(db, "docs/foo/doc.json");
    expect(inboundFoo).toHaveLength(1);
    expect(inboundFoo[0].sourceBlockId).toBe("block-3");

    const inboundBaz = queryInbound(db, "docs/baz/doc.json");
    expect(inboundBaz).toHaveLength(0);
  });

  test("removeForSource clears its rows", () => {
    upsertForSource(db, "docs/self/doc.json", [
      { sourceBlockId: "block-1", targetKind: "doc", targetPath: "docs/foo/doc.json" },
    ]);
    removeForSource(db, "docs/self/doc.json");
    expect(queryInbound(db, "docs/foo/doc.json")).toHaveLength(0);
  });

  test("queryInbound returns empty array (not throw) for target with no inbound refs", () => {
    expect(() => queryInbound(db, "docs/nowhere/doc.json")).not.toThrow();
    expect(queryInbound(db, "docs/nowhere/doc.json")).toEqual([]);
  });
});

describe("backlinks: pure extractors", () => {
  test("extractDocRefs walks blocks' text spans for reference attributes", () => {
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "doc-1",
      root: "root",
      blocks: {
        root: { id: "root", type: "page", props: {}, children: ["b1"] },
        b1: {
          id: "b1",
          type: "paragraph",
          props: {},
          children: [],
          text: [
            { insert: "See " },
            {
              insert: "other doc",
              attributes: {
                reference: { kind: "doc", path: "docs/other/doc.json", section: "intro" },
              },
            },
            { insert: " and " },
            {
              insert: "a symbol",
              attributes: {
                reference: { kind: "source", path: "src/thing.ts", symbol: "Thing", line: 42 },
              },
            },
          ],
        },
      },
    } as unknown as DocDocument;

    const refs = extractDocRefs(doc);
    expect(refs).toHaveLength(2);
    expect(refs[0]).toEqual({
      sourceBlockId: "b1",
      targetKind: "doc",
      targetPath: "docs/other/doc.json",
      targetSymbol: undefined,
      targetLine: undefined,
      targetSection: "intro",
    });
    expect(refs[1]).toEqual({
      sourceBlockId: "b1",
      targetKind: "source",
      targetPath: "src/thing.ts",
      targetSymbol: "Thing",
      targetLine: 42,
      targetSection: undefined,
    });
  });

  test("extractCanvasRefs walks canvas.links keyed by owning objectId", () => {
    const canvas: CanvasDocumentWithLinks = {
      schemaVersion: 1,
      id: "canvas-1",
      mode: "diagram",
      objects: [],
      connections: [],
      links: [
        {
          id: "link-1",
          objectId: "obj-1",
          target: { kind: "doc", path: "docs/foo/doc.json", label: "Foo" },
          status: "resolved",
        },
      ],
    };

    const refs = extractCanvasRefs(canvas);
    expect(refs).toEqual([
      {
        sourceBlockId: "obj-1",
        targetKind: "doc",
        targetPath: "docs/foo/doc.json",
        targetSymbol: undefined,
        targetLine: undefined,
        targetSection: undefined,
      },
    ]);
  });
});

describe("backlinks: rescanAll against a fixture docsRoot", () => {
  let docsRoot: string;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "spectre-backlinks-"));
  });

  afterEach(async () => {
    await rm(docsRoot, { recursive: true, force: true });
  });

  async function writeFixtures(): Promise<void> {
    // Bundle A: has a reference span pointing at bundle B.
    await mkdir(join(docsRoot, "a"), { recursive: true });
    const docA: DocDocument = {
      schemaVersion: 1,
      id: "doc-a",
      root: "root",
      blocks: {
        root: { id: "root", type: "page", props: {}, children: ["b1"] },
        b1: {
          id: "b1",
          type: "paragraph",
          props: {},
          children: [],
          text: [
            {
              insert: "link to b",
              attributes: { reference: { kind: "doc", path: "b/doc.json" } },
            },
          ],
        },
      },
    } as unknown as DocDocument;
    await writeFile(join(docsRoot, "a", "doc.json"), JSON.stringify(docA));

    // Bundle B: no outbound references.
    await mkdir(join(docsRoot, "b"), { recursive: true });
    const docB: DocDocument = {
      schemaVersion: 1,
      id: "doc-b",
      root: "root",
      blocks: {
        root: { id: "root", type: "page", props: {}, children: [] },
      },
    } as unknown as DocDocument;
    await writeFile(join(docsRoot, "b", "doc.json"), JSON.stringify(docB));

    // Bundle C with a canvas sidecar linking to bundle A.
    await mkdir(join(docsRoot, "c", "assets", "canvases"), { recursive: true });
    const docC: DocDocument = {
      schemaVersion: 1,
      id: "doc-c",
      root: "root",
      blocks: {
        root: { id: "root", type: "page", props: {}, children: [] },
      },
    } as unknown as DocDocument;
    await writeFile(join(docsRoot, "c", "doc.json"), JSON.stringify(docC));

    const canvas: CanvasDocumentWithLinks = {
      schemaVersion: 1,
      id: "canvas-c",
      mode: "diagram",
      objects: [],
      connections: [],
      links: [
        {
          id: "link-1",
          objectId: "obj-1",
          target: { kind: "doc", path: "a/doc.json" },
          status: "resolved",
        },
      ],
    };
    await writeFile(
      join(docsRoot, "c", "assets", "canvases", "diagram.canvas.json"),
      JSON.stringify(canvas),
    );

    // A dot-directory that must be skipped even if it contains json files.
    await mkdir(join(docsRoot, ".index"), { recursive: true });
    await writeFile(join(docsRoot, ".index", "doc.json"), JSON.stringify(docA));
    await mkdir(join(docsRoot, ".drafts"), { recursive: true });
    await writeFile(join(docsRoot, ".drafts", "doc.json"), JSON.stringify(docA));
  }

  test("rebuilds the table correctly and matches incremental upserts", async () => {
    await writeFixtures();

    const summary = await rescanAll(docsRoot);
    expect(summary.dbPath).toBe(backlinksDbPath(docsRoot));
    // a/doc.json, b/doc.json, c/doc.json, c/assets/canvases/diagram.canvas.json
    // (dot-directories .index/.drafts are skipped entirely).
    expect(summary.sourcesScanned).toBe(4);

    const db = new Database(summary.dbPath, { readonly: true });
    try {
      const inboundB = queryInbound(db, "b/doc.json");
      expect(inboundB).toHaveLength(1);
      expect(inboundB[0].sourcePath).toBe("a/doc.json");

      const inboundA = queryInbound(db, "a/doc.json");
      expect(inboundA).toHaveLength(1);
      expect(inboundA[0].sourcePath).toBe("c/assets/canvases/diagram.canvas.json");
      expect(inboundA[0].sourceBlockId).toBe("obj-1");

      // Parity check: build an equivalent index manually via upsertForSource
      // and confirm it produces the same total row count.
      const memDb = await openBacklinksDb(":memory:");
      upsertForSource(memDb, "a/doc.json", extractDocRefs(docAFixture()));
      upsertForSource(memDb, "c/assets/canvases/diagram.canvas.json", extractCanvasRefs(canvasFixture()));

      const rescanCount = (
        db.query("SELECT COUNT(*) as n FROM backlinks").get() as { n: number }
      ).n;
      const incrementalCount = (
        memDb.query("SELECT COUNT(*) as n FROM backlinks").get() as { n: number }
      ).n;
      expect(rescanCount).toBe(incrementalCount);
      memDb.close();
    } finally {
      db.close();
    }
  });

  test("self-heal: rescanAll works when .index/backlinks.db does not exist yet", async () => {
    await writeFixtures();
    expect(existsSync(join(docsRoot, ".index", "backlinks.db"))).toBe(false);

    const summary = await rescanAll(docsRoot);

    expect(existsSync(summary.dbPath)).toBe(true);
    expect(summary.refsIndexed).toBeGreaterThan(0);

    const db = new Database(summary.dbPath, { readonly: true });
    try {
      const rows = db.query("SELECT COUNT(*) as n FROM backlinks").get() as { n: number };
      expect(rows.n).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });
});

function docAFixture(): DocDocument {
  return {
    schemaVersion: 1,
    id: "doc-a",
    root: "root",
    blocks: {
      root: { id: "root", type: "page", props: {}, children: ["b1"] },
      b1: {
        id: "b1",
        type: "paragraph",
        props: {},
        children: [],
        text: [
          {
            insert: "link to b",
            attributes: { reference: { kind: "doc", path: "b/doc.json" } },
          },
        ],
      },
    },
  } as unknown as DocDocument;
}

function canvasFixture(): CanvasDocumentWithLinks {
  return {
    schemaVersion: 1,
    id: "canvas-c",
    mode: "diagram",
    objects: [],
    connections: [],
    links: [
      {
        id: "link-1",
        objectId: "obj-1",
        target: { kind: "doc", path: "a/doc.json" },
        status: "resolved",
      },
    ],
  };
}

describe("backlinks: queryInboundTolerant (heterogeneous stored forms)", () => {
  let db: Database;

  beforeEach(async () => {
    db = await openBacklinksDb(":memory:");
  });

  afterEach(() => {
    db.close();
  });

  test.each([
    ["finds rows stored under a pre-migration docs/-prefixed .md form when queried by canonical bundle path", () => {
      upsertForSource(db, "10-system-design/00-overview/doc.json", [
        { sourceBlockId: "p1", targetKind: "doc", targetPath: "docs/foo/bar.md" },
      ]);

      expect(queryInbound(db, "foo/bar")).toEqual([]);

      const rows = queryInboundTolerant(db, "foo/bar");
      expect(rows).toHaveLength(1);
      expect(rows[0].sourcePath).toBe("10-system-design/00-overview/doc.json");
      expect(rows[0].targetPath).toBe("docs/foo/bar.md");
    }],
    ["matches canonical document spellings and the historical file aliases", () => {
      const legacyDoc = { sourceBlockId: "p4", targetKind: "doc", targetPath: "Docs\\foo/bar.MDX//" } satisfies BacklinkRef;
      upsertForSource(db, "a/doc.json", [
        { sourceBlockId: "p1", targetKind: "doc", targetPath: "docs/foo/bar.md" },
        { sourceBlockId: "p2", targetKind: "doc", targetPath: "foo/bar" },
        { sourceBlockId: "p3", targetKind: "doc", targetPath: "docs/foo/bar/doc.json" },
        legacyDoc,
        legacyDoc,
        { sourceBlockId: "p5", targetKind: "doc", targetPath: "foo/bar/00-overview/00-overview/" },
        { sourceBlockId: "p6", targetKind: "source", targetPath: "docs/foo/bar.md" },
        { sourceBlockId: "p7", targetKind: "doc", targetPath: "./foo/bar" },
      ]);

      expect(queryInbound(db, legacyDoc.targetPath).map((row) => row.sourceBlockId)).toEqual(["p4", "p4"]);
      expect(queryInboundTolerant(db, "docs/foo/bar.md").map((row) => row.sourceBlockId).sort()).toEqual([
        "p1", "p2", "p3", "p4", "p5", "p6",
      ]);
      expect(queryInboundTolerant(db, "foo/bar").map((row) => row.sourceBlockId).sort()).toEqual([
        "p1", "p2", "p3", "p4", "p5", "p6",
      ]);
      expect(queryInboundTolerant(db, "./foo/bar").map((row) => row.sourceBlockId)).toEqual(["p7"]);
    }],
    ["finds a legacy 00-overview target when queried by the new section path", () => {
      upsertForSource(db, "source-a/doc.json", [
        {
          sourceBlockId: "p1",
          targetKind: "doc",
          targetPath: "docs/10-system-design/00-overview.md",
        },
      ]);

      const rows = queryInboundTolerant(db, "10-system-design");
      expect(rows).toHaveLength(1);
      expect(rows[0].targetPath).toBe("docs/10-system-design/00-overview.md");
    }],
    ["still matches exact source-kind targets verbatim", () => {
      upsertForSource(db, "a/doc.json", [
        { sourceBlockId: "p1", targetKind: "source", targetPath: "apps/frontend/src/lib/types.ts" },
      ]);

      const rows = queryInboundTolerant(db, "apps/frontend/src/lib/types.ts");
      expect(rows).toHaveLength(1);
    }],
    ["finds a new canonical target when queried by its legacy 00-overview path", () => {
      upsertForSource(db, "source-b/doc.json", [
        {
          sourceBlockId: "p1",
          targetKind: "doc",
          targetPath: "10-system-design",
        },
      ]);

      const rows = queryInboundTolerant(db, "10-system-design/00-overview");
      expect(rows).toHaveLength(1);
      expect(rows[0].targetPath).toBe("10-system-design");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

test("keeps legacy alias order and finds document rows from an older writer", async () => {
  const docsRoot = await mkdtemp(join(tmpdir(), "spectre-backlinks-mixed-"));
  try {
    using reader = await openBacklinksDb(docsRoot);
    using writer = new Database(backlinksDbPath(docsRoot));
    upsertForSource(reader, "modern/doc.json", [
      { sourceBlockId: "markdown", targetKind: "doc", targetPath: "docs/target.md" },
      { sourceBlockId: "bundle", targetKind: "doc", targetPath: "docs/target" },
      { sourceBlockId: "exact", targetKind: "doc", targetPath: "target" },
    ]);

    // Older processes name only the original columns when they replace a source's rows.
    writer.run(
      `INSERT INTO backlinks (source_path, source_block_id, target_kind, target_path, updated_at)
       VALUES ('old/doc.json', 'file', 'source', 'docs/target.md', '2026-01-01T00:00:00.000Z'),
              ('old/doc.json', 'old bundle', 'doc', 'target/00-overview', '2026-01-01T00:00:00.000Z'),
              ('old/doc.json', 'backslash', 'doc', ?, '2026-01-01T00:00:00.000Z'),
              ('old/doc.json', 'unrelated', 'doc', 'other/', '2026-01-01T00:00:00.000Z')`,
      ["Docs\\target.MDX//"],
    );

    expect(queryInboundTolerant(reader, "target").map((row) => row.sourceBlockId)).toEqual([
      "exact", "bundle", "markdown", "file", "old bundle", "backslash",
    ]);
  } finally {
    await rm(docsRoot, { recursive: true, force: true });
  }
});

describe("backlinks: queryInboundToBlocks", () => {
  let db: Database;

  beforeEach(async () => {
    db = await openBacklinksDb(":memory:");
  });

  afterEach(() => {
    db.close();
  });

  test.each([
    ["matches selected block anchors in target_section or target_symbol only", () => {
      upsertForSource(db, "source/doc.json", [
        {
          sourceBlockId: "source-block",
          targetKind: "doc",
          targetPath: "docs/target/doc.json",
          targetSection: "moved-section",
        },
        {
          sourceBlockId: "source-block",
          targetKind: "doc",
          targetPath: "docs/target/doc.json",
          targetSymbol: "moved-symbol",
        },
        {
          sourceBlockId: "source-block",
          targetKind: "doc",
          targetPath: "docs/target/doc.json",
          targetSection: "stays-put",
        },
        {
          sourceBlockId: "source-block",
          targetKind: "doc",
          targetPath: "docs/target/doc.json",
        },
        {
          sourceBlockId: "source-block",
          targetKind: "source",
          targetPath: "docs/target/doc.json",
          targetSymbol: "moved-symbol",
        },
      ]);

      const rows = queryInboundToBlocks(db, "target", ["moved-section", "moved-symbol"]);

      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.targetSection ?? row.targetSymbol).sort()).toEqual([
        "moved-section",
        "moved-symbol",
      ]);
    }],
    ["empty blockIds returns doc-level references only for merge discovery", () => {
      upsertForSource(db, "source/doc.json", [
        {
          sourceBlockId: "doc-link",
          targetKind: "doc",
          targetPath: "docs/target.md",
        },
        {
          sourceBlockId: "block-link",
          targetKind: "doc",
          targetPath: "docs/target.md",
          targetSection: "block-1",
        },
      ]);

      const rows = queryInboundToBlocks(db, "target", []);

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        sourceBlockId: "doc-link",
        targetSection: null,
        targetSymbol: null,
      });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  test("returns no doc-level rows when a block list is provided", () => {
    upsertForSource(db, "source/doc.json", [
      {
        sourceBlockId: "doc-link",
        targetKind: "doc",
        targetPath: "target",
      },
    ]);

    expect(queryInboundToBlocks(db, "target", ["block-1"])).toEqual([]);
  });
});
