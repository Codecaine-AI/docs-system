import type { Html } from "@effect/ui/html";
import type { DocView } from "../effect-ui/view";
import type { DocsMdxBlock, DocsMdxParsedBlock } from "../components/base";
import type { DeltaSpan, DocBlock, DocBlockType } from "@codecaine-ai/docs-model/doc-schema";
import { deltaToPlainTextInline, wrapMarkdownMarks } from "@codecaine-ai/docs-model/delta-markdown";
import type { DocBlockDescriptor, DocBlockRenderContext } from "./block-registry";

export const STRUCTURAL_OPS = ["insertBlock", "updateBlock", "deleteBlock", "moveBlock"] as const;
export const TEXT_OPS = [...STRUCTURAL_OPS, "splitBlock", "mergeBlocks"] as const;

export function stringProp(block: DocBlock, key: string): string | undefined {
  const value = block.props[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function deltaToMarkdown(text: DeltaSpan[] | undefined): string {
  if (!text) return "";
  return text
    .map((span) => {
      const attrs = span.attributes;
      if (attrs?.reference) return `[${span.insert}](${attrs.reference.path})`;
      return wrapMarkdownMarks(span.insert, attrs);
    })
    .join("");
}

export function deltaToPlainText(text: DeltaSpan[] | undefined): string {
  return deltaToPlainTextInline(text);
}

/**
 * One element from a tag, an attribute bag and children: the Effect UI form of
 * the `el(tag, props, ...children)` the descriptors used with React.
 * `key` keys the element, `className` (or `class`) sets its classes, and a
 * `style` object sets its inline style. Every other entry is a DOM attribute
 * with its value as a string, and `null`, `undefined` and `false` leave the
 * attribute out. Handlers do not go here: chain `.on(...)` on a builder.
 */
export const El = <M>(
  h: Html.H<M>,
  tag: string,
  props: Readonly<Record<string, unknown>> | null,
  ...children: ReadonlyArray<DocView<M>>
) => {
  let builder = h.el(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name === "key") builder = builder.key(String(value));
    else if (name === "className" || name === "class") builder = builder.attr("class", String(value));
    else if (name === "style" && typeof value === "object") builder = builder.attr("style", styleText(value as Record<string, unknown>));
    else builder = builder.attr(name, String(value));
  }
  return builder.children(...children);
}

const styleText = (style: Readonly<Record<string, unknown>>): string =>
  Object.entries(style)
    .filter(([, value]) => value !== null && value !== undefined && value !== false && value !== "")
    .map(([name, value]) => `${name.startsWith("--") ? name : name.replace(/[A-Z]/g, (upper) => `-${upper.toLowerCase()}`)}:${String(value)}`)
    .join(";");

/**
 * The element id that names a block to a screen-capture tool, which reads it
 * through the platform accessibility tree (Chromium exposes `id`, not
 * `data-*`). Empty when the block has no id. Never build a CSS selector from
 * it: the `:` needs escaping.
 */
export const blockPlaceId = (blockId: string | null | undefined): string | undefined =>
  blockId ? `block:${blockId}` : undefined;

/** The element id that names a doc page, as `blockPlaceId` names a block. */
export const docPlaceId = (docId: string | null | undefined): string | undefined =>
  docId ? `doc:${docId}` : undefined;

/** The attributes every block's own element carries. Pass them to `.attrs(...)`. */
export function blockAttrs(block: DocBlock): { [name: string]: string } {
  const id = blockPlaceId(block.id);
  return {
    ...(id ? { id } : {}),
    "data-doc-block": block.type,
    "data-block-id": block.id,
    "data-docs-target": "true",
    "data-docs-target-type": block.type,
  };
}

export const InvalidBlockPlaceholder = <M>(
  h: Html.H<M>,
  block: DocBlock,
  ctx: DocBlockRenderContext<M>,
  label: string,
) =>
  h.div.key(block.id).attrs(blockAttrs(block)).children(
    h.div
      .class("rounded-[var(--radius)] border border-dashed bg-muted/30 p-3 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground")
      .children(`Invalid ${label} block — see agent description for the expected shape.`),
    ctx.renderChildren(h, block),
  );

type MdxAdapterOptions = {
  type: DocBlockType;
  block: DocsMdxBlock<any>;
  data: (block: DocBlock, body: string) => Record<string, unknown>;
  /** Pass the child blocks to the block as `data.nested`, so it draws them inside its own frame. */
  nestChildren?: boolean;
};

export function mdxAdapterDescriptor(options: MdxAdapterOptions): DocBlockDescriptor {
  const mdxBlock = options.block;
  return {
    type: options.type,
    targetKind: mdxBlock.targetKind,
    label: mdxBlock.label,
    agentDescription: mdxBlock.agentDescription,
    patchOps: TEXT_OPS,
    render: (h, block, ctx) => {
      const body = deltaToMarkdown(block.text);
      const children = ctx.renderChildren(h, block);
      const data = options.data(block, body);
      const rendered = mdxBlock.render(
        h,
        {
          tag: mdxBlock.tag,
          type: mdxBlock.type,
          targetKind: mdxBlock.targetKind,
          sourceId: block.id,
          data: options.nestChildren ? { ...data, nested: children } : data,
        },
        { renderMarkdown: ctx.renderMarkdown },
      );
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        rendered,
        options.nestChildren ? null : children,
      );
    },
  };
}

type ParseableDocsMdxBlock = DocsMdxBlock<any> & {
  parse(input: {
    tag: string;
    attrs: Record<string, string>;
    body: string;
    source: string;
  }): DocsMdxParsedBlock<any> | null;
};

type ParsedMdxAdapterOptions = {
  type: DocBlockType;
  block: ParseableDocsMdxBlock;
  bodyHint: string;
};

export function parsedMdxAdapterDescriptor(
  options: ParsedMdxAdapterOptions,
): DocBlockDescriptor {
  const mdxBlock = options.block;
  return {
    type: options.type,
    targetKind: mdxBlock.targetKind,
    label: mdxBlock.label,
    agentDescription: `${mdxBlock.agentDescription} ${options.bodyHint}`,
    patchOps: TEXT_OPS,
    render: (h, block, ctx) => {
      const body = deltaToMarkdown(block.text);
      const attrs: Record<string, string> = {};
      for (const [key, value] of Object.entries(block.props)) {
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          attrs[key] = String(value);
        }
      }
      attrs["id"] = block.id;
      const parsed = mdxBlock.parse({ tag: mdxBlock.tag, attrs, body, source: body });
      if (!parsed) {
        return InvalidBlockPlaceholder(h, block, ctx, mdxBlock.label);
      }
      const rendered = mdxBlock.render(h, parsed, { renderMarkdown: ctx.renderMarkdown });
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        rendered,
        ctx.renderChildren(h, block),
      );
    },
  };
}
