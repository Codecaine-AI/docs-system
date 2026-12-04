import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import type { SequenceDocument } from "@codecaine-ai/sequence/schema";
import * as sequencePackage from "@codecaine-ai/sequence";
import { CANVAS_DIAGRAM_FAMILIES, validateInteractiveCanvasDocument, type InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import { ALL_BLOCK_CHOICE_ENTRIES } from "@codecaine-ai/docs-model/block-choice";
import { blockingFindings, canvasFindings, renderSequencePng, renderSequenceSvgFile, SEQUENCE_IMAGE_MAX_BYTES, SEQUENCE_IMAGE_MAX_EDGE, sequenceLintFindings, sequenceLinter, sequenceStructuralFindings } from "../component-lints";
import { renderCanvasBlockPng, RENDER_IMAGE_MAX_BYTES, RENDER_IMAGE_MAX_EDGE } from "../render-registry";

const participants = [{ id: "client", name: "client", kind: "actor" }, { id: "service", name: "service", kind: "participant" }];
const message = (n: number) => ({ kind: "message", id: `m${n}`, from: "client", to: "service", line: "sync", text: `request ${n}` });
const flow = (items: number) => ({ version: 1, id: "flow", title: "Flow", style: {}, participants, items: Array.from({ length: items }, (_, n) => message(n)) }) as unknown as SequenceDocument;
const small = flow(1);
// About 2 MB of SVG, so a write that truncates in place leaves a window a reader can see.
const large = flow(2000);
const SIDECAR = "page/assets/sequences/flow.sequence.json";

/** Reads the file in a loop in its own process until the stop file appears, and prints every read that is not a whole SVG. */
const READER = `
const { existsSync, readFileSync } = require("node:fs");
const { SVG_PATH, STOP_PATH } = process.env;
let reads = 0; const partial = [];
while (!existsSync(STOP_PATH)) {
  const svg = readFileSync(SVG_PATH, "utf8"); reads++;
  if (!svg.startsWith("<svg") || !svg.trimEnd().endsWith("</svg>")) partial.push(svg.length);
}
console.log(JSON.stringify({ reads, partial }));
`;

describe("renderSequenceSvgFile", () => {
  test("a reader in another process never sees a partial SVG while renders of different sizes overwrite the file", async () => {
    const docsRoot = `/render-race-${crypto.randomUUID()}`;
    const scratch = await mkdtemp(join(tmpdir(), "docs-render-race-"));
    const stop = join(scratch, "stop");
    const path = await renderSequenceSvgFile(docsRoot, SIDECAR, small);
    const reader = Bun.spawn([process.execPath, "-e", READER], { env: { ...process.env, SVG_PATH: path, STOP_PATH: stop }, stdout: "pipe" });
    try {
      for (let round = 0; round < 40; round++) {
        await renderSequenceSvgFile(docsRoot, SIDECAR, round % 2 ? small : large);
        // Between writes the file is always the whole render this round wrote.
        const svg = await readFile(path, "utf8");
        expect(svg).toStartWith("<svg");
        expect(svg.trimEnd()).toEndWith("</svg>");
      }
      await writeFile(stop, "");
      const seen = JSON.parse(await new Response(reader.stdout).text()) as { reads: number; partial: number[] };
      expect(seen.reads).toBeGreaterThan(0);
      expect(seen.partial).toEqual([]);
    } finally {
      reader.kill();
      await rm(scratch, { recursive: true, force: true });
      await rm(path, { force: true });
    }
  }, 30_000);
});

describe("renderSequencePng", () => {
  test("a small and a very tall diagram both render as PNGs inside the edge and byte limits", async () => {
    for (const sequence of [small, flow(400)]) {
      const image = await renderSequencePng(sequence);
      const png = Buffer.from(image.data, "base64");
      expect(image.mimeType).toBe("image/png");
      expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([image.width, image.height]);
      expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(SEQUENCE_IMAGE_MAX_EDGE);
      expect(png.byteLength).toBeLessThanOrEqual(SEQUENCE_IMAGE_MAX_BYTES);
    }
  });
});

describe("sequenceLintFindings", () => {
  test("a sequence package without lintSequence gives no linter, and no linter gives no findings", () => {
    const { lintSequence: _, ...olderPackage } = sequencePackage as Record<string, unknown>;
    expect(sequenceLinter(olderPackage)).toBeNull();
    expect(sequenceLintFindings(small, sequenceLinter(olderPackage))).toEqual([]);
  });

  test("a sequence package with lintSequence gives a linter whose results come back as warnings", () => {
    const newerPackage = { ...sequencePackage, lintSequence: () => [{ rule: "crossed-columns", severity: "info", message: "crosses 2 other columns", target: "m0" }] };
    expect(sequenceLintFindings(small, sequenceLinter(newerPackage))).toEqual([{ rule: "crossed-columns", severity: "warning", at: ["m0"], problem: "crosses 2 other columns" }]);
  });

  test("every lint result is a warning, and a linter that throws gives no findings", () => {
    const lint = () => [{ rule: "crossed-columns", severity: "error" as const, message: "crosses 2 other columns", target: "m0" }, { rule: "other", severity: "info" as const, message: "no target" }];
    expect(sequenceLintFindings(small, lint)).toEqual([
      { rule: "crossed-columns", severity: "warning", at: ["m0"], problem: "crosses 2 other columns" },
      { rule: "other", severity: "warning", problem: "no target" },
    ]);
    expect(sequenceLintFindings(small, () => { throw new Error("lint bug"); })).toEqual([]);
  });
});

describe("sequenceStructuralFindings", () => {
  test("clean small sequence passes with zero structural findings", () => {
    expect(sequenceStructuralFindings(small)).toEqual([]);
  });

  test("participant anchored only by a note is treated as used", () => {
    const withNoteOnly: SequenceDocument = {
      version: 1,
      id: "note-anchor",
      title: "Note anchor",
      style: {},
      participants: [
        { id: "p1", name: "client", kind: "actor" },
        { id: "p2", name: "server", kind: "participant" },
        { id: "p3", name: "audit", kind: "participant" },
      ],
      items: [
        { kind: "message", id: "m1", from: "p1", to: "p2", line: "sync", text: "save" },
        { kind: "note", id: "n1", placement: "right", anchor: "p3", text: "Writes later" },
      ],
    };
    expect(sequenceStructuralFindings(withNoteOnly)).toEqual([]);
  });

  test("flags empty participants, empty items, and per-diagram style overrides as errors", () => {
    const empty: SequenceDocument = { version: 1, id: "empty", title: "Empty", style: {}, participants: [], items: [] };
    const findings = sequenceStructuralFindings(empty);
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([
      ["sequence.empty-participants", "error"],
      ["sequence.empty-items", "error"],
    ]);

    const styled: SequenceDocument = { ...small, style: { accent: "#ff0000" } };
    expect(sequenceStructuralFindings(styled).map((f) => [f.rule, f.severity])).toEqual([
      ["sequence.style-override", "error"],
    ]);
  });

  test("flags unused participants, >6 participants, and >20 messages as advisory warnings", () => {
    const participants = Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, name: `svc${i + 1}`, kind: "participant" as const }));
    const items = Array.from({ length: 21 }, (_, i) => ({
      kind: "message" as const,
      id: `m${i + 1}`,
      from: `p${(i % 5) + 1}`,
      to: `p${((i + 1) % 5) + 1}`,
      line: "sync" as const,
      text: `call${i + 1}()`,
    }));
    const doc: SequenceDocument = { version: 1, id: "big", title: "Big", style: {}, participants, items };
    const findings = sequenceStructuralFindings(doc);
    expect(findings.filter((f) => f.rule === "sequence.unused-participant").map((f) => f.at)).toEqual([["p6"], ["p7"]]);
    expect(findings.some((f) => f.rule === "sequence.participant-cap" && f.severity === "warning")).toBe(true);
    expect(findings.some((f) => f.rule === "sequence.message-cap" && f.severity === "warning")).toBe(true);
    expect(sequenceStructuralFindings(doc, { includeAdvisory: false })).toEqual([]);
  });
});

