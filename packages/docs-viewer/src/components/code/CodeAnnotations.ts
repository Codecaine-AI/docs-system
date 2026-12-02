import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import type { DocNode } from "../../effect-ui/view";
import { CODE_BLOCK_CLASSES } from "../../render/block-classes";
import { cn } from "../../ui/cn";
import { LinkGroup, type LinkGroupParts, linkTarget } from "../linked-panels";
import { CodeAnnotation, expandLineRange } from "./annotations";
import {
  CODE_ANNOTATED_PRE_CLASSES,
  CODE_FRAME_IN_LAYOUT_CLASSES,
  CODE_GUTTER_CLASSES,
  CODE_GUTTER_LINE_ANNOTATED_CLASSES,
  CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES,
  CODE_GUTTER_LINE_CLASSES,
  CODE_GUTTER_MARK_END_CLASSES,
  CODE_GUTTER_MARK_START_CLASSES,
  CODE_GUTTER_WRAP_CLASSES,
  CODE_INLINE_NOTE_CLASSES,
  CODE_INLINE_NOTE_ROW_CLASSES,
  CODE_LINE_ROW_CLASSES,
  CODE_LINE_ROW_LINKABLE_CLASSES,
  CODE_LINE_ROW_LIT_CLASSES,
  CODE_LINE_ROW_ZEBRA_CLASSES,
  CODE_LINE_TEXT_CELL_CLASSES,
} from "./classes";
import { CodeBlockHeader, CodeNoteRow, CodeNotesAside, CodeNotesBody, CodeNotesLayout } from "./CodeShell";
import { highlightCode, prettyPrintIfJson, resolveDisplayLanguage } from "./highlight";
import { MarkupNodes } from "./markup-nodes";
import { withWrapPoints } from "./wrap-points";

/** Where a read block's notes sit: in a column beside the code, or each under the last line it explains. */
const NotePlacement = Schema.Literals(["beside", "inline"]);
type NotePlacement = typeof NotePlacement.Type;

/** The narrowest block that holds the notes column beside the code (the CODE_BODY_GRID_CLASSES breakpoint). */
const NOTES_BESIDE_MIN_PX = 760;

/** Before layout (static markup), a listing whose widest line is at most this many columns keeps its notes beside it. */
const NOTES_BESIDE_MAX_COLUMNS = 60;

/** The furniture beside the code column when the notes sit beside it, as a CSS length. */
const NOTES_FURNITURE =
  "calc(var(--docs-code-notes-width,280px) + var(--docs-code-gutter-width,40px) + 2 * var(--docs-code-pad-x,12px) + 2px)";

/** The widest line of `code` in columns, with a tab counted to the next stop of 4. */
function widestColumns(code: string): number {
  let widest = 0;
  for (const line of code.split("\n")) {
    let columns = 0;
    for (const char of line) columns = char === "\t" ? columns + 4 - (columns % 4) : columns + 1;
    widest = Math.max(widest, columns);
  }
  return widest;
}

/** What a listing derives from its code and language. Highlighting is the costly part, so it is kept per listing. */
type Listing = {
  readonly displayCode: string;
  /** One hljs-highlighted HTML string per line (count matches split("\n")), with break points for a wrapping line. */
  readonly lines: ReadonlyArray<string>;
  /** Leading whitespace of each displayed line, in ch (a tab counts 4, the page tab-size). */
  readonly indents: ReadonlyArray<number>;
  /** Each line with its tabs as 4 spaces: a tab paints as 4 spaces at most, so the measured width never comes out short. */
  readonly lineTexts: ReadonlyArray<string>;
  readonly columns: number;
  readonly languageLabel: string | null;
};

const LISTINGS_KEPT = 64;
const listings = new Map<string, Listing>();

/**
 * JSON pretty-print happens BEFORE line-splitting, so annotation `lines`
 * ranges refer to the pretty-printed (displayed) form. Authors of JSON
 * examples should write pretty multi-line text in the block so their ranges
 * are stable against this transform — it is a display-only safety net that
 * rescues one-liner JSON, not something to author against.
 */
