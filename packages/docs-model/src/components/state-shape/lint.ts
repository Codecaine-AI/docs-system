import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";
import type { Field } from "../shared/field";
import { readStateShapeExample, readStateShapeFields, readStateShapeSource } from "./state";

const DOCS_PATH = "10-system-design/40-block-vocabulary/40-structured-reference/10-state-shape";

function stateShapeBlocks(blocks: readonly DocBlock[]): DocBlock[] {
  return blocks.filter((b) => b.type === "state-shape");
}

function isMapPlaceholder(name: string): boolean {
  const trimmed = name.trim();
  return (trimmed.startsWith("<") && trimmed.endsWith(">")) || (trimmed.startsWith("[") && trimmed.endsWith("]"));
}

function isMapType(type: string | undefined): boolean {
  if (!type) return false;
  const trimmed = type.trim();
  return /^(?:readonly\s+)?(?:Record|Map)\s*</i.test(trimmed) || /\{\s*\[[^\]]+\]\s*:/.test(trimmed);
}

export const stateShapeNameRule: LintRule = {
  id: "state-shape.name",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Each State Shape block's props.name.",
  exclusions: [],
  suggestion: "Set props.name to the type or record name shown in the header.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of stateShapeBlocks(blocks)) {
      const name = typeof block.props.name === "string" ? block.props.name.trim() : "";
      if (!name) {
        matches.push({
          blockId: block.id,
          field: "props.name",
          evidence: "missing name",
          message: "State Shape has no name. Set props.name to the type or record name.",
        });
      }
    }
    return matches;
  },
};

export const stateShapeFieldDescriptionRule: LintRule = {
  id: "state-shape.field-description",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every field in a State Shape block, including nested fields.",
  exclusions: [],
  suggestion: "Give every field a description that adds a fact its name and type do not say.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    function visit(blockId: string, fields: readonly Field[], pathPrefix: string, dotPrefix: string): void {
      fields.forEach((field, index) => {
        const dotPath = dotPrefix ? `${dotPrefix}.${field.name}` : field.name;
        const propPath = `${pathPrefix}[${index}]`;
        if (!field.description || field.description.trim().length === 0) {
          matches.push({
            blockId,
            field: `${propPath}.description`,
            evidence: dotPath,
            message: `Field "${dotPath}" has no description. Add a fact its name and type do not state.`,
          });
        }
        if (field.fields && field.fields.length > 0) {
          visit(blockId, field.fields, `${propPath}.fields`, dotPath);
        }
      });
    }
    for (const block of stateShapeBlocks(blocks)) {
      visit(block.id, readStateShapeFields(block), "props.fields", "");
    }
    return matches;
  },
};

export const stateShapeExampleMissingRule: LintRule = {
  id: "state-shape.example-missing",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "State Shape blocks that declare at least one field.",
  exclusions: ["State Shape blocks with zero fields (empty props objects)"],
  suggestion: "Set props.example to a realistic JSON instance that populates every required field.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of stateShapeBlocks(blocks)) {
      const fields = readStateShapeFields(block);
      if (fields.length === 0) continue;
      if (!readStateShapeExample(block)) {
        matches.push({
          blockId: block.id,
          field: "props.example",
          evidence: "missing example",
          message: "State Shape lists fields but has no JSON example. Add a realistic JSON instance in props.example.",
        });
      }
    }
    return matches;
  },
};

export interface ExampleFieldMismatch {
  evidence: string;
  message: string;
}

