import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";
import { readFields } from "../shared/field";
import type { Field } from "../shared/field";
import { validateExampleObjectAgainstFields } from "../state-shape/lint";
import { readInteractionSurfaceOperations } from "./state";

/** TypeScript words that make a lowercase run inside a type, such as `keyof typeof x` or `value is string`. */
const TYPE_KEYWORDS = /\b(?:keyof|typeof|readonly|unique|infer|extends|is|asserts|new|in|as|const)\b/g;

/** The text of a type outside quoted strings and (), [], {}, <> groups, where a sentence cannot hide. */
function topLevelText(type: string): string {
  let depth = 0;
  let quote: string | null = null;
  let out = "";
  for (const char of type) {
    if (quote) { if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'" || char === "`") { quote = char; continue; }
    if ("([{<".includes(char)) { depth += 1; continue; }
    if (")]}>".includes(char)) { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0) out += char;
  }
  return out;
}

/**
 * True when a returns string holds prose, not only a type: outside its brackets and strings it has
 * a sentence break (". " or a final period) or three lowercase words in a row. `{ ok, doc } for a doc
 * patch.` is prose. `OpsResponse`, `string | null`, `Promise<void>` and `text/event-stream of
 * DocsChangeEvent JSON` are not.
 */
function returnsHoldsProse(returns: string): boolean {
  const text = topLevelText(returns).replace(TYPE_KEYWORDS, " ");
  return /[.;](?:\s|$)/.test(text.trimEnd()) || /\b[a-z]+\s+[a-z]+\s+[a-z]+\b/.test(text);
}

/**
 * An operation's returns renders as the monospace type after its signature and heads its Returns card,
 * so a condition written there reads as type text. Round 8 brief 3 wrote "{ ok: true, doc, hash } for a
 * doc patch. A canvas, sequence, or compound patch returns its own fields." as the returns of POST
 * /api/undo, and every judge sample flagged it.
 */
export const interactionSurfaceReturnsProseRule: LintRule = {
  id: "interaction-surface.returns-prose",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/20-interaction-surface",
  severity: "warning",
  enforcement: [],
  applicability: "The returns string of each operation in an Interaction Surface block.",
  exclusions: ["Words inside a bracketed type or a quoted literal, such as { status: \"not found\" }"],
  suggestion: "Keep returns to the return type, such as OpsResponse or { ok, doc }. Move the condition or the other cases into the operation's description, or list the returned fields in returnShape.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "interaction-surface" || !Array.isArray(block.props.operations)) return [];
      return block.props.operations.flatMap((operation: unknown, index: number) => {
        if (!operation || typeof operation !== "object") return [];
        const { name, returns } = operation as { name?: unknown; returns?: unknown };
        if (typeof returns !== "string" || !returnsHoldsProse(returns)) return [];
        const label = typeof name === "string" && name ? name : `operation ${index + 1}`;
        return [{
          blockId: block.id,
          field: `props.operations[${index}].returns`,
          evidence: returns,
          message: `The returns of ${label} holds prose, and the page renders it as type text. Keep returns to the type, and move the rest into the operation's description.`,
        }];
      });
    });
  },
};

/**
 * Every operation needs an exampleCall, and a returnShape with fields needs its example. In rounds 0 to 4 of the
 * interaction-surface quality climb, every judge flagged operations with no example call or no return example
 * (brief 199 had none on any operation), although the guidance asked for both.
 */
