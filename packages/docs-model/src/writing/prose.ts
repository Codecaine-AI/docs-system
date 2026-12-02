import type { DeltaSpan, DocBlock } from "../doc-schema";
import type { LintContext } from "../lint/types";
import { Schema } from "effect"
export const ProseField = Schema.Struct({
  blockId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  field: Schema.mutableKey(Schema.String),
  text: Schema.mutableKey(Schema.String),
  paragraph: Schema.mutableKey(Schema.Boolean)
})
export type ProseField = typeof ProseField.Type
/** How proseText reads literal spans. With referencesAsText, a reference span keeps its text and only code is a literal. */
export const ProseOptions = Schema.Struct({
  referencesAsText: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type ProseOptions = typeof ProseOptions.Type
/** Keep a separator for literal spans so adjoining prose cannot form a false phrase. */
export function proseText(value: unknown, options: ProseOptions = {}): string {
  if (typeof value === "string")
    return value.replace(/(`+)[\s\S]*?\1/g, "\u0000");
  if (!Array.isArray(value)) return "";
  return proseText(
    value
      .map((span: DeltaSpan) =>
        span?.attributes?.code || (span?.attributes?.reference && !options.referencesAsText)
          ? "\u0000"
          : (span?.insert ?? ""),
      )
      .join(""),
  );
}
/** Count prose words in proseText output. Literal spans separate words and do not count. */
export function wordCount(text: string): number {
  return text.split(/[\s\u0000]+/).filter(Boolean).length;
}
/**
 * Split proseText output at . ! or ? (plus any closing quote or bracket), then
 * whitespace, then a capital, digit, quote, bracket or literal span. File
 * names, decimals and versions have no whitespace after the period, so they
 * stay whole. Initials, "e.g.", "i.e.", "vs." and "cf." do not end a sentence,
 * and a lowercase start does not split.
 */
export function sentences(text: string): string[] {
  return text
    .split(
      /(?<=[.!?]["'\u201d\u2019)\]]*)(?<!(?:^|[\s(\[])(?:\p{Lu}|[Ee]\.g|[Ii]\.e|vs|cf)\.)\s+(?=[\p{Lu}\d"'\u201c\u2018(\[\u0000])/u,
    )
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}\u0000]/u.test(s));
}
/** Code, pseudocode, Canvas and Sequence blocks and their descendants hold literal or embedded content. */
export function excludedBlockIds(context: LintContext): Set<string> {
  const excluded = new Set<string>();
  function exclude(id: string) {
    if (excluded.has(id)) return;
    excluded.add(id);
    context.document.blocks[id]?.children.forEach(exclude);
  }
  for (const b of context.blocks)
    if (
      b.type === "code" ||
      b.type === "pseudocode" ||
      b.type === "canvas" ||
      b.type === "sequence"
    )
      exclude(b.id);
  return excluded;
}
/** Explicit field allowlist: never descend into examples, references or embedded payloads. */
export function authoredProse(context: LintContext, options: ProseOptions = {}): ProseField[] {
  const out: ProseField[] = [];
  function add(
    value: unknown,
    field: string,
    block?: DocBlock,
    paragraph = false,
  ) {
    const text = proseText(value, options);
    if (text.trim()) out.push({ ...(block ? { blockId: block.id } : {}), field, text, paragraph });
  }
  add(context.document.title, "title");
  function fields(value: unknown, path: string, b: DocBlock) {
    if (!Array.isArray(value)) return;
    value.forEach((item, i) => {
      add(item?.description, `${path}[${i}].description`, b);
      fields(item?.fields, `${path}[${i}].fields`, b);
    });
  }
  function steps(value: unknown, path: string, b: DocBlock) {
    if (!Array.isArray(value)) return;
    value.forEach((item, i) => {
      add(item?.text, `${path}[${i}].text`, b);
      steps(item?.steps, `${path}[${i}].steps`, b);
    });
  }
  const excluded = excludedBlockIds(context);
  for (const b of context.blocks) {
    // Wrapper titles belong to the document; embedded component data does not.
    if (b.type === "canvas" || b.type === "sequence")
      add(b.props.title, "props.title", b);
    if (excluded.has(b.id)) continue;
    const p = b.props;
    if (["paragraph", "heading", "list-item", "callout"].includes(b.type))
      add(b.text, "text", b, b.type === "paragraph");
    switch (b.type) {
      case "callout":
        add(p.title, "props.title", b);
        break;
      case "image-grid":
        if (Array.isArray(p.images)) p.images.forEach((image, i) => {
          add(image.heading, `props.images[${i}].heading`, b);
          add(image.alt, `props.images[${i}].alt`, b);
          add(image.caption, `props.images[${i}].caption`, b);
        });
        break;
      case "image":
        add(p.alt, "props.alt", b);
        add(p.caption, "props.caption", b);
        break;
      case "video":
        add(p.title, "props.title", b);
        add(p.caption, "props.caption", b);
        break;
      case "app-embed":
        add(p.title, "props.title", b);
        break;
      case "structured-table":
        add(p.title, "props.title", b);
        if (Array.isArray(p.columns))
          p.columns.forEach((c, i) => add(c, `props.columns[${i}]`, b));
        if (Array.isArray(p.rows))
          p.rows.forEach((row, i) => {
            if (Array.isArray(row))
              row.forEach((c, j) => add(c, `props.rows[${i}][${j}]`, b));
          });
        break;
      case "file-tree":
        if (Array.isArray(p.entries))
          p.entries.forEach((e, i) =>
            add(e?.note, `props.entries[${i}].note`, b),
          );
        break;
      case "state-shape":
        add(p.description, "props.description", b);
        fields(p.fields, "props.fields", b);
        break;
      case "interaction-surface":
        add(p.title, "props.title", b);
        if (Array.isArray(p.operations))
          p.operations.forEach((op, i) => {
            add(op?.description, `props.operations[${i}].description`, b);
            fields(op?.params, `props.operations[${i}].params`, b);
          });
        break;
      case "process-outline":
        steps(p.steps, "props.steps", b);
        break;
    }
  }
  return out;
}