/** Shared recursive JSON-example-vs-Field[] checker used by State Shape and Interaction Surface returnShape. */
export function validateExampleObjectAgainstFields(
  obj: Record<string, unknown>,
  fields: readonly Field[],
): ExampleFieldMismatch[] {
  const out: ExampleFieldMismatch[] = [];
  const seen = new Set<string>();

  function pushUnique(evidence: string, message: string): void {
    if (seen.has(evidence)) return;
    seen.add(evidence);
    out.push({ evidence, message });
  }

  function checkObject(
    current: Record<string, unknown>,
    currentFields: readonly Field[],
    dotPrefix: string,
  ): void {
    const hasMapKey = currentFields.some((f) => isMapPlaceholder(f.name));
    const byName = new Map(currentFields.map((f) => [f.name, f]));

    for (const field of currentFields) {
      if (isMapPlaceholder(field.name)) continue;
      const dotPath = dotPrefix ? `${dotPrefix}.${field.name}` : field.name;
      if (field.required !== false && !Object.hasOwn(current, field.name)) {
        pushUnique(
          `missing:${dotPath}`,
          `Example JSON omits required field "${dotPath}". Add a concrete value or mark the field optional.`,
        );
      }
    }

    if (!hasMapKey) {
      for (const key of Object.keys(current)) {
        if (!byName.has(key)) {
          const dotPath = dotPrefix ? `${dotPrefix}.${key}` : key;
          pushUnique(
            `unknown:${dotPath}`,
            `Example JSON includes key "${dotPath}" not declared in fields. Add the field or remove the extra key.`,
          );
        }
      }
    }

    const mapField = hasMapKey ? currentFields.find((f) => isMapPlaceholder(f.name)) : undefined;
    for (const [key, value] of Object.entries(current)) {
      const field = byName.get(key) ?? mapField;
      if (!field?.fields || field.fields.length === 0) continue;
      const nextPrefix = dotPrefix ? `${dotPrefix}.${field.name}` : field.name;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === "object" && !Array.isArray(item)) {
            checkObject(item as Record<string, unknown>, field.fields, `${nextPrefix}[]`);
          }
        }
      } else if (value && typeof value === "object") {
        const childrenHavePlaceholder = field.fields.some((f) => isMapPlaceholder(f.name));
        if (isMapType(field.type) && !childrenHavePlaceholder) {
          for (const entryValue of Object.values(value as Record<string, unknown>)) {
            if (entryValue && typeof entryValue === "object" && !Array.isArray(entryValue)) {
              checkObject(entryValue as Record<string, unknown>, field.fields, `${nextPrefix}.*`);
            }
          }
        } else {
          checkObject(value as Record<string, unknown>, field.fields, nextPrefix);
        }
      }
    }
  }

  checkObject(obj, fields, "");
  return out;
}

export const stateShapeExampleConsistencyRule: LintRule = {
  id: "state-shape.example-consistency",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "State Shape JSON examples against declared fields and nested child fields.",
  exclusions: ["Dynamic map fields named with angle or square brackets such as <blockId>"],
  suggestion: "Include every required field in props.example and remove keys not declared in props.fields.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of stateShapeBlocks(blocks)) {
      const fields = readStateShapeFields(block);
      const rawExample = readStateShapeExample(block);
      if (fields.length === 0 || !rawExample) continue;
      const parsed: unknown = JSON.parse(rawExample);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const mismatch of validateExampleObjectAgainstFields(parsed as Record<string, unknown>, fields)) {
          matches.push({
            blockId: block.id,
            field: "props.example",
            evidence: mismatch.evidence,
            message: mismatch.message,
          });
        }
      }
    }
    return matches;
  },
};

export const stateShapeSourceRule: LintRule = {
  id: "state-shape.source",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for State Shape blocks missing a source reference.",
  exclusions: [],
  suggestion: "Set props.source to the repo-relative file path and symbol that define this type.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of stateShapeBlocks(blocks)) {
      if (!readStateShapeSource(block)) {
        matches.push({
          blockId: block.id,
          field: "props.source",
          evidence: "missing source",
          message: "State Shape has no source reference. Link props.source to the defining file and symbol when one exists.",
        });
      }
    }
    return matches;
  },
};

export const stateShapeLintRules: readonly LintRule[] = [
  stateShapeNameRule,
  stateShapeFieldDescriptionRule,
  stateShapeExampleMissingRule,
  stateShapeExampleConsistencyRule,
  stateShapeSourceRule,
];