export const interactionSurfaceExampleMissingRule: LintRule = {
  id: "interaction-surface.example-missing",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/20-interaction-surface",
  severity: "warning",
  enforcement: [],
  applicability: "Each operation of an Interaction Surface block, and each returnShape that lists fields.",
  exclusions: ["A returnShape with no fields, such as the result of a void call"],
  suggestion: "Add an exampleCall: real code that calls the operation with literal values. For a returnShape with fields, add an example that is the exact result of that call.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "interaction-surface" || !Array.isArray(block.props.operations)) return [];
      return block.props.operations.flatMap((operation: unknown, index: number) => {
        if (!operation || typeof operation !== "object") return [];
        const { name, exampleCall, returnShape } = operation as { name?: unknown; exampleCall?: unknown; returnShape?: { fields?: unknown; example?: unknown } };
        const label = typeof name === "string" && name ? name : `operation ${index + 1}`;
        const findings = [];
        if (typeof exampleCall !== "string" || !exampleCall.trim()) {
          findings.push({ blockId: block.id, field: `props.operations[${index}].exampleCall`, evidence: label, message: `${label} has no exampleCall. Give it one real call with literal values.` });
        }
        const fields = returnShape && typeof returnShape === "object" && Array.isArray(returnShape.fields) ? returnShape.fields : [];
        if (fields.length > 0 && (typeof returnShape!.example !== "string" || !returnShape!.example.trim())) {
          findings.push({ blockId: block.id, field: `props.operations[${index}].returnShape.example`, evidence: label, message: `${label} lists returned fields but no return example. Give the exact result of its exampleCall.` });
        }
        return findings;
      });
    });
  },
};

const PRIMITIVE_TYPE = /^(?:string|number|boolean|bigint|true|false|null|undefined|void|-?\d+(?:\.\d+)?|"[^"]*"|'[^']*')(?:\s*\|\s*(?:string|number|boolean|bigint|true|false|null|undefined|-?\d+(?:\.\d+)?|"[^"]*"|'[^']*'))*$/;

/**
 * A param or returned field is one key of the object a caller passes or gets back. Rounds 4 and 5 of the
 * interaction-surface quality climb wrote union branches as made-up fields, such as `open: true` with the
 * branch's fields nested under it and `unchanged state: DocPeekState`, and every judge read them as wrong shapes.
 * The rule flags a field name with a space or a colon outside quotes, and nested fields under a primitive or
 * literal type, which has no fields.
 */
export const interactionSurfaceFieldShapeRule: LintRule = {
  id: "interaction-surface.field-shape",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/20-interaction-surface",
  severity: "warning",
  enforcement: [],
  applicability: "Each param and returned field of an Interaction Surface operation, at every depth.",
  exclusions: ["A quoted key, such as \"content-type\""],
  suggestion: "Name each field by its real key and nest fields only under an object type. For a result with more than one shape, keep its fields flat, type the key field with its literal values, mark variant-only fields required: false, and start each branch-only field description with its branch, such as Only when ok is true.",
  check({ blocks }) {
    type RawField = { name?: unknown; type?: unknown; fields?: unknown };
    const walk = (fields: unknown, path: string): { field: string; evidence: string; message: string }[] => {
      if (!Array.isArray(fields)) return [];
      return fields.flatMap((raw: unknown, index: number) => {
        if (!raw || typeof raw !== "object") return [];
        const { name, type, fields: nested } = raw as RawField;
        const at = `${path}[${index}]`;
        const out: { field: string; evidence: string; message: string }[] = [];
        if (typeof name === "string" && /[\s:]/.test(name.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ""))) {
          out.push({ field: `${at}.name`, evidence: name, message: `The field name "${name}" is not a key. Name the field by its real key.` });
        }
        if (Array.isArray(nested) && nested.length > 0 && typeof type === "string" && PRIMITIVE_TYPE.test(type.trim())) {
          out.push({ field: `${at}.fields`, evidence: `${String(name)}: ${type}`, message: `${String(name)} has type ${type}, which has no fields, but lists nested fields.` });
        }
        return [...out, ...walk(nested, `${at}.fields`)];
      });
    };
    return blocks.flatMap((block) => {
      if (block.type !== "interaction-surface" || !Array.isArray(block.props.operations)) return [];
      return block.props.operations.flatMap((operation: unknown, index: number) => {
        if (!operation || typeof operation !== "object") return [];
        const { params, returnShape } = operation as { params?: unknown; returnShape?: { fields?: unknown } };
        const base = `props.operations[${index}]`;
        return [...walk(params, `${base}.params`), ...walk(returnShape && typeof returnShape === "object" ? returnShape.fields : undefined, `${base}.returnShape.fields`)]
          .map((finding) => ({ blockId: block.id, ...finding }));
      });
    });
  },
};

const IS_DOCS_PATH = "10-system-design/40-block-vocabulary/40-structured-reference/20-interaction-surface";

