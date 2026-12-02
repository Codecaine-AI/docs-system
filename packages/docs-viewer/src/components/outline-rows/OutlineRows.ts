import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { OutlineRow } from "@codecaine-ai/docs-model";
import { Schema } from "effect";
import type { DocNode, DocView, ViewAttrs } from "../../effect-ui/view";
import { sourceLabels } from "../component-tree/source-labels";
import { MeasureNotesBelow } from "../notes-below";
import {
  TREE_ICONS,
  TreeGuides,
  TreeHead,
  TreeMark,
  TreeStyle,
  depthStyle,
  elbowGuides,
  treeVars,
  type TreeChange,
  type TreeGuide,
} from "./tree-rows";

/*
 * Shared read-only renderer for the two code-outline blocks, call-stack and
 * component-tree, on the trees row system (tree-rows.ts): one panel with a
 * family-tile head, one row per node with continuous guides, a diff gutter
 * when any row changed, the row text as code colored by syntax role, an
 * aligned comment column that wraps, and a muted source column. When the
 * code column leaves the comments too little room (the rows would scroll),
 * each comment moves under its row instead (data-notes="below"), so no
 * comment is ever cut off or squeezed into a sliver. A branch row
 * leads with "?" (the agent-view notation) in the control-flow color.
 *
 * Every visual value reads a --docs-outline-rows-* token, falling back to the
 * shared role token and then to its light literal, so the block renders in a
 * static export without the workbench theme.
 */

export const OutlineRowsFlavor = Schema.Literals(["call-stack", "component"]);
export type OutlineRowsFlavor = typeof OutlineRowsFlavor.Type;

type Token = { kind: string; text: string };

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|` + "`[^`]*`";
const KEYWORD = String.raw`\b(?:return|await|new|throw|if|else|async|const|let|var|function|typeof|instanceof|yield)\b`;
const CONTROL = /^(?:return|throw|if|else|await|yield)$/;
const CONSTANT = String.raw`\b(?:true|false|null|undefined)\b`;
const NUMBER = String.raw`\b\d[\d_.]*\b`;
const CALL = String.raw`[A-Za-z_$][\w$]*(?=\s*\()`;
const PROP_AFTER_DOT = String.raw`(?<=\.)[A-Za-z_$][\w$]*`;

/** Group order = kind order below. */
const CALL_STACK_PATTERN = new RegExp(
  [
    STRING,
    KEYWORD,
    CONSTANT,
    NUMBER,
    CALL,
    PROP_AFTER_DOT,
    String.raw`\b[A-Z][\w$]*\b`,
    String.raw`[()[\]{}.,;:=<>!?+\-*/%&|^~…]+`,
  ]
    .map((source) => `(${source})`)
    .join("|"),
  "g",
);
const CALL_STACK_KINDS = ["string", "keyword", "constant", "number", "call", "prop", "type", "punct"];

const COMPONENT_PATTERN = new RegExp(
  [
    STRING,
    String.raw`(?<=<\/?)[A-Za-z][\w.]*`,
    CALL,
    String.raw`[A-Za-z_][\w-]*(?==(?!=))`,
    PROP_AFTER_DOT,
    KEYWORD,
    CONSTANT,
    NUMBER,
    String.raw`<\/?|\/?>`,
    String.raw`[{}]`,
    String.raw`[()[\].,;:=!?+\-*/%&|…]+`,
  ]
    .map((source) => `(${source})`)
    .join("|"),
  "g",
);
const COMPONENT_KINDS = ["string", "element", "call", "prop", "prop", "keyword", "constant", "number", "tagpunct", "brace", "punct"];

/**
 * Splits code text into role-colored spans; unmatched text stays plain ink.
 * Call stack: the frame's callee (its first call, drawn bold), other calls,
 * keywords, literals, properties, types, punctuation.
 * Component tree: components (`<Name`) vs intrinsic tags (`<div`), props,
 * hooks (`useX(`) and other calls, literals, tag brackets, expression braces
 * and other punctuation, colored as the code theme colors TSX.
 * A hook and a component differ by shape, `useX()` vs `<X>`, not only by color.
 */
export function tokenizeOutlineCode(text: string, flavor: OutlineRowsFlavor): Token[] {
  const pattern = flavor === "component" ? COMPONENT_PATTERN : CALL_STACK_PATTERN;
  const kinds = flavor === "component" ? COMPONENT_KINDS : CALL_STACK_KINDS;
  const tokens: Token[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) tokens.push({ kind: "plain", text: text.slice(cursor, index) });
    const group = match.slice(1).findIndex((value) => value !== undefined);
    let kind = kinds[group] ?? "plain";
    if (kind === "element") kind = /^[A-Z]|\./.test(match[0]) ? "type" : "tag";
    else if (kind === "call" && flavor === "component" && /^use[A-Z]/.test(match[0])) kind = "hook";
    // Dark+ draws control-flow keywords apart from declaration keywords.
    else if (kind === "keyword" && CONTROL.test(match[0])) kind = "control";
    // A call-stack frame is the function it enters: its first call is the callee.
    else if (kind === "call" && flavor === "call-stack" && !tokens.some((t) => t.kind === "callee")) kind = "callee";
    tokens.push({ kind, text: match[0] });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) tokens.push({ kind: "plain", text: text.slice(cursor) });
  return tokens;
}

