import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { stateShapeLintRules } from "../lint";

function docWithShape(props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: "ss-doc",
    title: "State Shape Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["ss"] },
      ss: { id: "ss", type: "state-shape", props, children: [] },
    },
  };
}

describe("state-shape lint rules (cp8)", () => {
  test("clean state-shape with nested fields and map placeholder passes with zero findings", () => {
    const doc = docWithShape({
      name: "TaskState",
      source: { path: "packages/docs-mcp/src/tasks.ts", symbol: "TaskState" },
      fields: [
        { name: "id", type: "string", description: "UUID assigned by docs_begin." },
        {
          name: "blocks",
          type: "Record<string, BlockMeta>",
          description: "Per-block tracking keyed by stable blockId.",
          fields: [
            {
              name: "<blockId>",
              type: "BlockMeta",
              description: "Entry for one tracked block.",
              fields: [
                { name: "tries", type: "number", description: "Consecutive writes leaving an issue open, capped at 3." },
                { name: "muted", type: "boolean", required: false, description: "True once tries exceeds 3." },
              ],
            },
          ],
        },
      ],
      example: JSON.stringify({
        id: "t_9a1b",
        blocks: {
          "b-1": { tries: 1 },
        },
      }),
    });
    expect(runLintRules(doc, { phase: "complete" }, stateShapeLintRules).findings).toEqual([]);
  });

  test("empty-fields shape (zero props) does not require an example", () => {
    const doc = docWithShape({
      name: "DividerState",
      source: { path: "packages/docs-model/src/components/divider/state.ts", symbol: "DividerState" },
      fields: [],
    });
    expect(runLintRules(doc, { phase: "complete" }, stateShapeLintRules).findings).toEqual([]);
  });

  test("flags missing name, missing nested descriptions, missing example, example mismatches, and missing source", () => {
    const incomplete = docWithShape({
      fields: [
        {
          name: "config",
          type: "object",
          description: "Runtime settings.",
          fields: [{ name: "port", type: "number" }],
        },
      ],
    });
    const incompleteIds = runLintRules(incomplete, { phase: "complete" }, stateShapeLintRules).findings.map((f) => f.ruleId);
    expect(incompleteIds).toContain("state-shape.name");
    expect(incompleteIds).toContain("state-shape.field-description");
    expect(incompleteIds).toContain("state-shape.example-missing");
    expect(incompleteIds).toContain("state-shape.source");

    const mismatched = docWithShape({
      name: "RetryPolicy",
      source: { path: "src/retry.ts", symbol: "RetryPolicy" },
      fields: [
        { name: "maxTries", type: "number", description: "Upper bound on attempts, default 3." },
        {
          name: "backoff",
          type: "object",
          description: "Delay curve between attempts.",
          fields: [
            { name: "baseMs", type: "number", description: "Initial wait in milliseconds." },
          ],
        },
      ],
      example: JSON.stringify({
        backoff: { extraKey: true },
        strayRoot: "nope",
      }),
    });
    const mismatchFindings = runLintRules(mismatched, { phase: "complete" }, stateShapeLintRules).findings;
    expect(mismatchFindings.map((f) => [f.ruleId, f.evidence])).toEqual([
      ["state-shape.example-consistency", "missing:maxTries"],
      ["state-shape.example-consistency", "unknown:strayRoot"],
      ["state-shape.example-consistency", "missing:backoff.baseMs"],
      ["state-shape.example-consistency", "unknown:backoff.extraKey"],
    ]);
  });

  test("stable baseline keys keep pre-existing state-shape issues non-blocking across unrelated field additions", () => {
    const baseline = docWithShape({
      name: "LegacyShape",
      fields: [
        { name: "oldField", type: "string" },
      ],
    });
    const edited = docWithShape({
      name: "LegacyShape",
      fields: [
        { name: "insertedFirst", type: "number", description: "Freshly added field with description." },
        { name: "oldField", type: "string" },
      ],
    });
    const findings = runLintRules(edited, { phase: "complete", baseline }, stateShapeLintRules).findings;
    expect(findings.length).toBe(3); // oldField desc, missing example, missing source
    expect(findings.every((f) => f.introduced === false)).toBe(true);

    // Adding an undescribed new field marks only that new field as introduced: true.
    const withNewUndescribed = docWithShape({
      name: "LegacyShape",
      fields: [
        { name: "newUndescribed", type: "boolean" },
        { name: "oldField", type: "string" },
      ],
    });
    const introduced = runLintRules(withNewUndescribed, { phase: "complete", baseline }, stateShapeLintRules)
      .findings.filter((f) => f.introduced);
    expect(introduced.map((f) => [f.ruleId, f.evidence])).toEqual([
      ["state-shape.field-description", "newUndescribed"],
    ]);
  });

  test("handles Record<K, V> with direct child fields, discriminated unions, and deduplicated array-item findings", () => {
    // 1. Record<string, Meta> with direct child fields (no <key> wrapper) passes cleanly.
    const recordDirect = docWithShape({
      name: "BlockMap",
      source: { path: "src/map.ts", symbol: "BlockMap" },
      fields: [
        {
          name: "blocks",
          type: "Record<string, Meta>",
          description: "Keyed by stable block ID.",
          fields: [
            { name: "tries", type: "number", description: "Consecutive write count, max 3." },
          ],
        },
      ],
      example: JSON.stringify({ blocks: { b1: { tries: 1 }, b2: { tries: 2 } } }),
    });
    expect(runLintRules(recordDirect, { phase: "complete" }, stateShapeLintRules).findings).toEqual([]);

    // Missing required child inside a Record value still flags once.
    const recordMissing = docWithShape({
      name: "BlockMap",
      source: { path: "src/map.ts", symbol: "BlockMap" },
      fields: [
        {
          name: "blocks",
          type: "Record<string, Meta>",
          description: "Keyed by stable block ID.",
          fields: [
            { name: "tries", type: "number", description: "Consecutive write count, max 3." },
          ],
        },
      ],
      example: JSON.stringify({ blocks: { b1: {}, b2: {} } }),
    });
    expect(
      runLintRules(recordMissing, { phase: "complete" }, stateShapeLintRules).findings.map((f) => f.evidence),
    ).toEqual(["missing:blocks.*.tries"]);

    // 2. Discriminated union with variant-only fields marked required: false passes cleanly.
    const unionDoc = docWithShape({
      name: "WriteResult",
      source: { path: "src/result.ts", symbol: "WriteResult" },
      fields: [
        { name: "ok", type: "true | false", description: "True when the write passed every gate." },
        { name: "hash", type: "string", required: false, description: "Only when ok is true. SHA-256 of saved bytes." },
        { name: "error", type: "string", required: false, description: "Only when ok is false. Refusal reason." },
      ],
      example: JSON.stringify({ ok: true, hash: "h_1234" }),
    });
    expect(runLintRules(unionDoc, { phase: "complete" }, stateShapeLintRules).findings).toEqual([]);

    // 3. Multiple array items missing the same required field produce ONE deduplicated finding.
    const dupArray = docWithShape({
      name: "Batch",
      source: { path: "src/batch.ts", symbol: "Batch" },
      fields: [
        {
          name: "items",
          type: "Item[]",
          description: "Queued operations in execution order.",
          fields: [{ name: "id", type: "string", description: "Unique operation ID." }],
        },
      ],
      example: JSON.stringify({ items: [{}, {}, {}] }),
    });
    expect(
      runLintRules(dupArray, { phase: "complete" }, stateShapeLintRules).findings.map((f) => f.evidence),
    ).toEqual(["missing:items[].id"]);
  });
});
