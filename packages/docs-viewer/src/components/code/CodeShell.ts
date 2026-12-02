import { Mount } from "@effect/ui";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { BracketsIcon, CodeXmlIcon } from "../../effect-ui/icons";
import type { DocNode, ViewAttrs } from "../../effect-ui/view";
import { CODE_BLOCK_CLASSES } from "../../render/block-classes";
import { cn } from "../../ui/cn";
import { type LinkGroupParts, RangeChip, linkTarget } from "../linked-panels";
import type { AnnotationLineRun, CodeAnnotation } from "./annotations";
import {
  CODE_ANNOTATION_ROW_CLASSES,
  CODE_ANNOTATION_ROW_LIT_CLASSES,
  CODE_BODY_GRID_CLASSES,
  CODE_CONTENT_WRAPPER_CLASSES,
  CODE_FRAME_IN_LAYOUT_CLASSES,
  CODE_GUTTER_CLASSES,
  CODE_GUTTER_LINE_ANNOTATED_CLASSES,
  CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES,
  CODE_GUTTER_LINE_CLASSES,
  CODE_GUTTER_MARK_END_CLASSES,
  CODE_GUTTER_MARK_START_CLASSES,
  CODE_HEADER_CLASSES,
  CODE_LANG_LABEL_CLASSES,
  CODE_LAYOUT_CLASSES,
  CODE_LINE_HEIGHT_PX,
  CODE_NOTES_ASIDE_CLASSES,
  CODE_NOTE_BODY_CLASSES,
  CODE_NOTE_CHIP_CLASSES,
  CODE_NOTE_CODE_CLASSES,
  CODE_NOTE_CLASSES,
  CODE_NOTE_HEAD_CLASSES,
  CODE_NOTE_LABEL_CLASSES,
  CODE_NOTE_LIT_CLASSES,
  CODE_SCROLL_BODY_CLASSES,
  CODE_TILE_CLASSES,
  CODE_TILE_ICON_CLASSES,
  CODE_ZEBRA_LAYER_CLASSES,
} from "./classes";
import { CodeCopyButton } from "./CodeCopyButton";

/**
 * Presentational shell shared by the code surfaces: the dark panel frame
 * (header strip with the family tile, quiet language label or picker slot
 * and copy button; horizontal-scroll body holding the zebra layer,
 * annotation row overlays, sticky per-line gutter, and the caller's code
 * cell) plus, when annotations exist, the notes column inside it. The EDIT
 * surface (editor-node-view.ts) renders through CodeShell. The annotated
 * READ surface (CodeAnnotations.ts) keeps its per-line click grid but reuses
 * CodeBlockHeader / CodeNotesLayout / CodeNotesBody / CodeNotesAside and the
 * same class constants.
 *
 * Annotation interaction model: a pair is LIT when its note is hovered
 * (transient, `hoverIndex`) or sticky-clicked (`activeIndex`). The caller
 * owns both; the effective lit pair is hoverIndex ?? activeIndex. At rest
 * annotated ranges show only the quiet gutter mark — the tint, accent
 * numbers and accent chip appear when lit.
 *
 * Layout: without notes the shell renders the bare frame. With notes it
 * renders a size container around the frame, and the frame's body is a
 * code | notes grid: the notes column sits INSIDE the dark panel on a
 * slightly lighter surface (beside the code from 760px block width, under it
 * below that). All furniture is marked contenteditable="false" when
 * `nonEditableFurniture` is set (the ProseMirror DOM observer treats unknown
 * editable children as drift).
 */

/** Which family glyph heads the panel: `</>` for code, `[ ]` for pseudocode. */
export type CodePanelKind = "code" | "pseudocode";

/** The code family tile: a small solid tile in the code family hue with the panel's glyph. */
const CodeFamilyTile = <M>(h: Html.H<M>, kind: CodePanelKind = "code") => {
  const glyph = kind === "pseudocode" ? BracketsIcon : CodeXmlIcon;
  return h.span
    .class(CODE_TILE_CLASSES)
    .attrs({ "aria-hidden": "true", "data-code-tile": kind })
    .children(glyph(h, { class: CODE_TILE_ICON_CLASSES, "stroke-width": "2.25" }));
};

