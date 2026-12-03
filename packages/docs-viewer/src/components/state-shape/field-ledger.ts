import { Command, Component, Subscription } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { Field } from "@codecaine-ai/docs-model";
import { Context, Effect, Queue, Stream } from "effect";
import { ChevronRightIcon } from "../../effect-ui/icons";
import type { DocNode, DocView } from "../../effect-ui/view";
import { LinkTarget, type LinkGroupParts } from "../linked-panels";
import { DESCRIBED_NAME_STYLE, DescribedName } from "../described-name";
import { elbowGuides, TREE_GUIDES_CSS, TreeGuides, type TreeGuide } from "../outline-rows/tree-rows";
import { tokenizeSigType } from "../interaction-surface/signature-tokens";
import { MonoBreaks } from "../mono-breaks";

/**
 * The one field row of the structured-reference family (theme lab,
 * 2026-10-01). State Shape fields, Interaction Surface parameters and an
 * operation's returned fields all render through this ledger, so every field
 * row in the corpus has the same columns: a fixed name column (name in the
 * property color, a punctuation `?` when optional) and a type column (type
 * text lexed into code roles). Descriptions are hidden by default: a row with
 * a description is a toggle (a button with aria-expanded, and a chevron on
 * hover) that opens its own description under its type, and the page-wide
 * Descriptions switch ({@link DescriptionsSwitch}) opens every description in
 * every ledger on the page. Static markup has no JS to run a toggle, so there
 * a host's static fallback stands: `inlineNotes` prints every description,
 * otherwise a described name opens it as a hover / focus tooltip
 * (../described-name). Print shows every description. Nesting steps the name in
 * by one indent per level, joined to its parent by the file tree's elbow
 * connectors (../outline-rows/tree-rows `elbowGuides` / `TreeGuides`).
 *
 * The ledger is a set of view functions. The host block keeps the state (which
 * rows are open, the switch, whether the tree is live) in its Model and passes
 * it in as `live`; static markup passes none.
 *
 * The sheet reads only `--fl-*` locals. Each host block maps its own
 * `--docs-<block>-*` knobs (with literal fallbacks) onto them, so the rail
 * tunes each block separately while the geometry stays shared.
 */

export type LedgerField = { field: Field; depth: number; path: string };

/** Depth-first flattening of a field tree; `path` is the dot-path of names. */
export function flattenFieldRows(fields: readonly Field[], depth = 0, parent = ""): LedgerField[] {
  return fields.flatMap((field) => {
    const path = parent ? `${parent}.${field.name}` : field.name;
    return [{ field, depth, path }, ...flattenFieldRows(field.fields ?? [], depth + 1, path)];
  });
}

export type TypeTextClassification = { kind: "union"; parts: string[] } | { kind: "token" } | { kind: "prose" };
const UNION_TYPE_MEMBER_PATTERN = /^[\w.$<>\[\]"'`-]+$/;
const SINGLE_TYPE_TOKEN_PATTERN = /^[\w.$<>\[\],]+(\[\])*$/;
/** Coarse shape of a type string: a union of plain members, one machine token, or free text. */
export function classifyTypeText(type: string): TypeTextClassification {
  const parts = type.split(/(\s*\|\s*)/);
  const members = parts.filter((_, index) => index % 2 === 0);
  if (members.length > 1 && members.every((member) => UNION_TYPE_MEMBER_PATTERN.test(member))) return { kind: "union", parts };
  if (!type.includes("|") && SINGLE_TYPE_TOKEN_PATTERN.test(type)) return { kind: "token" };
  return { kind: "prose" };
}

/**
 * Splits a type at its TOP-LEVEL `|` only (a pipe inside (), [], {} or <> is
 * part of its member), alternating member / separator. `string | { a | b }`
 * gives ["string", " | ", "{ a | b }"]; a type without a top-level pipe is
 * one part.
 */
export function splitTypeUnion(type: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < type.length; index += 1) {
    const char = type[index]!;
    if ("([{<".includes(char)) depth += 1;
    else if (")]}>".includes(char) && depth > 0 && type[index - 1] !== "=") depth -= 1;
    else if (char === "|" && depth === 0) {
      let left = index;
      while (left > start && type[left - 1] === " ") left -= 1;
      let right = index + 1;
      while (right < type.length && type[right] === " ") right += 1;
      parts.push(type.slice(start, left), type.slice(left, right));
      start = right;
      index = right - 1;
    }
  }
  parts.push(type.slice(start));
  return parts;
}