/** A board file as the docs server loads it: through the canvas validator. */
function loadBoard(file: Record<string, unknown>): InteractiveCanvasDocument {
  const validated = validateInteractiveCanvasDocument({ schemaVersion: 1, id: "board", title: "Board", mode: "diagram", ...file });
  if (!validated.ok) throw new Error(validated.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
  return validated.document;
}
const PRIMARY_KEY = { id: "id", name: "id", type: "text", key: "PK" };
const entityCard = (id: string, at: { x: number; y: number }, rows: unknown[] = [PRIMARY_KEY]) => ({ id, type: "entity", text: id, geometry: { ...at, width: 240, height: 80 }, rows });
const state = (id: string, x: number) => ({ id, type: "process", text: id, geometry: { x, y: 1400, width: 160, height: 80 } });
const LONG_LABEL = "retry with exponential backoff and jitter";

/**
 * A data-model board with one defect for each family, entity and self-loop rule:
 * 12 nodes (the budget is 9), a card with 9 rows (the budget is 8), a wire end on a row its card does not have,
 * a relation with no cardinality, and two self-loops on neighboring boxes whose labels meet.
 */
const DEFECT_BOARD = {
  family: "data-model",
  objects: [
    entityCard("runs", { x: 0, y: 0 }, [PRIMARY_KEY, { id: "parent", name: "parent_run_id", type: "text", key: "FK", optional: true }]),
    entityCard("events", { x: 400, y: 0 }, Array.from({ length: 9 }, (_, index) => ({ id: `f${index}`, name: `field_${index}`, type: "text" }))),
    ...Array.from({ length: 8 }, (_, index) => entityCard(`table_${index}`, { x: (index % 4) * 400, y: 800 + Math.floor(index / 4) * 200 })),
    state("worker", 0),
    state("poller", 180),
  ],
  connections: [
    { id: "parent", from: { objectId: "runs", rowId: "parent" }, to: { objectId: "runs", rowId: "id" }, cardinality: { from: "0..*", to: "0..1" } },
    { id: "ghost", from: { objectId: "events", rowId: "gone" }, to: { objectId: "runs", rowId: "id" }, cardinality: { from: "0..*", to: "1" } },
    { id: "bare", from: { objectId: "events", rowId: "f0" }, to: { objectId: "runs", rowId: "id" } },
    { id: "worker-retry", from: { objectId: "worker" }, to: { objectId: "worker" }, label: LONG_LABEL },
    { id: "poller-retry", from: { objectId: "poller" }, to: { objectId: "poller" }, label: LONG_LABEL },
  ],
};

describe("canvasFindings", () => {
  test("a data-model board reports each family, entity and self-loop rule at the canvas package's severity, and only the error blocks", () => {
    const findings = canvasFindings(loadBoard(DEFECT_BOARD), { finishing: true });
    expect(findings.map(({ rule, severity, at }) => ({ rule, severity, at }))).toEqual([
      { rule: "dangling-row", severity: "error", at: ["ghost", "events"] },
      {
        rule: "family-limit",
        severity: "warning",
        at: [
          "runs",
          "events",
          "table_0",
          "table_1",
          "table_2",
          "table_3",
          "table_4",
          "table_5",
          "table_6",
          "table_7",
          "worker",
          "poller",
        ],
      },
      { rule: "entity-row-budget", severity: "warning", at: ["events"] },
      { rule: "self-loop-clearance", severity: "warning", at: ["worker-retry", "poller-retry"] },
      { rule: "cardinality-end", severity: "warning", at: ["bare", "events", "runs"] },
    ]);
    // Each finding carries the measured fact and the fix, in the canvas package's words.
    expect(findings.find((finding) => finding.rule === "entity-row-budget")).toMatchObject({
      problem: "entity events shows 9 rows, over the budget of 8",
      fix: expect.stringContaining("events"),
    });
    expect(blockingFindings(findings).map((finding) => finding.rule)).toEqual(["dangling-row"]);
  });

  test("the same cards with valid row ends, a cardinality at each end and no family over budget report nothing", () => {
    const clean = loadBoard({
      family: "data-model",
      objects: [DEFECT_BOARD.objects[0], entityCard("sessions", { x: 400, y: 0 })],
      connections: [
        DEFECT_BOARD.connections[0],
        { id: "owns", from: { objectId: "runs", rowId: "id" }, to: { objectId: "sessions", rowId: "id" }, cardinality: { from: "0..*", to: "1" } },
      ],
    });
    expect(canvasFindings(clean, { finishing: true })).toEqual([]);
  });
});

describe("renderCanvasBlockPng", () => {
  test("a board of entity cards, row ends, cardinality marks and self-loops renders as a PNG inside the edge and byte limits", async () => {
    const image = await renderCanvasBlockPng(loadBoard(DEFECT_BOARD));
    const png = Buffer.from(image.data, "base64");
    expect(image.mimeType).toBe("image/png");
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([image.width, image.height]);
    expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(RENDER_IMAGE_MAX_EDGE);
    expect(png.byteLength).toBeLessThanOrEqual(RENDER_IMAGE_MAX_BYTES);
    // The board is 1,440 px wide and 1,480 px tall before padding: a render that lost the cards would be far smaller.
    expect(Math.min(image.width, image.height)).toBeGreaterThan(1000);
  });
});

describe("canvas families in the block-choice map", () => {
  test("the canvas entry lists every family the canvas package accepts, in its order", () => {
    const canvas = ALL_BLOCK_CHOICE_ENTRIES.find((entry) => entry.block === "canvas");
    expect(canvas?.subtypes?.map((subtype) => subtype.id)).toEqual([...CANVAS_DIAGRAM_FAMILIES]);
  });
});