type IndexedRawOperation = {
  index: number;
  name: string;
  description: string;
  params: Field[];
  returnShape?: { fields: Field[]; example?: string };
};

/**
 * Iterates raw `props.operations` while preserving original array indices so issue paths
 * (`props.operations[i]`) match the stored array even if an earlier entry has an empty name.
 */
function iterRawOperations(block: DocBlock): IndexedRawOperation[] {
  const raw = block.props.operations;
  if (!Array.isArray(raw)) return [];
  const out: IndexedRawOperation[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name : "";
    const description = typeof rec.description === "string" ? rec.description : "";
    const params = Array.isArray(rec.params) ? readFields(rec.params) : [];
    let returnShape: { fields: Field[]; example?: string } | undefined;
    if (rec.returnShape && typeof rec.returnShape === "object" && !Array.isArray(rec.returnShape)) {
      const rs = rec.returnShape as Record<string, unknown>;
      if (Array.isArray(rs.fields)) {
        returnShape = {
          fields: readFields(rs.fields),
          example: typeof rs.example === "string" ? rs.example : undefined,
        };
      }
    }
    out.push({ index, name, description, params, returnShape });
  });
  return out;
}

/** Position-independent evidence label for an operation (safe across array reorders). */
function operationEvidenceLabel(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed : "(unnamed operation)";
}

export const interactionSurfaceEmptyOperationsRule: LintRule = {
  id: "interaction-surface.empty-operations",
  docsPath: IS_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Interaction Surface blocks with zero operations.",
  exclusions: [],
  suggestion: "Add at least one operation or remove the empty Interaction Surface block.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "interaction-surface") continue;
      if (readInteractionSurfaceOperations(block).length === 0) {
        matches.push({
          blockId: block.id,
          field: "props.operations",
          evidence: "empty",
          message: "Interaction Surface lists no operations. Add at least one operation or remove the block.",
        });
      }
    }
    return matches;
  },
};

export const interactionSurfaceDuplicateOperationRule: LintRule = {
  id: "interaction-surface.duplicate-operation",
  docsPath: IS_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Duplicate operation names within one Interaction Surface block.",
  exclusions: [],
  suggestion: "Give every operation in an Interaction Surface a unique name.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "interaction-surface") continue;
      const seen = new Set<string>();
      for (const op of iterRawOperations(block)) {
        const key = op.name.trim();
        if (!key) continue;
        if (seen.has(key)) {
          matches.push({
            blockId: block.id,
            field: `props.operations[${op.index}].name`,
            evidence: key,
            message: `Operation "${key}" appears more than once in this Interaction Surface. Make each operation name unique.`,
          });
          continue;
        }
        seen.add(key);
      }
    }
    return matches;
  },
};

export const interactionSurfaceOperationDescriptionRule: LintRule = {
  id: "interaction-surface.operation-description",
  docsPath: IS_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every operation in an Interaction Surface block.",
  exclusions: [],
  suggestion: "State what the operation does, its limits, refusals, and side effects in description.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "interaction-surface") continue;
      for (const op of iterRawOperations(block)) {
        if (op.description.trim().length > 0) continue;
        const label = operationEvidenceLabel(op.name);
        matches.push({
          blockId: block.id,
          field: `props.operations[${op.index}].description`,
          evidence: label,
          message: `Operation "${label}" has no description. State what it does, its refusal conditions, and side effects.`,
        });
      }
    }
    return matches;
  },
};