/**
 * A JSX row split at the spaces that sit outside braces, brackets and quotes,
 * so a wrapped row breaks between props and never inside one. A closing `>`
 * or `/>` stays with the prop before it.
 */
function topLevelWords(text: string): string[] {
  const words: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("{[(".includes(ch)) depth++;
    else if ("}])".includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === " " && depth === 0) {
      let end = i;
      while (end < text.length && text[end] === " ") end++;
      if (!/^\/?>$/.test(text.slice(end).trimEnd())) { words.push(text.slice(start, end)); start = end; }
      i = end - 1;
    }
  }
  words.push(text.slice(start));
  return words.filter(Boolean);
}

const Code = <M>(h: Html.H<M>, text: string, flavor: OutlineRowsFlavor): Array<DocNode<M>> => {
  if (flavor !== "component") return Tokens(h, text, flavor);
  // The gap sits outside the word span, so the row can break there.
  const nodes: Array<DocNode<M>> = [];
  for (const word of topLevelWords(text)) {
    const core = word.trimEnd();
    nodes.push(h.span.class("docs-tree__word").children(Tokens(h, core, flavor)));
    const gap = word.slice(core.length);
    if (gap) nodes.push(gap);
  }
  return nodes;
};

const Tokens = <M>(h: Html.H<M>, text: string, flavor: OutlineRowsFlavor): Array<DocNode<M>> => {
  const nodes: Array<DocNode<M>> = [];
  for (const token of tokenizeOutlineCode(text, flavor)) {
    nodes.push(
      token.kind === "plain"
        ? h.span.children(token.text)
        : h.span.class(`docs-tree__tok-${token.kind}`).attr("data-outline-token", token.kind).children(token.text),
    );
  }
  return nodes;
};

/**
 * A call-stack comment with each `backtick` span set in the code font, so code
 * such as `!judgeUp` never reads as prose. An unpaired backtick stays as text.
 */