/**
 * One union member as role-tagged spans, lexed like a signature's type text
 * (../interaction-surface/signature-tokens): a type name keeps the type
 * color, and string / number literals, literal keywords, object keys and
 * punctuation each carry `data-type-tok` so a host can color them as its code
 * theme colors a TypeScript type. Unset roles inherit the type color.
 */
const TypeMemberTokens = <M>(h: Html.H<M>, text: string, camel = false): DocView<M> => {
  // Static inline tokens, matched by position.
  const nodes: Array<DocView<M>> = [];
  for (const token of tokenizeSigType(text)) {
    if (token.kind === "space") nodes.push(token.text);
    else if (token.kind === "type-name") nodes.push(MonoBreaks(h, token.text, { camel }));
    else {
      const role = token.kind === "boolean" || token.kind === "null" ? "keyword" : token.kind;
      nodes.push(h.span.attr("data-type-tok", role).children(MonoBreaks(h, token.text)));
    }
  }
  return nodes.flat() as Array<DocNode<M>>;
};

/** A collapsed string-literal union shows this many members, then a muted `+N`. */
const COLLAPSED_UNION_MEMBERS = 2;
const STRING_LITERAL_PATTERN = /^(["'`]).*\1$/;

/** How many members a collapsed row hides: the members past the first two of a string-literal union of 4 or more. */
function hiddenUnionMembers(parts: readonly string[]): number {
  const members = parts.filter((_, index) => index % 2 === 0);
  if (members.length <= COLLAPSED_UNION_MEMBERS + 1 || !members.every((member) => STRING_LITERAL_PATTERN.test(member))) return 0;
  return members.length - COLLAPSED_UNION_MEMBERS;
}

/**
 * Type text in the type color; union pipes are muted punctuation. With
 * `collapsed`, a long string-literal union shows its first two members and a
 * muted `+N`; the other members stay in the markup with `data-closed`, which hides them on screen only, so print
 * shows the whole union.
 */
const FieldType = <M>(h: Html.H<M>, value: string | undefined, collapsed = false) => {
  if (!value) return null;
  const parts = splitTypeUnion(value);
  const type = h.span.attr("data-field-token", "type");
  if (parts.length === 1) return type.children(TypeMemberTokens(h, value, !/\s/.test(value)));
  const hidden = collapsed ? hiddenUnionMembers(parts) : 0;
  const shownParts = COLLAPSED_UNION_MEMBERS * 2;
  const nodes: Array<DocNode<M>> = [];
  for (const [index, part] of parts.entries()) {
    const extra = hidden > 0 && index >= shownParts - 1 ? { "data-closed": "", "data-type-extra": "" } : {};
    nodes.push(index % 2 === 0
      ? h.span.attr("data-type-member", "").attrs(extra).children(TypeMemberTokens(h, part))
      : h.span.attr("data-type-sep", "").attrs(extra).children(part));
  }
  if (hidden > 0) {
    nodes.push(
      h.span.attrs({ "data-type-sep": "", "data-type-more-sep": "" }).children(parts[shownParts - 1] ?? ""),
      h.span.attrs({ "data-type-more": "", title: value }).children(
        h.span.attr("aria-hidden", "true").children(`+${hidden}`),
        h.span.attr("data-sr-only", "").children(`and ${hidden} more`),
      ),
    );
  }
  return type.children(nodes);
};

/** The page-wide Descriptions switch: one value for every ledger of every block on the page. */
export type DescriptionsSwitchStore = {
  /** Flips the current value for every ledger on the page. */
  readonly toggle: () => void;
  /** The switch's value now, then each change. */
  readonly changes: Stream.Stream<boolean>;
};

/*
 * The page's switch, held in memory only: it starts off, and a reload resets
 * it. Every block's Subscription reads the same one.
 */
const makeDescriptionsSwitch = (): DescriptionsSwitchStore => {
  let on = false;
  const listeners = new Set<(next: boolean) => void>();
  return {
    toggle: () => {
      on = !on;
      for (const listener of listeners) listener(on);
    },
    changes: Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const listener = (next: boolean) => void Queue.offerUnsafe(queue, next);
          Queue.offerUnsafe(queue, on);
          listeners.add(listener);
          return listener;
        }),
        (listener) => Effect.sync(() => void listeners.delete(listener)),
      )
    ),
  };
};

