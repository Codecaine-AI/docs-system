"use client";

import { InputRule } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { TextSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";

// Port note (S-STRUCT): TextPrefixContext stays a TypeScript type: it uses the imported type PMNode.
/**
 * Input-rule factories aware of the "docBlockText block*" schema shape
 * (editor/core/schema.ts).
 *
 * TipTap's stock textblockTypeInputRule / wrappingInputRule act on the
 * TEXTBLOCK at the cursor — in this schema that is always the docBlockText
 * WRAPPER, and converting or wrapping the wrapper is structurally invalid
 * (every text-bearing node requires it as first child), so those rules
 * silently never fire. These factories convert the wrapper's PARENT block
 * (the docParagraph being typed in) instead, which is the Notion semantic:
 * "## " turns the current paragraph block into a heading block.
 *
 * A match must start at the beginning of the block's own text.
 * Each factory decides which containing blocks it can convert.
 */

type TextPrefixContext = {
  /** The block that holds the docBlockText wrapper. */
  container: PMNode;
  /** Its absolute position (for setNodeMarkup / replaceWith). */
  containerPos: number;
  /** Offset of the docBlockText's first text position. */
  textStart: number;
};

function textPrefixContext(state: EditorState, from: number): TextPrefixContext | null {
  const $start = state.doc.resolve(from);
  if ($start.parent.type.name !== "docBlockText") return null;
  const textStart = $start.start();
  if (from !== textStart || $start.depth < 2) return null;
  return { container: $start.node(-1), containerPos: $start.before(-1), textStart };
}

function paragraphContext(state: EditorState, from: number): TextPrefixContext | null {
  const context = textPrefixContext(state, from);
  return context?.container.type.name === "docParagraph" ? context : null;
}

type AttrsOption =
  | Record<string, unknown>
  | ((match: RegExpMatchArray) => Record<string, unknown>)
  | undefined;

function resolveAttrs(attrs: AttrsOption, match: RegExpMatchArray): Record<string, unknown> {
  if (typeof attrs === "function") return attrs(match);
  return attrs ?? {};
}

/**
 * Paragraph -> other text-block conversion (heading, list item,
 * callout): same "docBlockText block*" content shape on both sides, so a
 * setNodeMarkup retype keeps the text, any nested children, and the blockId
 * attr in place — diffToOps sees a type change on the same block.
 */
export function textBlockConvertRule(config: {
  find: RegExp;
  typeName: string;
  getAttributes?: AttrsOption;
}): InputRule {
  return new InputRule({
    find: config.find,
    handler: ({ state, range, match }) => {
      const ctx = paragraphContext(state, range.from);
      if (!ctx) return null;
      const type = state.schema.nodes[config.typeName];
      if (!type) return null;
      state.tr
        .delete(range.from, range.to)
        .setNodeMarkup(ctx.containerPos, type, {
          ...ctx.container.attrs,
          ...resolveAttrs(config.getAttributes, match),
        });
    },
  });
}

/**
 * Task-item shortcut (`[ ] ` / `[x] `): turns the paragraph being typed in,
 * OR a plain (non-task) list item, into a task list item whose `checked`
 * comes from the match. Same setNodeMarkup retype as textBlockConvertRule —
 * text, children and blockId stay, so diffToOps sees a type change (from a
 * paragraph) or a props-only update (from a list item, `ordered` kept). A
 * list item that is ALREADY a task is left alone: typing `[x] ` at the start
 * of a task's text is just text.
 */
export function taskItemConvertRule(config: {
  find: RegExp;
  getChecked: (match: RegExpMatchArray) => boolean;
}): InputRule {
  return new InputRule({
    find: config.find,
    handler: ({ state, range, match }) => {
      const ctx = textPrefixContext(state, range.from);
      if (!ctx) return null;
      const { container, containerPos } = ctx;
      const type = state.schema.nodes.docListItem;
      if (!type) return null;
      const fromParagraph = container.type.name === "docParagraph";
      const fromPlainItem =
        container.type === type && typeof container.attrs.checked !== "boolean";
      if (!fromParagraph && !fromPlainItem) return null;
      state.tr.delete(range.from, range.to).setNodeMarkup(containerPos, type, {
        ...container.attrs,
        checked: config.getChecked(match),
      });
    },
  });
}

/**
 * Paragraph -> docCodeBlock conversion ("```lang" + space/newline). The code
 * block's content is flat `text*` (no docBlockText wrapper), so this is a
 * node REPLACEMENT carrying over any text that followed the fence. Only
 * fires on a paragraph with no nested block children (they have no home in
 * a code block).
 */
export function codeBlockConvertRule(config: {
  find: RegExp;
  typeName?: string;
  getAttributes?: AttrsOption;
}): InputRule {
  return new InputRule({
    find: config.find,
    handler: ({ state, range, match }) => {
      const ctx = paragraphContext(state, range.from);
      if (!ctx || ctx.container.childCount !== 1) return null;
      const type = state.schema.nodes[config.typeName ?? "docCodeBlock"];
      if (!type) return null;
      const blockText = ctx.container.child(0);
      const textAfter = blockText.textBetween(range.to - ctx.textStart, blockText.content.size);
      const node = type.create(
        { ...ctx.container.attrs, ...resolveAttrs(config.getAttributes, match) },
        textAfter ? state.schema.text(textAfter) : undefined,
      );
      const tr = state.tr.replaceWith(
        ctx.containerPos,
        ctx.containerPos + ctx.container.nodeSize,
        node,
      );
      tr.setSelection(TextSelection.create(tr.doc, ctx.containerPos + 1));
    },
  });
}

/**
 * Paragraph -> atom leaf replacement ("---" -> docDivider). Notion-style:
 * the trigger line is replaced by the atom plus a fresh empty paragraph, and
 * the cursor lands in that paragraph. Only fires when the paragraph holds
 * nothing but the trigger text.
 */
export function atomReplaceRule(config: { find: RegExp; typeName: string }): InputRule {
  return new InputRule({
    find: config.find,
    handler: ({ state, range }) => {
      const ctx = paragraphContext(state, range.from);
      if (!ctx || ctx.container.childCount !== 1) return null;
      const blockText = ctx.container.child(0);
      if (blockText.content.size !== range.to - ctx.textStart) return null;
      const type = state.schema.nodes[config.typeName];
      if (!type) return null;
      const atom = type.create();
      const paragraph = state.schema.nodes.docParagraph!.create(
        undefined,
        state.schema.nodes.docBlockText!.create(),
      );
      const tr = state.tr.replaceWith(
        ctx.containerPos,
        ctx.containerPos + ctx.container.nodeSize,
        [atom, paragraph],
      );
      tr.setSelection(TextSelection.create(tr.doc, ctx.containerPos + atom.nodeSize + 2));
    },
  });
}