export const interactionSurfaceReturnExampleJsonRule: LintRule = {
  id: "interaction-surface.return-example-json",
  docsPath: IS_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Interaction Surface returnShape.example against declared returnShape.fields.",
  exclusions: ["Operations with no returnShape fields or no returnShape.example (covered by example-missing)", "Null return examples for nullable return shapes"],
  suggestion: "Make returnShape.example valid JSON matching the declared returnShape.fields (an object or array of objects containing every required field and no undeclared keys).",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "interaction-surface") continue;
      for (const op of iterRawOperations(block)) {
        const shape = op.returnShape;
        if (!shape || shape.fields.length === 0 || !shape.example || !shape.example.trim()) continue;
        const opName = operationEvidenceLabel(op.name);
        let parsed: unknown;
        try {
          parsed = JSON.parse(shape.example);
        } catch {
          matches.push({
            blockId: block.id,
            field: `props.operations[${op.index}].returnShape.example`,
            evidence: `${opName}:invalid-json`,
            message: `Return example for "${opName}" does not parse as valid JSON.`,
          });
          continue;
        }
        if (parsed === null) continue;
        if (Array.isArray(parsed)) {
          const seenEvidence = new Set<string>();
          for (const item of parsed) {
            if (item === null) continue;
            if (typeof item !== "object" || Array.isArray(item)) {
              const ev = `${opName}:type-mismatch:[]`;
              if (!seenEvidence.has(ev)) {
                seenEvidence.add(ev);
                matches.push({
                  blockId: block.id,
                  field: `props.operations[${op.index}].returnShape.example`,
                  evidence: ev,
                  message: `${opName}: return example array contains a non-object item, but returnShape declares object fields.`,
                });
              }
              continue;
            }
            for (const mismatch of validateExampleObjectAgainstFields(item as Record<string, unknown>, shape.fields)) {
              const ev = `${opName}:${mismatch.evidence}`;
              if (seenEvidence.has(ev)) continue;
              seenEvidence.add(ev);
              matches.push({
                blockId: block.id,
                field: `props.operations[${op.index}].returnShape.example`,
                evidence: ev,
                message: `${opName}: ${mismatch.message}`,
              });
            }
          }
          continue;
        }
        if (typeof parsed !== "object") {
          matches.push({
            blockId: block.id,
            field: `props.operations[${op.index}].returnShape.example`,
            evidence: `${opName}:type-mismatch`,
            message: `${opName}: return example is a scalar (${typeof parsed}), but returnShape declares object fields.`,
          });
          continue;
        }
        for (const mismatch of validateExampleObjectAgainstFields(parsed as Record<string, unknown>, shape.fields)) {
          matches.push({
            blockId: block.id,
            field: `props.operations[${op.index}].returnShape.example`,
            evidence: `${opName}:${mismatch.evidence}`,
            message: `${opName}: ${mismatch.message}`,
          });
        }
      }
    }
    return matches;
  },
};

export const interactionSurfaceParamDescriptionRule: LintRule = {
  id: "interaction-surface.param-description",
  docsPath: IS_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for undescribed parameter or returnShape fields in Interaction Surface operations.",
  exclusions: [],
  suggestion: "Add a short factual description to non-obvious parameters and returned fields.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    function visit(
      blockId: string,
      opName: string,
      fields: readonly Field[] | undefined,
      pathPrefix: string,
      dotPrefix: string,
    ): void {
      if (!fields) return;
      fields.forEach((field, index) => {
        const dotPath = dotPrefix ? `${dotPrefix}.${field.name}` : field.name;
        const propPath = `${pathPrefix}[${index}]`;
        if (!field.description || !field.description.trim()) {
          matches.push({
            blockId,
            field: `${propPath}.description`,
            evidence: `${opName}:${dotPath}`,
            message: `Field "${dotPath}" on "${opName}" has no description.`,
          });
        }
        if (field.fields && field.fields.length > 0) {
          visit(blockId, opName, field.fields, `${propPath}.fields`, dotPath);
        }
      });
    }
    for (const block of blocks) {
      if (block.type !== "interaction-surface") continue;
      for (const op of iterRawOperations(block)) {
        const opName = operationEvidenceLabel(op.name);
        visit(block.id, opName, op.params, `props.operations[${op.index}].params`, "params");
        visit(block.id, opName, op.returnShape?.fields, `props.operations[${op.index}].returnShape.fields`, "return");
      }
    }
    return matches;
  },
};

/** Additional cp12 Interaction Surface rules gated or advised through docs-mcp. */
export const interactionSurfaceExtraLintRules: readonly LintRule[] = [
  interactionSurfaceEmptyOperationsRule,
  interactionSurfaceDuplicateOperationRule,
  interactionSurfaceOperationDescriptionRule,
  interactionSurfaceReturnExampleJsonRule,
  interactionSurfaceParamDescriptionRule,
];