const pageDescriptionsSwitch = makeDescriptionsSwitch();

/** The Descriptions switch the blocks read and write. A test provides its own. */
export const DescriptionsSwitch = Context.Reference<DescriptionsSwitchStore>("docs-viewer/DescriptionsSwitch", {
  defaultValue: () => pageDescriptionsSwitch,
});

export const ToggleDescriptionsSwitch = Command.make("ToggleDescriptionsSwitch", { args: {} }, () =>
  DescriptionsSwitch.useSync((store) => {
    store.toggle();
    return Component.noop;
  }));

/**
 * A host block's Subscription to the page-wide switch. Its first value comes
 * at once, and only a live tree runs Subscriptions, so a host sets `live` on
 * it: static markup never hears it and keeps its fallback.
 */
export const watchDescriptionsSwitch = <M>(toMessage: (on: boolean) => M) =>
  Subscription.make(
    "DescriptionsSwitch",
    Stream.unwrap(DescriptionsSwitch.useSync((store) => store.changes)).pipe(Stream.map(toMessage)),
  );

/**
 * The block-head switch that shows every field description on the page. A
 * host draws it only in a live tree; static markup keeps its fallback.
 */
export const DescriptionsSwitchButton = <M>(h: Html.H<M>, on: boolean, onClick: M) =>
  h.button
    .attrs({ type: "button", role: "switch", "aria-checked": on ? "true" : "false", "data-descriptions-switch": "" })
    .on("click", onClick)
    .children(
      h.span.attrs({ "data-switch-track": "", "aria-hidden": "true" }),
      h.span.attr("data-switch-label", "").children("Descriptions"),
    );

/** True when any row has a description, so its block head shows the Descriptions switch. */
export function hasDescribedRows(rows: readonly Pick<FieldLedgerRow, "field">[]): boolean {
  return rows.some((row) => Boolean(row.field.description));
}

type DataAttributes = { readonly [Key in `data-${string}`]?: string | undefined };

export type FieldLedgerRow = {
  /** The row's key and its dot-path. */
  path: string;
  field: Field;
  depth: number;
  /** LinkGroup key (or chain) when the row pairs with code lines; omitted rows stay inert. */
  linkKey?: string | readonly string[];
  /** Extra hooks the host puts on the row (data-shape-path, data-param-note, ...). */
  attrs?: DataAttributes | undefined;
};

/**
 * The tree connectors for each row, in document order, the way the file
 * tree and call stack draw them (outline-rows/tree-rows `elbowGuides`):
 * a row is the last child when no later sibling follows before the list
 * climbs out of its parent; each ancestor below the root contributes a pipe
 * (it has later siblings) or a blank, then the row's own tee / end elbow.
 */
export function ledgerGuides(rows: readonly Pick<FieldLedgerRow, "depth">[]): TreeGuide[][] {
  const last = rows.map((row, index) => {
    for (let next = index + 1; next < rows.length; next += 1) {
      if (rows[next]!.depth < row.depth) return true;
      if (rows[next]!.depth === row.depth) return false;
    }
    return true;
  });
  const ancestorsLast: boolean[] = [];
  return rows.map((row, index) => {
    ancestorsLast.length = Math.min(ancestorsLast.length, row.depth);
    const guides = elbowGuides(ancestorsLast, last[index]!);
    ancestorsLast.push(last[index]!);
    return guides;
  });
}

/** Renders a field description's text. A host without one prints the description as plain text. */
type NoteRenderer = <M>(h: Html.H<M>, description: string) => DocView<M>;

/**
 * A field name's content as role-tagged spans. A one-word name is one span in the name color. A name of several words reads
 * as a variant line, such as `kind "command" adds`: the first word keeps the name color, a quoted word takes the
 * string-literal color, and each other word takes the keyword color, as a code theme colors `kind: "command"`.
 */
