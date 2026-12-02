import type { Html } from "@effect/ui/html";
import type { DocNode, DocView } from "../effect-ui/view";
import type { DeltaSpan } from "@codecaine-ai/docs-model/doc-schema";
import {
  DOC_REFERENCE_CLASSES,
  DOC_REFERENCE_LABEL_CLASSES,
  INLINE_CODE_CLASSES,
  INLINE_CODE_KIND_CLASSES,
  LINK_CLASSES,
  SOURCE_REFERENCE_CLASSES,
} from "./block-classes";
import { chipKind } from "../components/typed-chip";
import { WHOLE_CHIP_CLASSES, ChipBreaks, ListChipBreaks } from "../components/mono-breaks";

/**
 * The class string and `data-chip-kind` for one inline code chip holding
 * `text` — shared by every renderer that emits a chip (delta spans here, the
 * markdown renderer's rehype pass), so a chip reads the same everywhere.
 */
export function inlineCodeChipProps(text: string): { className: string; "data-chip-kind": string } {
  const kind = chipKind(text);
  const kindClasses = INLINE_CODE_KIND_CLASSES[kind];
  return {
    className: kindClasses ? `${INLINE_CODE_CLASSES} ${kindClasses}` : INLINE_CODE_CLASSES,
    "data-chip-kind": kind,
  };
}

/**
 * Delta spans -> inline nodes. Marks nest deterministically: reference/link
 * outermost, then bold/italic/strike, code innermost.
 *
 * Lives in its own module (not the read renderer's) so block components that
 * render inline spans OUTSIDE the
 * registry's `ctx.renderText` path — structured-table cells — can import it
 * without creating a DocBlockRenderer -> block-registry -> descriptor ->
 * component -> DocBlockRenderer import cycle.
 *
 * Inline marks are told apart by SHAPE, not color alone: code is a soft
 * neutral chip (its text colored by what it holds), an external link is
 * underlined, a doc reference is a sans link on a dotted underline, and a
 * source reference is a mono link on a hairline rule.
 */
export const DeltaSpans = <M>(
  h: Html.H<M>,
  text: DeltaSpan[] | undefined,
  options?: { wholeChipMaxChars?: number | undefined },
): DocView<M> => {
  if (!text || text.length === 0) return null;
  const spans = text.map((span) => ({ ...span }));
  // Punctuation next to a chip stays on the chip's line (see CHIP_GLUE_BEFORE and CHIP_GLUE_AFTER).
  // In reading order, so punctuation between two chips goes to one of them only.
  const glue = spans.map((span, index) => {
    if (!span.attributes?.code) return null;
    const prev = spans[index - 1];
    const next = spans[index + 1];
    // A reference span prints its label, not its insert, so slicing it would print the label twice. It never glues.
    const plain = (s: DeltaSpan | undefined): s is DeltaSpan => !!s && !s.attributes?.code && !s.attributes?.reference;
    const before = plain(prev) ? CHIP_GLUE_BEFORE.exec(prev.insert)?.[0] ?? "" : "";
    const after = plain(next) ? CHIP_GLUE_AFTER.exec(next.insert)?.[0] ?? "" : "";
    if (before && prev) prev.insert = prev.insert.slice(0, -before.length);
    if (after && next) next.insert = next.insert.slice(after.length);
    return before || after ? { before, after, prev, next } : null;
  });
  // The spans are static inline content, matched by position: text and elements mix, and no span has state.
  const nodes: Array<DocNode<M>> = [];
  for (const [index, span] of spans.entries()) {
    const g = glue[index];
    if (!g) {
      nodes.push(MarkedSpan(h, span, options));
      continue;
    }
    nodes.push(
      h.span
        .attrs({
          "data-chip-glue": "true",
          "data-chip-glue-before": g.before ? "true" : undefined,
          "data-chip-glue-after": g.after ? "true" : undefined,
        })
        .class("whitespace-nowrap")
        .children(
          g.before && g.prev ? MarkedSpan(h, { ...g.prev, insert: g.before }, options) : null,
          MarkedSpan(h, span, options),
          g.after && g.next ? MarkedSpan(h, { ...g.next, insert: g.after }, options) : null,
        ),
    );
  }
  return nodes;
}

/**
 * Punctuation that a chip keeps on its own line. A prose chip is an inline-block that moves whole to the next
 * line (styles/rich-text.css), and a browser may break between an inline-block and the punctuation beside it.
 * The renderers wrap a chip, an opening bracket or quote right before it, and closing punctuation right after
 * it in one nowrap span, so a line never ends with "(" or starts with ". The".
 */
export const CHIP_GLUE_BEFORE = /[(\[{"'\u2018\u201c]+$/;
export const CHIP_GLUE_AFTER = /^[.,;:!?)\]}"'\u2019\u201d]+/;

/** One span with its marks applied, code innermost. */
const MarkedSpan = <M>(
  h: Html.H<M>,
  span: DeltaSpan,
  options?: { wholeChipMaxChars?: number | undefined },
): DocNode<M> => {
  const attrs = span.attributes;
  if (!attrs) return span.insert;
  let node: DocNode<M> = span.insert;
  if (attrs.code) {
    const chip = inlineCodeChipProps(span.insert);
    // A chip up to `wholeChipMaxChars` long breaks on screen only after a `,` or `|` list
    // separator, never at its spaces (structured-table cells, mono-breaks.ts ListChipBreaks).
    // Any other chip renders as pieces, so it never breaks mid-token (mono-breaks.ts ChipBreaks).
    const whole = options?.wholeChipMaxChars !== undefined && span.insert.length <= options.wholeChipMaxChars;
    node = h.code
      .attr("data-chip-kind", chip["data-chip-kind"])
      .class(chip.className, whole && WHOLE_CHIP_CLASSES)
      .children(whole ? ListChipBreaks(h, span.insert) : ChipBreaks(h, span.insert));
  }
  if (attrs.bold) node = h.strong.children(node);
  if (attrs.italic) node = h.em.children(node);
  if (attrs.strike) node = h.del.children(node);
  if (attrs.link) {
    node = h.a.attrs({ href: attrs.link, target: "_blank", rel: "noreferrer" }).class(LINK_CLASSES).children(node);
  } else if (attrs.reference) {
    // Doc/code mention (D27) — inert in the tracer; deep-link
    // navigation arrives with the Plannotator/backlinks work.
    const isSource = attrs.reference.kind === "source";
    const label = attrs.reference.label ?? node;
    node = h.span
      .attrs({
        "data-spectre-ref": "true",
        "data-ref-kind": attrs.reference.kind,
        "data-ref-path": attrs.reference.path,
        "data-ref-symbol": attrs.reference.symbol,
        "data-ref-section": attrs.reference.section,
        title: attrs.reference.path,
      })
      .class(isSource ? SOURCE_REFERENCE_CLASSES : DOC_REFERENCE_CLASSES)
      .children(isSource ? label : h.span.class(DOC_REFERENCE_LABEL_CLASSES).children(label));
  }
  return node;
}