/** Header strip: family tile, quiet language label (or the edit surface's picker slot), copy button right. */
export const CodeBlockHeader = <M>(
  h: Html.H<M>,
  options: {
    readonly languageLabel: string | null;
    readonly languageSelect?: DocNode<M> | undefined;
    /** The text the copy button writes. */
    readonly copyText: string;
    readonly nonEditable?: boolean | undefined;
    readonly kind?: CodePanelKind | undefined;
    /** Keys the copy button, for a parent that draws more than one header. */
    readonly copyKey?: string | undefined;
  },
) =>
  h.div
    .class(CODE_HEADER_CLASSES)
    .attrs({ contenteditable: options.nonEditable ? "false" : undefined, "data-code-header": "true" })
    .children(
      CodeFamilyTile(h, options.kind),
      options.languageSelect ??
        (options.languageLabel
          ? h.span.class(CODE_LANG_LABEL_CLASSES).attr("data-code-lang", "true").children(options.languageLabel)
          : null),
      CodeCopyButton(h, { key: options.copyKey ?? "copy", props: { text: options.copyText } }),
    );

/** A note's code span this short stays on one row, so a chip never splits in two. */
const NOTE_CODE_NOWRAP_CHARS = 32;

/** A note's text with each `backtick span` as inline code, the way the agent view's markdown shows it. */
const NoteText = <M>(h: Html.H<M>, note: string): Array<DocNode<M>> => {
  const parts = note.split(/`([^`\n]+)`/);
  const out: Array<DocNode<M>> = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? "";
    out.push(
      index % 2 === 1
        ? h.code.class(cn(CODE_NOTE_CODE_CLASSES, part.length <= NOTE_CODE_NOWRAP_CHARS && "whitespace-nowrap")).children(part)
        : part,
    );
  }
  return out;
};

/**
 * One note, stacked: the head row holds its `L3–5` range chip and the bold
 * title (when present); the note text sits on its own lines below. The
 * whole note is the control (a button). Inside a LinkGroup (annotated READ
 * surface) it is a link target keyed by the annotation's `lines` key — hover
 * / focus lights the pair, click or Enter pins it; without one (edit
 * surface) the target is inert and the callbacks (data-active/data-lit,
 * onNoteClick/onNoteHover) drive. Lit: the note takes the line tint, its
 * body steps up to the panel ink and the chip takes the link color.
 */
export const CodeNoteRow = <M>(
  h: Html.H<M>,
  options: {
    readonly annotation: CodeAnnotation;
    readonly index: number;
    readonly isActive: boolean;
    readonly isLit: boolean;
    readonly linkGroup?: LinkGroupParts | null | undefined;
    readonly onNoteClick?: ((index: number) => M) | undefined;
    readonly onNoteHover?: ((index: number | null) => M) | undefined;
  },
) => {
  const { annotation, index, onNoteClick, onNoteHover } = options;
  const link = linkTarget(options.linkGroup, annotation.lines);
  const lit = options.isLit || link.lit;
  let note = h.button
    .attrs({
      type: "button",
      title: `Lines ${annotation.lines}`,
      "data-annotation-note": String(index),
      "data-active": options.isActive ? "true" : undefined,
      "data-lit": lit ? "true" : undefined,
    })
    .class(cn(CODE_NOTE_CLASSES, lit && CODE_NOTE_LIT_CLASSES));
  if (onNoteClick) note = note.on("click", onNoteClick(index));
  if (onNoteHover) note = note.on("pointerenter", onNoteHover(index)).on("pointerleave", onNoteHover(null));
  return link.target(note).children(
    h.span.class(CODE_NOTE_HEAD_CLASSES).attr("data-note-head", "true").children(
      RangeChip(h, { lines: annotation.lines, lit, class: CODE_NOTE_CHIP_CLASSES }),
      annotation.label && h.span.class(CODE_NOTE_LABEL_CLASSES).attr("data-note-title", "true").children(`${annotation.label} `),
    ),
    h.span.class(CODE_NOTE_BODY_CLASSES).attr("data-note-body", "true").children(NoteText(h, annotation.note)),
  );
};

/**
 * The notes column inside the panel (under the code in a narrow block), on a
 * slightly lighter surface behind the panel hairline — no header, no
 * dividers between notes. Pairing: inside a LinkGroup the shared engine
 * lights/pins by the annotation's lines key; otherwise hovering lights via
 * onNoteHover and clicking sticky-toggles via onNoteClick (edit surface).
 */
export const CodeNotesAside = <M>(
  h: Html.H<M>,
  options: {
    readonly annotations: ReadonlyArray<CodeAnnotation>;
    /** Sticky-clicked pair (drives data-active). Callers inside a LinkGroup leave it null — the engine drives there. */
    readonly activeIndex?: number | null | undefined;
    /** Effective lit pair (hover ?? sticky). Defaults to activeIndex. */
    readonly litIndex?: number | null | undefined;
    readonly linkGroup?: LinkGroupParts | null | undefined;
    readonly onNoteClick?: ((index: number) => M) | undefined;
    readonly onNoteHover?: ((index: number | null) => M) | undefined;
    readonly nonEditable?: boolean | undefined;
  },
) => {
  const activeIndex = options.activeIndex ?? null;
  const lit = options.litIndex === undefined ? activeIndex : options.litIndex;
  return h.aside
    .attrs({
      "aria-label": "Code notes",
      contenteditable: options.nonEditable ? "false" : undefined,
      "data-code-notes": "true",
    })
    .class(cn(CODE_NOTES_ASIDE_CLASSES, options.nonEditable && "select-none whitespace-normal"))
    .children(
      options.annotations.map((annotation, index) =>
        CodeNoteRow(h, {
          annotation,
          index,
          isActive: activeIndex === index,
          isLit: lit === index,
          linkGroup: options.linkGroup,
          onNoteClick: options.onNoteClick,
          onNoteHover: options.onNoteHover,
        }).key(`${index}:${annotation.lines}-${annotation.label ?? annotation.note}`)
      ),
    );
};

/**
 * The block layout around a panel that has notes: a size container (the
 * notes breakpoint follows the block's own width) holding the panel frame.
 * Without notes, callers render the panel bare. Chain the frame as its child.
 */
export const CodeNotesLayout = <M>(h: Html.H<M>) => h.div.class(CODE_LAYOUT_CLASSES).attr("data-code-layout", "true");

/** The panel body under the header strip when notes exist: the code | notes grid. Chain its children. */
export const CodeNotesBody = <M>(h: Html.H<M>) => h.div.class(CODE_BODY_GRID_CLASSES).attr("data-code-body", "true");

/**
 * Scrolls the code body to the first line of the active pair whenever the
 * active pair changes to a new one (a sticky click, not a hover). The line
 * height is the themed --docs-code-line-height on the body, else the default.
 */
const ScrollToActiveRun = Mount.makeStream(
  "ScrollToActiveRun",
  { args: { activeIndex: Schema.NullOr(Schema.Number), firstLine: Schema.NullOr(Schema.Number) } },
  (body: HTMLElement, args, changes) =>
    Stream.callback<never>(() => {
      let active = args.activeIndex;
      const scroll = (firstLine: number | null) => {
        if (firstLine === null) return;
        const parsed = Number.parseFloat(getComputedStyle(body).getPropertyValue("--docs-code-line-height"));
        const lineHeight = Number.isFinite(parsed) && parsed > 0 ? parsed : CODE_LINE_HEIGHT_PX;
        body.scrollTop = Math.max(0, (firstLine - 1) * lineHeight - 8);
      };
      if (active !== null) scroll(args.firstLine);
      return Effect.forkScoped(
        Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.activeIndex === active) return;
            active = next.activeIndex;
            if (active !== null) scroll(next.firstLine);
          })),
      );
    }),
);

export const CodeShell = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: {
    /** Resolved display language (highlight.ts resolveDisplayLanguage) — null hides the label. */
    readonly languageLabel: string | null;
    /** Edit surface: replaces the static label with the language picker. */
    readonly languageSelect?: DocNode<M> | undefined;
    /** The text the copy button writes — the surface's WYSIWYG source. */
    readonly copyText: string;
    readonly lineCount: number;
    readonly annotations?: ReadonlyArray<CodeAnnotation> | null | undefined;
    readonly annotationRuns?: ReadonlyArray<AnnotationLineRun> | undefined;
    /** Sticky-clicked pair. */
    readonly activeIndex?: number | null | undefined;
    /** Transient hovered pair: lights without sticking. */
    readonly hoverIndex?: number | null | undefined;
    readonly onNoteClick?: ((index: number) => M) | undefined;
    readonly onNoteHover?: ((index: number | null) => M) | undefined;
    /** Edit surface: mark all furniture contenteditable="false" for the PM DOM observer. */
    readonly nonEditableFurniture?: boolean | undefined;
    /** Extra classes on the panel frame. */
    readonly frameClass?: string | undefined;
    /** Extra attributes on the panel frame (e.g. data-language). */
    readonly frameAttributes?: ViewAttrs | undefined;
    /** The code cell — the content wrapper grid's second column (a <pre>). */
    readonly children: C;
  },
) => {
  const runs = options.annotationRuns ?? [];
  const annotations = options.annotations ?? [];
  const hasNotes = annotations.length > 0;
  const activeIndex = options.activeIndex ?? null;
  const litIndex = options.hoverIndex ?? activeIndex;
  const furniture = options.nonEditableFurniture ? "false" : undefined;

  /** First run's line owner per line — annotated gutter styling. */
  const lineOwner = new Map<number, number>();
  for (const run of runs) {
    for (let line = run.start; line < run.start + run.length; line += 1) {
      if (!lineOwner.has(line)) lineOwner.set(line, run.annotationIndex);
    }
  }
  const activeRun = activeIndex === null ? undefined : runs.find((run) => run.annotationIndex === activeIndex);

  const gutterLines: Array<DocNode<M>> = [];
  for (let line = 1; line <= options.lineCount; line += 1) {
    const owner = lineOwner.get(line);
    const isAnnotated = owner !== undefined;
    const runStart = isAnnotated && lineOwner.get(line - 1) !== owner;
    const runEnd = isAnnotated && lineOwner.get(line + 1) !== owner;
    gutterLines.push(
      h.div
        .key(String(line))
        .attrs({ "data-code-gutter-line": String(line), "data-annotated": isAnnotated ? "true" : undefined })
        .class(
          cn(
            "relative",
            CODE_GUTTER_LINE_CLASSES,
            isAnnotated && CODE_GUTTER_LINE_ANNOTATED_CLASSES,
            runStart && CODE_GUTTER_MARK_START_CLASSES,
            runEnd && CODE_GUTTER_MARK_END_CLASSES,
            isAnnotated && owner === litIndex && CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES,
          ),
        )
        .children(String(line)),
    );
  }

  const scrollBody = h.div
    .class(CODE_SCROLL_BODY_CLASSES)
    .attr("data-code-scroll", "true")
    .onMount(ScrollToActiveRun({ activeIndex, firstLine: activeRun?.start ?? null }))
    .children(
      h.div.class(CODE_CONTENT_WRAPPER_CLASSES).attr("data-code-content", "true").children(
        // Z-order: zebra < annotation rows < gutter (z-10) / code text (positioned, later in DOM).
        h.div.key("zebra").class(CODE_ZEBRA_LAYER_CLASSES).attrs({ "data-code-zebra": "true", contenteditable: furniture }),
        runs.map((run, runIndex) => {
          const isLit = litIndex === run.annotationIndex;
          return h.div
            .key(`run-${runIndex}`)
            .attrs({
              "data-code-annotation-row": String(run.annotationIndex),
              "data-active": activeIndex === run.annotationIndex ? "true" : undefined,
              "data-lit": isLit ? "true" : undefined,
              // The run as unitless vars; CODE_ANNOTATION_ROW_CLASSES
              // multiplies them by the line-height token, so the overlay
              // tracks the knob with the rows and the zebra.
              style: `--docs-code-row-start:${run.start - 1};--docs-code-row-span:${run.length}`,
              contenteditable: furniture,
            })
            .class(cn(CODE_ANNOTATION_ROW_CLASSES, isLit && CODE_ANNOTATION_ROW_LIT_CLASSES));
        }),
        h.div
          .key("gutter")
          .class(CODE_GUTTER_CLASSES)
          .attrs({ "data-code-gutter": "true", contenteditable: furniture })
          .children(gutterLines),
        options.children,
      ),
    );

  const frame = h.div
    .attrs(options.frameAttributes ?? {})
    .class(cn("group/code", CODE_BLOCK_CLASSES, hasNotes && CODE_FRAME_IN_LAYOUT_CLASSES, options.frameClass))
    .attr("data-code-surface", "true")
    .children(
      CodeBlockHeader(h, {
        languageLabel: options.languageLabel,
        languageSelect: options.languageSelect,
        copyText: options.copyText,
        nonEditable: options.nonEditableFurniture,
      }),
      hasNotes
        ? CodeNotesBody(h).children(
          scrollBody,
          CodeNotesAside(h, {
            annotations,
            activeIndex,
            litIndex,
            onNoteClick: options.onNoteClick,
            onNoteHover: options.onNoteHover,
            nonEditable: options.nonEditableFurniture,
          }),
        )
        : scrollBody,
    );

  return hasNotes ? CodeNotesLayout(h).children(frame) : frame;
};
