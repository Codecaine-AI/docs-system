import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { interactionSurfaceExtraLintRules } from "../lint";

function docWithSurface(operations: unknown[]): DocDocument {
  return {
    schemaVersion: 1,
    id: "is-doc",
    title: "Interaction Surface Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["is"] },
      is: { id: "is", type: "interaction-surface", props: { title: "Store API", operations }, children: [] },
    },
  };
}

describe("interaction-surface cp12 lint rules", () => {
  test("clean interaction surface passes with zero findings", () => {
    const doc = docWithSurface([
      {
        name: "DocsStore.save",
        kind: "action",
        description: "Validates expectedHash and writes doc.json atomically. Refuses with 409 on hash mismatch.",
        params: [{ name: "path", type: "string", description: "Bundle path relative to docs root." }],
        returns: "SaveResult",
        returnShape: {
          fields: [
            { name: "ok", type: "true | false", description: "True when the write succeeded." },
            { name: "hash", type: "string", description: "New SHA-256 content hash." },
          ],
          example: JSON.stringify({ ok: true, hash: "h_1234" }),
        },
        exampleCall: 'DocsStore.save({ path: "10-intro" })',
      },
    ]);
    expect(runLintRules(doc, { phase: "complete" }, interactionSurfaceExtraLintRules).findings).toEqual([]);
  });

  test("flags empty operations, duplicate operation names, missing op description, invalid/mismatched return JSON, and undescribed fields", () => {
    const empty = docWithSurface([]);
    expect(runLintRules(empty, { phase: "complete" }, interactionSurfaceExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "interaction-surface.empty-operations",
    ]);

    const bad = docWithSurface([
      {
        name: "Store.get",
        kind: "query",
        params: [{ name: "id", type: "string" }],
        returnShape: {
          fields: [{ name: "title", type: "string", description: "Page title." }],
          example: "{not json",
        },
        exampleCall: 'Store.get("p1")',
      },
      {
        name: "Store.get",
        kind: "query",
        description: "Reads one page by id.",
        returnShape: {
          fields: [{ name: "title", type: "string", description: "Page title." }],
          example: JSON.stringify({ wrongKey: "hi" }),
        },
        exampleCall: 'Store.get("p2")',
      },
    ]);
    const findings = runLintRules(bad, { phase: "complete" }, interactionSurfaceExtraLintRules).findings;
    expect(findings.filter((f) => f.ruleId === "interaction-surface.duplicate-operation").map((f) => f.evidence)).toEqual([
      "Store.get",
    ]);
    expect(findings.filter((f) => f.ruleId === "interaction-surface.operation-description").map((f) => f.evidence)).toEqual([
      "Store.get",
    ]);
    expect(findings.filter((f) => f.ruleId === "interaction-surface.return-example-json").map((f) => f.evidence)).toEqual([
      "Store.get:invalid-json",
      "Store.get:missing:title",
      "Store.get:unknown:wrongKey",
    ]);
    expect(findings.filter((f) => f.ruleId === "interaction-surface.param-description").map((f) => f.evidence)).toEqual([
      "Store.get:params.id",
    ]);
  });

  test("stable baseline keys keep legacy interaction-surface issues non-blocking across unrelated additions", () => {
    const baseline = docWithSurface([
      {
        name: "Legacy.op",
        kind: "query",
        exampleCall: "Legacy.op()",
      },
    ]);
    const edited = docWithSurface([
      {
        name: "Fresh.op",
        kind: "query",
        description: "Returns the live server version.",
        exampleCall: "Fresh.op()",
      },
      {
        name: "Legacy.op",
        kind: "query",
        exampleCall: "Legacy.op()",
      },
    ]);
    const findings = runLintRules(edited, { phase: "complete", baseline }, interactionSurfaceExtraLintRules).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.introduced).toBe(false);
  });

  test("validates array and scalar return examples, preserves raw array indices, and uses position-independent unnamed evidence", () => {
    const arrayAndScalar = docWithSurface([
      { name: "" },
      {
        name: "Items.list",
        kind: "query",
        description: "Lists all items.",
        returns: "Item[]",
        returnShape: {
          fields: [{ name: "id", type: "string", description: "Unique item ID." }],
          example: JSON.stringify([{ nope: 1 }, { nope: 2 }]),
        },
        exampleCall: "Items.list()",
      },
      {
        name: "Items.empty",
        kind: "query",
        description: "Lists items when none match.",
        returns: "Item[]",
        returnShape: {
          fields: [{ name: "id", type: "string", description: "Unique item ID." }],
          example: JSON.stringify([]),
        },
        exampleCall: "Items.empty()",
      },
      {
        name: "Items.scalar",
        kind: "query",
        description: "Bad scalar return example for object fields.",
        returns: "Item",
        returnShape: {
          fields: [{ name: "id", type: "string", description: "Unique item ID." }],
          example: "42",
        },
        exampleCall: "Items.scalar()",
      },
    ]);
    const findings = runLintRules(arrayAndScalar, { phase: "complete" }, interactionSurfaceExtraLintRules).findings;
    const returnFindings = findings.filter((f) => f.ruleId === "interaction-surface.return-example-json");
    expect(returnFindings.map((f) => [f.field, f.evidence])).toEqual([
      ["props.operations[1].returnShape.example", "Items.list:missing:id"],
      ["props.operations[1].returnShape.example", "Items.list:unknown:nope"],
      ["props.operations[3].returnShape.example", "Items.scalar:type-mismatch"],
    ]);

    const unnamedBaseline = docWithSurface([{ name: "   " }]);
    const unnamedMoved = docWithSurface([
      { name: "Clean.op", kind: "query", description: "Clean op.", exampleCall: "Clean.op()" },
      { name: "   " },
    ]);
    const movedFindings = runLintRules(
      unnamedMoved,
      { phase: "complete", baseline: unnamedBaseline },
      interactionSurfaceExtraLintRules,
    ).findings;
    expect(movedFindings).toHaveLength(1);
    expect(movedFindings[0]!.field).toBe("props.operations[1].description");
    expect(movedFindings[0]!.evidence).toBe("(unnamed operation)");
    expect(movedFindings[0]!.introduced).toBe(false);
  });
});