const listingOf = (code: string, language: string | undefined): Listing => {
  const key = `${language ?? ""}\u0000${code}`;
  const known = listings.get(key);
  if (known !== undefined) return known;
  const displayCode = prettyPrintIfJson(code, language);
  const raw = displayCode.split("\n");
  const listing: Listing = {
    displayCode,
    lines: highlightCode(displayCode, language).map(withWrapPoints),
    indents: raw.map((line) => [...(/^[ \t]*/.exec(line)?.[0] ?? "")].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0)),
    lineTexts: raw.map((line) => line.replaceAll("\t", "    ")),
    columns: widestColumns(displayCode),
    languageLabel: resolveDisplayLanguage(displayCode, language),
  };
  if (listings.size >= LISTINGS_KEPT) listings.delete(listings.keys().next().value ?? "");
  listings.set(key, listing);
  return listing;
};

/**
 * Chooses where the notes of a read code block sit, once it has laid out and
 * again when its width changes or its lines change. The notes sit beside the
 * code only when the block is at least NOTES_BESIDE_MIN_PX wide and its widest
 * line, measured as the code font paints it (so wide CJK characters count as
 * wide), fits the code column left beside them. Otherwise each note sits under
 * the last line it explains, so a reader never matches a note to lines a screen
 * away. Beside the code, each note starts level with the first line it
 * explains, or just under the note above it.
 */