const FieldNameContent = <M>(h: Html.H<M>, name: string): DocView<M> => {
  const words = name.split(/(\s+)/);
  if (words.length === 1) return MonoBreaks(h, name, { underscore: true });
  const nodes: Array<DocView<M>> = [];
  for (const [index, word] of words.entries()) {
    if (index === 0) nodes.push(MonoBreaks(h, word, { underscore: true }));
    else if (/^\s+$/.test(word)) nodes.push(word);
    else nodes.push(h.span.attr("data-name-tok", STRING_LITERAL_PATTERN.test(word) ? "string" : "keyword").children(MonoBreaks(h, word)));
  }
  return nodes.flat() as Array<DocNode<M>>;
};

/** The name span of a field row: {@link FieldNameContent} in a `data-field-token="name"` span. */
const FieldName = <M>(h: Html.H<M>, name: string) => h.span.attr("data-field-token", "name").children(FieldNameContent(h, name));

const OptionalMark = <M>(h: Html.H<M>) =>
  h.span.attr("data-field-token", "optional").children(
    h.span.attr("aria-hidden", "true").children("?"),
    h.span.attr("data-sr-only", "").children(" (optional)"),
  );

/** What a live ledger reads from its host block and sends to it. */
export type LedgerLive<M> = {
  /** The page-wide Descriptions switch: every described row stays open while it is on. */
  readonly showAll: boolean;
  /** Whether the reader opened this row. */
  readonly isOpen: (path: string) => boolean;
  /** A click on the row anywhere but its open description: it toggles the row (the switch holds every row open). */
  readonly clickedRow: (path: string) => M;
};

type FieldLedgerOptions<M> = {
  /** Each row's note and tooltip id starts with it. Make it with `h.id`. */
  readonly id: string;
  readonly rows: readonly FieldLedgerRow[];
  /** The enclosing LinkGroup's parts; rows with a `linkKey` join it. */
  readonly linkGroup?: LinkGroupParts | null | undefined;
  /** The static fallback: print every description under its type. */
  readonly inlineNotes?: boolean | undefined;
  readonly renderNote?: NoteRenderer | undefined;
  /** Hooks on the ledger element, such as `data-shape-ledger`. */
  readonly attrs?: DataAttributes | undefined;
  /** The host's state in a live tree. Static markup passes none. */
  readonly live?: LedgerLive<M> | undefined;
};

const RowElement = <M>(h: Html.H<M>, row: FieldLedgerRow, linkGroup: LinkGroupParts | null | undefined) =>
  (row.linkKey ? LinkTarget(h, { linkGroup, linkKey: row.linkKey }) : h.div)
    .key(row.path)
    .attrs(row.attrs ?? {})
    .attrs({ "data-field-row": row.path, "data-field-depth": String(row.depth) })
    .style({ "--field-depth": String(row.depth) });

/** Enter / Space on the row toggle stay on the button, so the row's link handler cannot cancel its click. */
const keepToggleKeys = () => undefined;
/** A click inside an open description stays there, so reading it never closes it. */
const keepNoteClick = () => undefined;

const ToggleFieldRow = <M>(
  h: Html.H<M>,
  options: FieldLedgerOptions<M> & { readonly live: LedgerLive<M> },
  row: FieldLedgerRow,
  guides: readonly TreeGuide[],
  noteId: string,
) => {
  const { field } = row;
  const { live, renderNote } = options;
  const described = Boolean(field.description);
  const expanded = described && (live.showAll || live.isOpen(row.path));
  const optional = field.required === false ? OptionalMark(h) : null;
  const name = FieldName(h, field.name);
  // A click anywhere on the row but its open description toggles it. The switch holds every row open, so then it toggles nothing.
  const toggles = described && !live.showAll;
  const element = RowElement(h, row, options.linkGroup).attr("data-field-open", expanded ? "true" : undefined);
  return (toggles ? element.on("click", live.clickedRow(row.path)) : element).children(
    TreeGuides(h, { guides }),
    h.span.attr("data-field-name-cell", "").children(
      described
        ? h.button
          .attrs({ type: "button", "data-field-toggle": "", "aria-expanded": expanded ? "true" : "false", "aria-controls": noteId })
          .on("keydown", keepToggleKeys)
          .children(ChevronRightIcon(h, { "aria-hidden": "true", "data-field-chevron": "" }), name, optional)
        : name,
      described ? null : optional,
    ),
    h.span.attr("data-field-def", "").children(
      FieldType(h, field.type, described && !expanded),
      described
        ? (toggles ? h.span.on("click", keepNoteClick) : h.span)
          .attrs({ "data-field-token": "note", id: noteId, "data-closed": expanded ? undefined : "" })
          .children(renderNote ? renderNote(h, field.description!) : field.description!)
        : null,
    ),
  );
};

