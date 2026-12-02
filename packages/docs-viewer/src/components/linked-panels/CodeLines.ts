import type { Html } from "@effect/ui/html";
import type { DocView } from "../../effect-ui/view";
import { cn } from "../../ui/cn";
import { type LinkGroupParts, type LinkKey, linkTarget } from "./LinkGroup";
import {
  CODE_LINES_BODY_CLASSES,
  CODE_LINES_FILLER_CLASSES,
  CODE_LINES_FILLER_EVEN_CLASSES,
  CODE_LINES_FILLER_ODD_CLASSES,
  CODE_LINES_FILLER_RULE_CLASSES,
  CODE_LINES_PANEL_CLASSES,
  CODE_LINE_GUTTER_CLASSES,
  CODE_LINE_GUTTER_LIT_CLASSES,
  CODE_LINE_TEXT_CLASSES,
  CODE_LINE_ZEBRA_CLASSES,
  NUMBERED_LINE_CLASSES,
} from "./classes";

/**
 * Line-numbered code panel (system rule R1: line numbers on EVERY code
 * panel; numbering is local — it starts at 1 per panel instance).
 *
 * Per-line divs at EXACTLY the line-height token (--docs-link-line-height,
 * 21px by default; 13px mono text): right-aligned local numbers (12px) in a
 * gutter behind a hairline rule, an even-line zebra that is transparent by
 * default (R4), literal whitespace with horizontal scroll — soft wrap is
 * off. Chain tabindex / role="region" / aria-label on the returned builder
 * to make the pane a keyboard-scrollable region; it then shows the shared
 * focus ring. Lines with a `linkKey` join the group in `linkGroup`: lit lines
 * take the wash + gutter rail, their number turns pin-color bold, and the
 * rail spans the gutter edge (the inset shadow sits on the whole row, gutter
 * included).
 */

export type LinkedCodeLine<M> = {
  /** Rendered line content — plain text or pre-toned spans. */
  content: DocView<M>;
  /** Optional LinkGroup key (or chain, primary first) pairing this line with its prose partners. */
  linkKey?: LinkKey;
};

export const CodeLines = <M>(
  h: Html.H<M>,
  options: {
    readonly lines: ReadonlyArray<LinkedCodeLine<M>>;
    /** The enclosing LinkGroup's parts. Without one, every line is inert. */
    readonly linkGroup?: LinkGroupParts | null | undefined;
    readonly class?: string | undefined;
  },
) => {
  const { lines, linkGroup } = options;
  // Filler bands continue the zebra rhythm past the last line: the first
  // one-line band is line lines.length+1, so its tint follows that parity.
  const nextLineEven = (lines.length + 1) % 2 === 0;
  return h.div
    .attrs({ "data-code-lines": "true", "data-code-surface": "true" })
    .class(cn(CODE_LINES_PANEL_CLASSES, options.class))
    .children(
      h.div.class(CODE_LINES_BODY_CLASSES).children(
        lines.map((line, index) =>
          NumberedLine(h, { number: index + 1, linkKey: line.linkKey, linkGroup, children: line.content }).key(String(index))
        ),
      ),
      // The gutter rule and zebra rhythm run to the panel's bottom edge —
      // a short code column in a tall row must not read as clipped.
      h.div
        .attrs({
          "aria-hidden": "true",
          "data-code-lines-filler": "true",
          "data-filler-parity": nextLineEven ? "even" : "odd",
        })
        .class(cn(CODE_LINES_FILLER_CLASSES, nextLineEven ? CODE_LINES_FILLER_EVEN_CLASSES : CODE_LINES_FILLER_ODD_CLASSES))
        .children(h.span.class(CODE_LINES_FILLER_RULE_CLASSES)),
    );
};

/**
 * One numbered line. `zebra` defaults to even line numbers (R4); a lit
 * row's wash replaces the stripe (cn() keeps the later background). The
 * gutter number flips to pin-color bold while the line is lit.
 */
export const NumberedLine = <M>(
  h: Html.H<M>,
  options: {
    readonly number: number;
    readonly linkKey?: LinkKey;
    readonly linkGroup?: LinkGroupParts | null | undefined;
    readonly zebra?: boolean | undefined;
    readonly class?: string | undefined;
    readonly children?: DocView<M>;
  },
) => {
  const { number } = options;
  const zebra = options.zebra ?? number % 2 === 0;
  const link = linkTarget(options.linkGroup, options.linkKey);
  return link.target(
    h.div
      .attr("data-code-line", String(number))
      .class(cn(NUMBERED_LINE_CLASSES, zebra && CODE_LINE_ZEBRA_CLASSES, link.className, options.class))
      .children(
        h.span
          .attr("data-line-number", "true")
          .class(cn(CODE_LINE_GUTTER_CLASSES, link.lit && CODE_LINE_GUTTER_LIT_CLASSES))
          .children(String(number)),
        h.span.attr("data-line-text", "true").class(CODE_LINE_TEXT_CLASSES).children(options.children),
      ),
  );
};