const PlaceNotes = Mount.makeStream(
  "PlaceNotes",
  {
    args: {
      lineTexts: Schema.Array(Schema.String),
      firstLines: Schema.Array(Schema.Number),
      placement: NotePlacement,
      /** The code and the notes: the notes align again when either changes. */
      content: Schema.String,
    },
  },
  (section: HTMLElement, args, changes) =>
    Stream.callback<NotePlacement>((queue) => {
      /** The px width of `texts` set in `host`'s font with spaces kept, the widest one, or of a CSS length expression with no text. */
      const resolvedWidth = (host: HTMLElement, expression: string, texts: ReadonlyArray<string> = []): number => {
        const probe = document.createElement("span");
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;${texts.length ? "" : `width:${expression};`}`;
        host.appendChild(probe);
        let width = texts.length ? 0 : probe.getBoundingClientRect().width;
        for (const text of texts) {
          probe.textContent = text;
          width = Math.max(width, probe.getBoundingClientRect().width);
        }
        probe.remove();
        return width;
      };
      let current = args;
      const decide = () => {
        // Moving the notes re-renders the listing, so read the current <pre> on each run, never a detached one.
        const pre = section.querySelector<HTMLElement>("pre");
        if (!pre) return;
        const width = section.getBoundingClientRect().width;
        const furniture = resolvedWidth(section, NOTES_FURNITURE);
        const fits = width >= NOTES_BESIDE_MIN_PX && resolvedWidth(pre, "", current.lineTexts) <= width - furniture;
        Queue.offerUnsafe(queue, fits ? "beside" : "inline");
      };
      const align = () => {
        const aside = section.querySelector<HTMLElement>("[data-code-notes]");
        const pre = section.querySelector<HTMLElement>("pre");
        if (current.placement !== "beside" || !aside || !pre) return;
        // Read the notes on each run: a note element is replaced when its text changes.
        const notes = Array.from(aside.children) as Array<HTMLElement>;
        for (const note of notes) note.style.marginTop = "";
        if (aside.getBoundingClientRect().top >= pre.getBoundingClientRect().bottom - 1) return;
        const rows = Array.from(pre.querySelectorAll<HTMLElement>("[data-code-line]"));
        notes.forEach((note, index) => {
          const line = rows[(current.firstLines[index] ?? 1) - 1];
          if (!line) return;
          const lift = line.getBoundingClientRect().top - note.getBoundingClientRect().top;
          if (lift > 0.5) note.style.marginTop = `${lift}px`;
        });
      };
      return Effect.acquireRelease(
        Effect.sync(() => {
          decide();
          align();
          if (typeof ResizeObserver === "undefined") return undefined;
          let width = section.getBoundingClientRect().width;
          const observer = new ResizeObserver(() => {
            const next = section.getBoundingClientRect().width;
            if (Math.abs(next - width) < 0.5) return;
            width = next;
            decide();
          });
          observer.observe(section);
          return observer;
        }),
        (observer) => Effect.sync(() => observer?.disconnect()),
      ).pipe(
        Effect.andThen(
          Effect.forkScoped(
            Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                const previous = current;
                current = next;
                if (next.lineTexts !== previous.lineTexts) decide();
                align();
              })),
          ),
        ),
      );
    }),
);

/**
 * One code line on the annotated READ surface. Lines covered by an
 * annotation join the block's LinkGroup keyed by the owning annotation's
 * `lines` key: hover, focus, or pin tints the row (the sticky gutter cell
 * layers the same tint), turns its number and gutter mark to the accent, and
 * keyboard focus draws the focus ring. At rest annotated lines keep only the
 * quiet gutter mark. The zebra stripe on even lines is transparent by
 * default; a lit tint replaces it via cn().
 */
const AnnotatedCodeLine = <M>(
  h: Html.H<M>,
  options: {
    readonly lineNumber: number;
    /** Leading whitespace width of the raw line, in ch: a wrapped continuation hangs 2ch past it. */
    readonly indent: number;
    /** The line's nodes: hljs token spans over the text, or the plain text. */
    readonly content: ReadonlyArray<DocNode<M>>;
    /** The owning annotation's `lines` key, or null for plain lines. */
    readonly linkKey: string | null;
    readonly linkGroup: LinkGroupParts | null;
    /** First / last line of its annotated run: the gutter mark insets there. */
    readonly runStart: boolean;
    readonly runEnd: boolean;
  },
) => {
  const { lineNumber, linkKey } = options;
  const link = linkTarget(options.linkGroup, linkKey);
  const annotated = linkKey !== null;
  return link.target(
    h.div
      .attrs({ "data-code-line": String(lineNumber), "data-annotated": annotated ? "true" : undefined })
      .class(
        cn(
          CODE_LINE_ROW_CLASSES,
          lineNumber % 2 === 0 && CODE_LINE_ROW_ZEBRA_CLASSES,
          annotated && CODE_LINE_ROW_LINKABLE_CLASSES,
          link.lit && CODE_LINE_ROW_LIT_CLASSES,
        ),
      )
      .children(
        h.span
          .attr("data-code-gutter-wrap", "true")
          .class(
            cn(
              CODE_GUTTER_CLASSES,
              CODE_GUTTER_LINE_CLASSES,
              // A wrapped line grows the row: the gutter cell (and its mark) grows with it.
              "h-auto",
              CODE_GUTTER_WRAP_CLASSES,
              annotated && CODE_GUTTER_LINE_ANNOTATED_CLASSES,
              annotated && options.runStart && CODE_GUTTER_MARK_START_CLASSES,
              annotated && options.runEnd && CODE_GUTTER_MARK_END_CLASSES,
              link.lit && CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES,
            ),
          )
          .children(String(lineNumber)),
        h.code
          .class(CODE_LINE_TEXT_CELL_CLASSES)
          .attr("style", `--docs-code-hang:${options.indent + 2}ch`)
          .children(options.content),
      ),
  );
};

export const AnnotatedCodeBlockProps = Schema.Struct({
  id: Schema.String,
  language: Schema.optionalKey(Schema.String),
  code: Schema.String,
  annotations: Schema.Array(CodeAnnotation),
});
export type AnnotatedCodeBlockProps = typeof AnnotatedCodeBlockProps.Type;

const AnnotatedCodeBlockModel = Schema.Struct({ placement: NotePlacement });

export const AnnotatedCodeBlockMessage = UiSchema.TaggedEnum({
  MeasuredNotePlacement: { placement: NotePlacement },
});

const AnnotatedCodeBlockDef = Html.component({
  name: "AnnotatedCodeBlock",
  props: AnnotatedCodeBlockProps,
  model: AnnotatedCodeBlockModel,
  message: AnnotatedCodeBlockMessage,
});

/**
 * The READ code block, with or without notes (the edit surface renders
 * through CodeShell). Long lines wrap per line here, so a plain block never
 * scrolls sideways either; with no notes it drops the notes column. The dark
 * panel shares the code frame's furniture — header strip, line height,
 * gutter — via the constants in classes.ts, but keeps its own per-line grid
 * so every annotated line stays a link target. The notes are a column
 * INSIDE the panel, on a slightly lighter surface beside the code, each level
 * with its first line (under the code in a narrow block, or when a line
 * would wrap beside them: see PlaceNotes).
 *
 * Pairing runs on the shared LinkGroup engine (ONE group per block; key =
 * the annotation's `lines` key): hovering or focusing a note or an annotated
 * line lights the annotation's FULL extent — the line tint, accent numbers
 * and marks, and the note's accent chip. Clicking (or Enter/Space) pins the
 * pair — the pin survives hover-out — and Escape clears it. Overlapping
 * annotations resolve each line to the EARLIEST covering note, matching
 * annotationLineRuns.
 */
export const AnnotatedCodeBlock = AnnotatedCodeBlockDef.make({
  init: ($) => ({
    placement: listingOf($.props.code, $.props.language).columns <= NOTES_BESIDE_MAX_COLUMNS ? "beside" : "inline",
  }),
  update: {
    MeasuredNotePlacement: ($, { placement }) => (placement === $.model.placement ? $.model : $.evolve({ placement })),
  },
  view: (h, model) => {
    const { id, language, code, annotations } = h.props;
    const listing = listingOf(code, language);
    const { displayCode, lines } = listing;
    const lineCount = lines.length;
    const hasNotes = annotations.length > 0;

    /** First annotation covering each line — overlaps resolve to the earliest note. */
    const lineOwner = new Map<number, number>();
    /** Inline placement: the notes under each line, in note order. A note whose range covers no line sits under the last line, so no note is lost. */
    const notesAfter = new Map<number, Array<number>>();
    const firstLines: Array<number> = [];
    annotations.forEach((annotation, index) => {
      const covered = expandLineRange(annotation.lines, lineCount);
      for (const line of covered) if (!lineOwner.has(line)) lineOwner.set(line, index);
      firstLines.push(Math.min(...covered, lineCount));
      const last = covered.size > 0 ? Math.max(...covered) : lineCount;
      notesAfter.set(last, [...(notesAfter.get(last) ?? []), index]);
    });
    const inline = hasNotes && model.placement === "inline";
    // Each line's nodes, built once per render: a hover re-runs only the group's view.
    const contents: Array<Array<DocNode<M>>> = [];
    for (const line of lines) contents.push(MarkupNodes(h, line || " "));

    const listingView = (linkGroup: LinkGroupParts | null) => {
      const rows: Array<DocNode<M>> = [];
      for (let index = 0; index < lineCount; index += 1) {
        const lineNumber = index + 1;
        const owner = lineOwner.get(lineNumber);
        const notes = inline ? notesAfter.get(lineNumber) : undefined;
        rows.push(
          AnnotatedCodeLine(h, {
            lineNumber,
            content: contents[index] ?? [],
            indent: listing.indents[index] ?? 0,
            linkKey: owner === undefined ? null : (annotations[owner]?.lines ?? null),
            linkGroup,
            runStart: lineOwner.get(lineNumber - 1) !== owner,
            runEnd: lineOwner.get(lineNumber + 1) !== owner || notes !== undefined,
          }).key(`line-${index}`),
        );
        if (notes) {
          rows.push(
            h.div.key(`notes-${lineNumber}`).class(CODE_INLINE_NOTE_ROW_CLASSES).attr("data-code-note-row", String(lineNumber)).children(
              h.span.class(cn(CODE_GUTTER_CLASSES, "h-auto")).attr("aria-hidden", "true"),
              h.div.class(CODE_INLINE_NOTE_CLASSES).children(
                notes.map((noteIndex) => {
                  const annotation = annotations[noteIndex];
                  return annotation === undefined
                    ? null
                    : CodeNoteRow(h, { annotation, index: noteIndex, isActive: false, isLit: false, linkGroup }).key(String(noteIndex));
                }),
              ),
            ),
          );
        }
      }
      const pre = h.pre.class(CODE_ANNOTATED_PRE_CLASSES).children(rows);
      return h.div
        .class(cn("group/code", CODE_BLOCK_CLASSES, hasNotes && CODE_FRAME_IN_LAYOUT_CLASSES))
        .attrs({ "data-code-surface": "true", "data-language": language })
        .children(
          CodeBlockHeader(h, { languageLabel: listing.languageLabel, copyText: displayCode }),
          hasNotes && !inline ? CodeNotesBody(h).children(pre, CodeNotesAside(h, { annotations, linkGroup })) : pre,
        );
    };

    if (!hasNotes) return listingView(null);
    return h.section
      .class("not-prose")
      .attr("data-code-annotations", id)
      .onMount(
        PlaceNotes({
          lineTexts: listing.lineTexts,
          firstLines,
          placement: model.placement,
          content: `${displayCode}\u0000${JSON.stringify(annotations)}`,
        }).pipe(Mount.map((placement) => AnnotatedCodeBlockMessage.MeasuredNotePlacement({ placement }))),
      )
      .children(LinkGroup(h, { view: (linkGroup) => CodeNotesLayout(h).children(listingView(linkGroup)) }));
  },
});

type M = typeof AnnotatedCodeBlockMessage.Type;