const StaticFieldRow = <M>(h: Html.H<M>, options: FieldLedgerOptions<M>, row: FieldLedgerRow, guides: readonly TreeGuide[], tipId: string) => {
  const { field } = row;
  const inline = options.inlineNotes ?? false;
  const optional = field.required === false ? OptionalMark(h) : null;
  return RowElement(h, row, options.linkGroup).children(
    TreeGuides(h, { guides }),
    h.span.attr("data-field-name-cell", "").children(
      field.description && !inline
        ? DescribedName(h, {
          id: tipId,
          name: FieldNameContent(h, field.name),
          tip: field.description,
          nameAttrs: { "data-field-token": "name" },
          tipAttrs: { "data-field-token": "description" },
          children: optional,
        })
        : FieldName(h, field.name),
      field.description && !inline ? null : optional,
    ),
    h.span.attr("data-field-def", "").children(
      FieldType(h, field.type),
      inline && field.description
        ? h.span.attr("data-field-token", "note").children(options.renderNote ? options.renderNote(h, field.description) : field.description)
        : null,
    ),
  );
};

/**
 * A field ledger: one row per field, in document order. A row shows the name
 * and type only. In a live tree, a described row toggles its own description
 * open under its type, and the page-wide Descriptions switch opens them all.
 * Static markup cannot toggle, so it keeps the static fallback: with
 * `inlineNotes` each description prints under its type, otherwise it opens as
 * a tooltip on the name (DescribedName). Print shows every description.
 */
export const FieldLedger = <M>(h: Html.H<M>, options: FieldLedgerOptions<M>) => {
  const { rows, live } = options;
  const guides = ledgerGuides(rows);
  const nodes: Array<DocNode<M>> = [];
  for (const [index, row] of rows.entries()) {
    nodes.push(live
      ? ToggleFieldRow(h, { ...options, live }, row, guides[index]!, `${options.id}-note-${index}`)
      : StaticFieldRow(h, options, row, guides[index]!, `${options.id}-tip-${index}`));
  }
  return h.div
    .attrs(options.attrs ?? {})
    .attrs({ "data-field-ledger": "", "data-field-toggles": live ? "true" : undefined })
    .children(nodes);
};

/**
 * Shared ledger geometry. A row is ONE flex line (never wrapping): a fixed
 * name column, --fl-name-w (24ch of the mono name font by default), a 24px
 * gap, then the type column taking the rest. The column is the same in every
 * ledger on the page, so the type column starts at the same x in every
 * stacked State Shape and Interaction Surface ledger, and a type never moves
 * under its name: it starts in the type column on the name's first line and
 * wraps INSIDE that column. Names wrap inside their column at the `<wbr>`s
 * MonoBreaks puts after `/ . - _ | ,`; the described-name wrapper is an
 * inline-flex so the row's baseline (and the type beside it) stays on the
 * name's first line. Types wrap at spaces and after `/ . - | ,` (never at
 * `_`, so `"funding_change"` stays whole); a lone identifier type also
 * breaks between camel humps (`Noncommercial` / `Topic[]`) when it cannot fit
 * whole, and any run still too long breaks anywhere as a last resort. The
 * row's left padding carries the nesting indent and the name cell is that
 * much narrower, so the indent eats into the column and the type column x
 * never moves. The tree connectors' elbow sits on the name's first line (--tr-row is twice its centre: the cell's top padding plus half the
 * 1.5 line height), not on the row box, so a row's min-height (a theme may
 * set it to 0) or a wrapped type never moves it. Every value is a `--fl-*`
 * local the host sets from its own knobs. The row separator is an inset shadow painted under the
 * cells so the nesting guides run through it; a lit (linked) row keeps the
 * linking engine's rail shadow instead.
 */