const Comment = <M>(h: Html.H<M>, comment: string, flavor: OutlineRowsFlavor): DocView<M> => {
  if (flavor !== "call-stack" || !/`[^`]+`/.test(comment)) return comment;
  const nodes: Array<DocNode<M>> = [];
  for (const part of comment.split(/(`[^`]+`)/)) {
    nodes.push(/^`[^`]+`$/.test(part) ? h.code.class("docs-tree__note-code").children(part.slice(1, -1)) : part);
  }
  return nodes;
};

type FlatRow = { row: OutlineRow; depth: number; guides: TreeGuide[] };

function flattenRows(rows: readonly OutlineRow[], ancestorsLast: readonly boolean[], out: FlatRow[]): FlatRow[] {
  rows.forEach((row, index) => {
    const last = index === rows.length - 1;
    out.push({ row, depth: ancestorsLast.length, guides: elbowGuides(ancestorsLast, last) });
    flattenRows(row.children, [...ancestorsLast, last], out);
  });
  return out;
}

function hasChange(rows: readonly OutlineRow[]): boolean {
  return rows.some((row) => row.change !== undefined || hasChange(row.children));
}

/** `packages/x/src/tools.ts:383` → `packages/x/src/` + `tools.ts:383`. */
function splitSource(source: string): { dir: string; base: string } {
  const cut = source.lastIndexOf("/") + 1;
  return { dir: source.slice(0, cut), base: source.slice(cut) };
}

/** A branch condition without the "?" its author may already have typed. */
function branchText(text: string): string {
  return text.replace(/^\?\s*/, "");
}

/**
 * A call-stack branch that repeats its body: a for, while or do loop, or a row whose leading expression is a
 * map, flatMap or forEach call. A predicate such as `!jobs.every(…)` or `items.some(…)` stays a condition.
 */
const LOOP_BRANCH = /^(?:(?:for|while|do)\b|(?:await\s+)?[\w$.]+\.(?:map|flatMap|forEach)\()/;

// `focusable` is not in the SVG attribute list, so the bag is a plain record.
const LOOP_ICON_ATTRS: ViewAttrs = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
  focusable: "false",
};

/** Tabler "repeat" (MIT): a call-stack loop row leads with it instead of the condition "?". */
const LoopIcon = <M>(h: Html.H<M>) =>
  h.svg
    .attrs(LOOP_ICON_ATTRS)
    .children(
      h.path.attr("d", "M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3"),
      h.path.attr("d", "M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3"),
    );

/** The mark that leads a branch row: a loop icon for a call-stack loop, else the condition "?". */
const BranchMark = <M>(h: Html.H<M>, { text, flavor }: { text: string; flavor: OutlineRowsFlavor }) => {
  if (flavor === "call-stack" && LOOP_BRANCH.test(text)) {
    return h.span
      .class("docs-tree__if docs-tree__loop")
      .attr("data-branch-mark", "loop")
      .children(LoopIcon(h), h.span.class("docs-tree__sr").children("loop"));
  }
  return h.span.class("docs-tree__if").attr("data-branch-mark", "condition").children("?");
};

/**
 * The outline-rows knobs (`--docs-outline-rows-*`) mapped onto the trees row
 * system's `--tr-*` variables; each falls back to the shared role token, then
 * to the light (app palette) literal.
 */
const OUTLINE_ROWS_VARS = treeVars({
  "--tr-bg": "var(--docs-outline-rows-bg,var(--docs-panel,#f8f8f7))",
  "--tr-border": "var(--docs-outline-rows-border,var(--docs-rule,#e6e5e3))",
  "--tr-border-width": "var(--docs-outline-rows-border-width,1px)",
  "--tr-radius": "var(--docs-outline-rows-radius,var(--radius,2px))",
  "--tr-pad-y": "var(--docs-outline-rows-pad-y,8px)",
  "--tr-pad-x": "var(--docs-outline-rows-pad-x,12px)",
  "--tr-text-size": "var(--docs-outline-rows-text-size,13px)",
  "--tr-row": "var(--docs-outline-rows-line-height,28px)",
  "--tr-ink": "var(--docs-outline-rows-ink,var(--docs-ink,#1f1f1f))",
  "--tr-note-fg": "var(--docs-outline-rows-comment-fg,var(--docs-muted,#666562))",
  "--tr-note-size": "var(--docs-outline-rows-comment-text-size,13.5px)",
  "--tr-source-size": "var(--docs-outline-rows-source-text-size,12px)",
  "--tr-guide": "var(--docs-outline-rows-guide,color-mix(in srgb,var(--docs-ink,#1f1f1f) 75%,transparent))",
  "--tr-muted": "var(--docs-outline-rows-muted-fg,var(--docs-muted,#666562))",
  "--tr-added-fg": "var(--docs-outline-rows-added,var(--docs-diff-add,#26744f))",
  "--tr-added-bg": "var(--docs-outline-rows-added-bg,var(--docs-diff-add-bg,color-mix(in srgb,#287c55 8%,#f8f8f7)))",
  "--tr-removed-fg": "var(--docs-outline-rows-removed,var(--docs-diff-del,#c62121))",
  "--tr-removed-bg": "var(--docs-outline-rows-removed-bg,var(--docs-diff-del-bg,color-mix(in srgb,#e03e3e 8%,#f8f8f7)))",
  "--tr-modified-fg": "var(--docs-outline-rows-modified,var(--docs-diff-mod,#805f01))",
  "--tr-modified-bg": "var(--docs-outline-rows-modified-bg,var(--docs-diff-mod-bg,color-mix(in srgb,#dfab01 9%,#f8f8f7)))",
  /* syntax: the code theme's own --syntax-* roles, so a row reads the way the
     editor colors the same code; each literal is VS Code Dark+ */
  "--tr-syn-var": "var(--docs-outline-rows-var-fg,var(--syntax-key,#9cdcfe))",
  "--tr-syn-fn": "var(--docs-outline-rows-fn-fg,var(--syntax-function,#dcdcaa))",
  "--tr-syn-type": "var(--docs-outline-rows-type-fg,var(--syntax-type,#4ec9b0))",
  "--tr-syn-tag": "var(--docs-outline-rows-tag-fg,var(--syntax-tag,#569cd6))",
  "--tr-syn-keyword": "var(--docs-outline-rows-keyword-fg,var(--syntax-keyword,#569cd6))",
  "--tr-syn-control": "var(--docs-outline-rows-control-fg,var(--syntax-control,#c586c0))",
  "--tr-syn-constant": "var(--docs-outline-rows-constant-fg,var(--syntax-boolean,#569cd6))",
  "--tr-syn-string": "var(--docs-outline-rows-string-fg,var(--syntax-string,#ce9178))",
  "--tr-syn-number": "var(--docs-outline-rows-number-fg,var(--syntax-number,#b5cea8))",
  "--tr-syn-punct": "var(--docs-outline-rows-punct-fg,var(--syntax-punctuation,#d4d4d4))",
  "--tr-syn-bracket": "var(--docs-outline-rows-bracket-fg,color-mix(in srgb,var(--syntax-punctuation,#d4d4d4) 60%,transparent))",
});

/*
 * Call-stack only, on top of the shared trees row CSS (tree-rows.ts), so the
 * other tree blocks keep their layout:
 * - A long frame wraps inside the panel with a hanging indent instead of
 *   running past its right edge.
 * - With notes below, the source stays on the frame's own code line, and the
 *   comment takes the line under it up to the source column, so every file:line sits beside its
 *   call and a comment does not wrap at half the panel.
 * - A `backtick` span in a comment is set in the code font (Comment).
 * - A wrapped frame's later lines indent two depth steps, so they never line up
 *   with a child frame, and the code keeps a gap before the source column.
 * - A loop branch leads with a repeat icon, not the condition "?" (BranchMark).
 *   Each mark is one indent wide, and a branch's comment indents one step more,
 *   so every comment starts one indent right of its own code.
 */
const CALL_STACK_CSS = `
.docs-tree[data-tree-kind="call-stack"] .docs-tree__code { white-space: pre-wrap; overflow-wrap: anywhere; }
.docs-tree[data-tree-kind="call-stack"] :is(.docs-tree__path, .docs-tree__src) {
  line-height: calc(var(--tr-row, 28px) - 2 * var(--ds-space-1)); padding-block: var(--ds-space-1);
}
.docs-tree[data-tree-kind="call-stack"] .docs-tree__rows[data-notes="below"] .docs-tree__path {
  padding-left: calc((var(--depth, 0) + 2) * var(--tr-indent)); text-indent: calc(-2 * var(--tr-indent));
}
.docs-tree[data-tree-kind="call-stack"] .docs-tree__path { padding-right: var(--ds-space-4); }
.docs-tree[data-tree-kind="call-stack"] .docs-tree__if { display: inline-block; width: var(--tr-indent); margin-right: 0; text-indent: 0; font-weight: var(--ds-font-weight-semibold); }
.docs-tree[data-tree-kind="call-stack"] .docs-tree__rows[data-notes="below"] .docs-tree__row[data-kind="branch"] .docs-tree__note {
  padding-left: calc((var(--depth, 0) + 2) * var(--tr-indent));
}
.docs-tree[data-tree-kind="call-stack"] .docs-tree__loop svg {
  display: inline-block; width: var(--ds-space-3); height: var(--ds-space-3); vertical-align: -1px; stroke-width: 2.25;
}
.docs-tree[data-tree-kind="call-stack"] .docs-tree__rows[data-notes="below"] .docs-tree__path:not(.docs-tree__path--span) { grid-column: path / src; }
.docs-tree[data-tree-kind="call-stack"] .docs-tree__rows[data-notes="below"] .docs-tree__path:not(.docs-tree__path--span) ~ .docs-tree__src { grid-row: 1; }
.docs-tree[data-tree-kind="call-stack"] .docs-tree__rows[data-notes="below"] .docs-tree__note { grid-column: path / src; max-width: none; }
.docs-tree[data-tree-kind="call-stack"] .docs-tree__note-code {
  font-family: var(--tr-mono); font-size: var(--tr-source-size, 12px); font-variant-ligatures: none;
  color: var(--tr-ink, #1f1f1f); background: none; border: 0; padding: 0;
}
`;

const FLAVOR_HEAD = {
  "call-stack": { icon: TREE_ICONS.stack, title: "Call stack" },
  component: { icon: TREE_ICONS.components, title: "Component tree" },
} as const;

/** The rows, with the comments beside the code, are wider than the panel. */
const rowsOverflow = (el: HTMLElement) => Boolean(el.querySelector(".docs-tree__note")) && el.scrollWidth > el.clientWidth + 1;
/** A component tree also wraps rows with no comment instead of scrolling (component-tree/style.ts). */
const componentRowsOverflow = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1;

const Rows = Schema.declare((value: unknown): value is ReadonlyArray<OutlineRow> => Array.isArray(value));

const OutlineRowsProps = Schema.Struct({
  id: Schema.String,
  blockType: Schema.String,
  rows: Rows,
  flavor: OutlineRowsFlavor,
});

const OutlineRowsMessage = UiSchema.TaggedEnum({ MeasuredNotesBelow: { below: Schema.Boolean } });

/**
 * The call-stack and component-tree block. It keeps one fact of its own:
 * whether the comments sit under their rows (`notesBelow`), which the rows'
 * `MeasureNotesBelow` mount reports. A host declares it as a child keyed by
 * the block: `OutlineRows(h, { key: block.id, props: { id, blockType, rows, flavor } })`.
 */
export const OutlineRows = Html.component({
  name: "OutlineRows",
  props: OutlineRowsProps,
  model: Schema.Struct({ notesBelow: Schema.Boolean }),
  message: OutlineRowsMessage,
}).make({
  init: () => ({ notesBelow: false }),
  update: {
    MeasuredNotesBelow: ($, { below }) => $.evolve({ notesBelow: below }),
  },
  view: (h, model) => {
    const { id, blockType, rows, flavor } = h.props;
    const flat = flattenRows(rows, [], []);
    const diff = hasChange(rows);
    const head = FLAVOR_HEAD[flavor];
    // A component tree's chips name the shortest path tail that tells its files apart.
    const labels = flavor === "component" ? sourceLabels(flat.flatMap(({ row }) => (row.source ? [row.source] : []))) : null;
    return h.section.class("not-prose my-4 w-full").attrs({ "data-docs-block-type": blockType, "data-source-id": id }).children(
      TreeStyle(h),
      flavor === "call-stack" ? h.el("style").children(CALL_STACK_CSS) : null,
      h.figure
        .class("docs-tree")
        .attrs({ "data-tree-kind": blockType, "data-outline-flavor": flavor, "data-code-surface": "true" })
        .style(OUTLINE_ROWS_VARS)
        .children(
          TreeHead(h, { icon: head.icon(h), title: head.title }),
          h.div
            .class("docs-tree__rows")
            .attrs({
              "data-notes": model.notesBelow ? "below" : undefined,
              role: "list",
              "aria-label": head.title,
              "data-diff": diff ? "" : undefined,
              "data-outline-diff": diff ? "true" : undefined,
            })
            .onMount(
              MeasureNotesBelow({ below: model.notesBelow, crowded: flavor === "component" ? componentRowsOverflow : rowsOverflow })
                .pipe(Mount.map((below) => OutlineRowsMessage.MeasuredNotesBelow({ below }))),
            )
            .children(
              flat.length === 0
                ? h.div.class("docs-tree__empty").children("(no rows)")
                : flat.map(({ row, depth, guides }, index) => {
                  const branch = row.kind === "branch";
                  const source = row.source ? (labels?.get(row.source) ?? splitSource(row.source)) : null;
                  return h.div
                    .key(String(index))
                    .class("docs-tree__row")
                    .attrs({
                      role: "listitem",
                      "aria-level": String(depth + 1),
                      "data-kind": row.kind ?? "row",
                      "data-change": row.change,
                      "data-outline-row": row.kind ?? "row",
                      "data-outline-depth": String(depth),
                      "data-outline-change": row.change,
                    })
                    .children(
                      diff ? TreeMark(h, { change: row.change as TreeChange | undefined }) : null,
                      h.span
                        .class(row.comment ? "docs-tree__path" : "docs-tree__path docs-tree__path--span")
                        .style(depthStyle(depth))
                        .children(
                          TreeGuides(h, { guides }),
                          h.code.class("docs-tree__code").children(
                            branch
                              ? [BranchMark(h, { text: branchText(row.text), flavor }), ...Code(h, branchText(row.text), flavor)]
                              : Code(h, row.text, flavor),
                          ),
                        ),
                      row.comment
                        ? h.span.class("docs-tree__note").style(depthStyle(depth)).children(Comment(h, row.comment, flavor))
                        : null,
                      source
                        ? h.span
                          .class("docs-tree__src")
                          .attrs({ title: row.source, "data-outline-source": row.source })
                          .children(h.span.class("docs-tree__sr").children(source.dir), source.base)
                        : null,
                    );
                }),
            ),
        ),
    );
  },
});