export const FIELD_LEDGER_STYLE = DESCRIBED_NAME_STYLE + TREE_GUIDES_CSS + `
[data-field-ledger]{min-width:0;--tr-x0:var(--fl-pad-x);--tr-indent:var(--fl-indent);--tr-guide-x:var(--ds-space-1);--tr-row:calc(2*var(--fl-row-pad) + 1.5*var(--fl-name-size));--tr-guide:var(--fl-guide)}
[data-field-ledger] .docs-tree__guides>i::before{border-left-width:var(--fl-guide-w)}
[data-field-ledger] .docs-tree__guides>i::after{border-top-width:var(--fl-guide-w)}
[data-field-row]:has([data-described]:hover),[data-field-row]:has([data-has-description]:focus-visible){z-index:3}
[data-field-ledger]>[data-field-row]:nth-last-child(-n+2):not(:first-child) [data-description-tip]{top:auto;bottom:calc(100% + var(--ds-space-1-5))}
[data-field-row]{position:relative;display:flex;flex-wrap:nowrap;align-items:baseline;column-gap:var(--ds-space-6);box-sizing:border-box;min-height:var(--fl-row-min-h);padding:var(--fl-row-pad) var(--fl-pad-x) var(--fl-row-pad) calc(var(--fl-pad-x) + var(--field-depth,0)*var(--fl-indent))}
[data-field-row]:not([data-lit]){box-shadow:inset 0 var(--fl-rule-w) 0 0 var(--fl-rule)}
[data-field-ledger]>[data-field-row]:first-child:not([data-lit]){box-shadow:none}
[data-field-row]:focus-visible{outline:var(--ds-border-width-focus) solid var(--docs-focus-ring,#0078df);outline-offset:calc(-1 * var(--ds-border-width-focus))}
[data-field-name-cell]{flex:0 0 calc(var(--fl-name-w) - var(--field-depth,0)*var(--fl-indent));min-width:0;font-family:var(--docs-font-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:var(--fl-name-size);line-height:var(--ds-line-height-ui);overflow-wrap:break-word}
[data-field-name-cell]>[data-described]{display:inline-flex;align-items:baseline}
[data-field-name-cell] [data-has-description]{min-width:0}
[data-field-token="name"]{font-weight:var(--fl-name-weight);color:var(--fl-name)}
[data-field-token="optional"]{margin-left:var(--ds-space-0-5);color:var(--fl-optional)}
[data-field-def]{flex:1 1 0;min-width:0}
[data-field-token="type"]{display:block;font-family:var(--docs-font-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:var(--fl-type-size);line-height:var(--ds-line-height-ui);color:var(--fl-type);overflow-wrap:anywhere;word-break:normal}
[data-field-token="type"] [data-type-sep]{color:var(--fl-muted)}
[data-field-token="note"]{display:block;margin-top:var(--ds-space-0-5);font-family:var(--docs-font-body,var(--font-sans,ui-sans-serif,system-ui,sans-serif));font-size:var(--fl-desc-size,13.5px);line-height:var(--ds-line-height-ui);color:var(--fl-desc,var(--docs-muted,#666562));overflow-wrap:break-word}
[data-field-ledger]:has([data-field-token="note"]){container-type:inline-size}
@container (min-width:600px){[data-field-def]:has(>[data-field-token="note"]:not([data-closed])){display:flex;align-items:baseline;column-gap:var(--ds-space-6)}[data-field-def]>[data-field-token="type"]{flex:0 0 var(--fl-type-w,20ch);min-width:0}[data-field-def]>[data-field-token="note"]{flex:1 1 0;min-width:0;margin-top:0}}
[data-type-tok="string"]{color:var(--fl-type-string,inherit)}
[data-name-tok="string"]{color:var(--fl-type-string,inherit)}
[data-name-tok="keyword"]{color:var(--fl-type-keyword,inherit)}
[data-field-token="name"] [data-name-tok]{font-weight:400}
[data-type-tok="number"]{color:var(--fl-type-number,inherit)}
[data-type-tok="keyword"]{color:var(--fl-type-keyword,inherit)}
[data-type-tok="key"]{color:var(--fl-type-key,inherit)}
[data-type-tok="punct"]{color:var(--fl-type-punct,inherit)}
[data-field-toggle]{position:relative;display:inline-flex;align-items:baseline;max-width:100%;margin:0;padding:0;border:0;border-radius:var(--ds-radius-base);background:none;color:inherit;font:inherit;line-height:inherit;text-align:left;cursor:pointer}
[data-field-toggle]:focus-visible{outline:var(--ds-border-width-focus) solid var(--docs-focus-ring,#0078df);outline-offset:var(--ds-focus-ring-offset)}
[data-field-chevron]{position:absolute;right:calc(100% + var(--ds-space-0-5));top:calc((1lh - var(--ds-space-3)) / 2);width:var(--ds-space-3);height:var(--ds-space-3);color:var(--fl-muted);transition:opacity 120ms var(--ds-motion-easing-standard),rotate 120ms var(--ds-motion-easing-standard)}
[data-field-ledger] [data-field-toggle]>svg[data-field-chevron]{opacity:0}
[data-field-ledger] [data-field-row]:is(:hover,[data-field-open]) [data-field-toggle]>svg[data-field-chevron],[data-field-ledger] [data-field-toggle]:focus-visible>svg[data-field-chevron]{opacity:1}
[data-field-open] [data-field-chevron]{rotate:90deg}
[data-field-toggles] [data-field-row]:has([data-field-toggle]){cursor:pointer}
[data-field-token="type"] [data-type-more]{color:var(--fl-muted)}
[data-descriptions-switch]{display:inline-flex;flex:none;align-items:center;gap:0;margin:0;padding:var(--ds-space-0-5) var(--ds-space-1);transition:gap 320ms var(--ds-motion-easing-standard),padding 320ms var(--ds-motion-easing-standard);border:0;border-radius:var(--ds-radius-pill);background:none;font-family:var(--docs-font-body,var(--font-sans,ui-sans-serif,system-ui,sans-serif));font-size:var(--ds-font-size-ui-xs);line-height:1.4;color:var(--docs-muted,#666562);cursor:pointer}
[data-descriptions-switch]:hover,[data-descriptions-switch][aria-checked="true"]{color:var(--docs-ink,#1f1f1f)}
[data-switch-label]{display:inline-block;max-width:0;overflow:hidden;white-space:nowrap;opacity:0;transition:max-width 320ms var(--ds-motion-easing-standard),opacity 260ms var(--ds-motion-easing-standard)}
[data-descriptions-switch]:hover,[data-descriptions-switch]:focus-visible{gap:var(--ds-space-1-5);padding-right:var(--ds-space-2)}
[data-descriptions-switch]:hover [data-switch-label],[data-descriptions-switch]:focus-visible [data-switch-label]{max-width:12ch;opacity:1}
[data-descriptions-switch]:focus-visible{outline:var(--ds-border-width-focus) solid var(--docs-focus-ring,#0078df);outline-offset:var(--ds-focus-ring-offset)}
[data-switch-track]{position:relative;width:22px;height:var(--ds-space-3);border-radius:var(--ds-radius-pill);background:var(--docs-rule,#e6e5e3)}
[data-switch-track]::after{content:"";position:absolute;left:2px;top:2px;width:8px;height:8px;border-radius:50%;background:var(--docs-muted,#666562);transition:left 120ms var(--ds-motion-easing-standard)}
[data-descriptions-switch][aria-checked="true"] [data-switch-track]{background:color-mix(in srgb,var(--docs-accent,#0078df) 35%,transparent)}
[data-descriptions-switch][aria-checked="true"] [data-switch-track]::after{left:12px;background:var(--docs-accent,#0078df)}
@media (prefers-reduced-motion:reduce){[data-field-chevron],[data-switch-track]::after,[data-switch-label],[data-descriptions-switch]{transition:none}}
@media not print{[data-field-token="note"][data-closed],[data-field-token="type"] [data-type-extra][data-closed]{display:none}}
@media print{[data-type-more],[data-type-more-sep],[data-field-chevron],[data-descriptions-switch]{display:none}}
[data-sr-only]{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
`;
