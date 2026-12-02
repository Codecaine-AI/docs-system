import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Extension, Node, mergeAttributes, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Effect, Schema, Stream } from "effect";
import { validateSpectreRef, type SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import type { DocsClient, DocsTreeNode } from "../../client";
import { FileTextIcon } from "../../effect-ui/icons";
import {
  DOC_REFERENCE_CLASSES,
  DOC_REFERENCE_LABEL_CLASSES,
  SOURCE_REFERENCE_CLASSES,
} from "../../render/block-classes";
import {
  DOC_REFERENCE_NAVIGATE_EVENT,
  type DocReferenceNavigateDetail,
  type DocReferenceNavigateIntent,
} from "../../peek/peek-state";
import { cleanReferenceSpanMarks, type ReferenceSpanMarks } from "../core/convert";
import { isRecord } from "../core/node-helpers";
import { DocEditorRegistry, liveEditor } from "../editor-registry";
import * as EffectUiNodeView from "../views/effect-ui-node-view";
import { followFloating, menuMiddleware, rangeReference } from "./floating";

/**
 * Inline reference (mention) node — the doc.json `DeltaSpan.attributes.reference`
 * (D27, a `SpectreRef`) represented as its OWN embedded inline PM node, not a
 * text mark. This follows upstream BlockSuite's model (ported from
 * `reference/blocksuite-main/packages/affine/inlines/reference/src/inline-spec.ts`,
 * MPL-2.0 — see `lib/vendor/blocksuite/slash-menu-model.ts` header and NOTICE
 * for the vendoring convention; this file is an independent TypeScript port
 * of the SHAPE only — no Lit, no BlockSuite runtime deps — so it lives here
 * rather than under lib/vendor/blocksuite, matching how `gfx-types.ts` was
 * handled for pure reimplementations there): a reference carries its own
 * display text + full target identity (kind/path/symbol/line/section/label)
 * as node attrs, and renders as an atomic inline chip — because ProseMirror
 * marks can't own text independent of the surrounding run, but a mention
 * needs exactly that (its label is data, not literal document prose).
 *
 * `docReference` is `atom: true`, `inline: true` — a single leaf position in
 * the PM doc. `convert.ts` maps it 1:1 to/from a DeltaSpan whose `insert` is
 * the node's `label` and whose `attributes.reference` is the node's `ref`.
 */
export type DocReferenceAttrs = {
  ref: SpectreRef;
  label: string;
  /** Other span marks the reference span carries (e.g. `code`), kept so a save never drops them. */
  marks: ReferenceSpanMarks | null;
};

function parseMarksPayload(raw: string | null): ReferenceSpanMarks | null {
  if (!raw) return null;
  try {
    return cleanReferenceSpanMarks(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Defensive parse of the JSON-encoded clipboard payload — null for missing,
 * malformed, or non-SpectreRef data, so a corrupted span can never re-enter
 * a doc as a junk reference. Validation is a GATE only: the parsed object is
 * returned as-is (validateSpectreRef's cleaned copy carries explicit
 * `undefined` optional keys, which would make diffToOps's key-counting
 * deepEqual flag every pasted reference as changed).
 */
function parseReferencePayload(raw: string | null): SpectreRef | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return validateSpectreRef(parsed).ok ? (parsed as SpectreRef) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The chip: the reference node's view
// ---------------------------------------------------------------------------

// The node's attrs keep their identity through decode, as the React view read them.
const SpectreRefData = Schema.declare((value: unknown): value is SpectreRef =>
  isRecord(value) && typeof value.kind === "string"
);
const ReferenceSpanMarksData = Schema.declare((value: unknown): value is ReferenceSpanMarks => isRecord(value));

/** The attrs of a `docReference` node, as its chip gets them. */
export const DocReferenceNodeAttrs = Schema.Struct({
  ref: Schema.NullOr(SpectreRefData),
  label: Schema.String,
  marks: Schema.NullOr(ReferenceSpanMarksData),
});
export type DocReferenceNodeAttrs = typeof DocReferenceNodeAttrs.Type;

export const ReferenceChipViewProps = EffectUiNodeView.props(DocReferenceNodeAttrs);
export type ReferenceChipViewProps = typeof ReferenceChipViewProps.Type;

export const ReferenceChipViewModel = Schema.Struct({
  tooltipOpen: Schema.Boolean,
  /** A hover started the tooltip's short delay. */
  tooltipPending: Schema.Boolean,
});
export type ReferenceChipViewModel = typeof ReferenceChipViewModel.Type;

export const ReferenceChipViewMessage = UiSchema.TaggedEnum({
  EnteredChip: {},
  LeftChip: {},
  FocusedChip: {},
  BlurredChip: {},
  CompletedWaitBeforeTooltip: {},
});
export type ReferenceChipViewMessage = typeof ReferenceChipViewMessage.Type;

/** The tooltip's hover delay: fast, so the path shows almost at once without flicker on a pass-over. */
export const WaitBeforeTooltip = Command.make(
  "WaitBeforeTooltip",
  { args: {}, mode: "switch" },
  () => Effect.sleep("50 millis").pipe(Effect.as(ReferenceChipViewMessage.CompletedWaitBeforeTooltip())),
);

const ReferenceRefArg = Schema.NullOr(SpectreRefData);

/**
 * A click on the chip dispatches `DOC_REFERENCE_NAVIGATE_EVENT` on the
 * document with a `DocReferenceNavigateDetail` (see ../../peek/peek-state): a
 * plain click on a doc ref carries intent "peek" (DocPeekPanel opens a
 * read-only side preview), while Cmd/Ctrl-click and source refs (no doc.json
 * to preview) carry intent "navigate" — the host performs full navigation.
 * The click's default and its propagation stop at the chip, so ProseMirror's
 * click handling and the host's document listeners don't fight it.
 */
export const NavigateOnClick = Mount.make(
  "NavigateOnClick",
  { args: { ref: ReferenceRefArg } },
  (node: HTMLElement, args, changes) =>
    Effect.gen(function*() {
      let ref = args.ref;
      const onClick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        const intent: DocReferenceNavigateIntent = event.metaKey || event.ctrlKey || ref?.kind !== "doc" ? "navigate" : "peek";
        node.ownerDocument.dispatchEvent(
          new CustomEvent<DocReferenceNavigateDetail>(DOC_REFERENCE_NAVIGATE_EVENT, {
            detail: { ref: ref as SpectreRef, intent },
          }),
        );
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => node.addEventListener("click", onClick)),
        () => Effect.sync(() => node.removeEventListener("click", onClick)),
      );
      return yield* Stream.runForEach(changes, (next) => Effect.sync(() => void (ref = next.ref))).pipe(
        Effect.as(Component.noop),
      );
    }),
);

/** Places the tooltip above the chip just before it (top, 5px, flip, shift). */
export const PlaceTooltip = Mount.make("PlaceTooltip", { args: {} }, (node: HTMLElement) =>
  Effect.gen(function*() {
    const chip = node.previousElementSibling;
    if (chip === null) return Component.noop;
    yield* Effect.acquireRelease(
      Effect.sync(() => followFloating(chip, node, { placement: "top", middleware: menuMiddleware(5) })),
      (floating) => Effect.sync(() => floating.stop()),
    );
    return Component.noop;
  }));

const ReferenceChipViewDef = Html.component({
  name: "ReferenceChipView",
  props: ReferenceChipViewProps,
  model: ReferenceChipViewModel,
  message: ReferenceChipViewMessage,
});

/**
 * The chip's compact, fast tooltip exposes the target path: a hover opens it
 * after 50 ms, focus opens it at once, and leaving or blurring closes it.
 * Told apart by shape, not color alone: a doc reference is a sans link on a
 * dotted underline (with the rail's file glyph), a source reference a mono
 * link on a hairline rule with no glyph (render/block-classes.ts).
 */
export const ReferenceChipView = ReferenceChipViewDef.make({
  init: () => ({ tooltipOpen: false, tooltipPending: false }),
  update: {
    EnteredChip: ($) => $.evolve({ tooltipPending: true }).run(WaitBeforeTooltip.make({})),
    LeftChip: ($) => $.evolve({ tooltipOpen: false, tooltipPending: false }),
    FocusedChip: ($) => $.evolve({ tooltipOpen: true }),
    BlurredChip: ($) => $.evolve({ tooltipOpen: false, tooltipPending: false }),
    CompletedWaitBeforeTooltip: ($) =>
      $.model.tooltipPending ? $.evolve({ tooltipOpen: true, tooltipPending: false }) : $.model,
  },
  view: (h, model) => {
    const { ref, label: attrLabel } = h.props.attrs;
    const tooltipId = h.id("tooltip");
    const isSource = ref?.kind === "source";
    const label = attrLabel || ref?.label || ref?.path;
    const chip = h.span
      .attrs({
        "data-doc-reference": "true",
        "data-ref-kind": ref?.kind,
        "data-ref-path": ref?.path,
        "aria-describedby": model.tooltipOpen ? tooltipId : undefined,
      })
      .class(
        isSource
          ? SOURCE_REFERENCE_CLASSES
          : `group inline-flex items-baseline gap-[var(--docs-ref-icon-gap,2px)] [flex-direction:var(--docs-ref-icon-direction,row)] ${DOC_REFERENCE_CLASSES}`,
      )
      .on("blur", ReferenceChipViewMessage.BlurredChip())
      .on("focus", ReferenceChipViewMessage.FocusedChip())
      .on("pointerenter", ReferenceChipViewMessage.EnteredChip())
      .on("pointerleave", ReferenceChipViewMessage.LeftChip())
      .onMount(NavigateOnClick({ ref }))
      .children(
        isSource
          ? label
          : [
            FileTextIcon(h, {
              "aria-hidden": "true",
              class: "self-center shrink-0 text-[color:var(--docs-ref-icon-color,currentColor)] h-[var(--docs-ref-icon-size,12px)] w-[var(--docs-ref-icon-size,12px)]",
            }).key("icon"),
            h.span.key("label").class(DOC_REFERENCE_LABEL_CLASSES).children(label),
          ],
      );
    const tooltip = model.tooltipOpen && ref?.path
      ? h.span
        .attrs({ id: tooltipId, role: "tooltip" })
        .class("pointer-events-none z-[var(--ds-z-popover)] max-w-[min(32rem,calc(100vw-1rem))] break-all rounded-[var(--radius)] bg-foreground px-2 py-1 font-mono text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-tight)] text-background shadow-[var(--ds-shadow-glass)]")
        .onMount(PlaceTooltip())
        .children(ref.path)
      : null;
    // tiptap's `<NodeViewWrapper as="span">`.
    return h.span.attr("data-node-view-wrapper", "").style({ whiteSpace: "normal" }).class("inline").children(chip, tooltip);
  },
});

export const DocReference = Node.create({
  name: "docReference",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      ref: {
        default: null as SpectreRef | null,
        // The SpectreRef object must be explicitly JSON-encoded for the
        // clipboard round trip — TipTap's default attribute rendering wrote
        // it as `ref="[object Object]"`, which paste read back as that
        // literal string and corrupted the saved doc.json span (the doc then
        // failed validation on next load).
        parseHTML: (element: HTMLElement) =>
          parseReferencePayload(element.getAttribute("data-doc-reference-payload")),
        renderHTML: (attributes: Record<string, unknown>) => {
          const ref = attributes.ref as SpectreRef | null;
          return ref ? { "data-doc-reference-payload": JSON.stringify(ref) } : {};
        },
      },
      // Explicit parse keeps TipTap's default `fromString` coercion from
      // turning an all-numeric label into a number.
      label: {
        default: "",
        parseHTML: (element: HTMLElement) => element.getAttribute("label") ?? "",
      },
      // Non-reference span marks (bold/italic/strike/code/link) of the
      // source span — JSON-encoded for the clipboard like `ref`.
      marks: {
        default: null as ReferenceSpanMarks | null,
        parseHTML: (element: HTMLElement) =>
          parseMarksPayload(element.getAttribute("data-doc-reference-marks")),
        renderHTML: (attributes: Record<string, unknown>) => {
          const marks = cleanReferenceSpanMarks(attributes.marks);
          return marks ? { "data-doc-reference-marks": JSON.stringify(marks) } : {};
        },
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-doc-reference]",
        // A span whose payload is missing or malformed (e.g. HTML copied
        // before the JSON encoding existed) is NOT a reference — reject the
        // rule so the span's label text pastes as plain text instead of a
        // target-less chip.
        getAttrs: (element) =>
          parseReferencePayload(element.getAttribute("data-doc-reference-payload")) ? null : false,
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    const ref = node.attrs.ref as SpectreRef | null;
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-doc-reference": "true",
        "data-ref-kind": ref?.kind,
        "data-ref-path": ref?.path,
      }),
      (node.attrs.label as string) ?? ref?.label ?? ref?.path ?? "",
    ];
  },
  addNodeView() {
    return EffectUiNodeView.make({
      name: "docReference",
      attrs: DocReferenceNodeAttrs,
      component: ReferenceChipView,
      // tiptap's React renderer drew an inline node's element as a span; this
      // element is a div, so it flows inline like that span did.
      dom: { class: "react-renderer node-docReference", style: "display: inline" },
    });
  },
});

// ---------------------------------------------------------------------------
// The `@`-mention trigger (TG8.2.3)
// ---------------------------------------------------------------------------

export type ReferencePickerEntry = {
  path: string;
  label: string;
};

/** Flattens the docs tree (bundle/file nodes only) into pickable entries for the "Reference" slash command / `@`-mention picker. */
function flattenDocsTree(nodes: DocsTreeNode[], out: ReferencePickerEntry[] = []): ReferencePickerEntry[] {
  for (const node of nodes) {
    if (node.kind === "bundle" || node.kind === "file") {
      out.push({ path: node.path, label: node.name });
    }
    if (node.children) flattenDocsTree(node.children, out);
  }
  return out;
}

/**
 * Loads pickable doc references for a project (used by the `@`-mention
 * picker of DocEditor). Source refs are a plain path text input in v1 per the
 * checkpoint spec — this only lists DOC targets. The docs tree comes from the
 * host's `DocsClient` (see ../client.tsx).
 */
export async function loadReferencePickerEntries(
  client: Pick<DocsClient, "getDocsTree">,
  projectId: string,
  signal?: AbortSignal,
): Promise<ReferencePickerEntry[]> {
  const { tree } = await client.getDocsTree(projectId, signal === undefined ? undefined : { signal });
  return flattenDocsTree(tree);
}

export type ReferenceMentionState = {
  open: boolean;
  from: number;
  to: number;
  query: string;
};

const CLOSED_MENTION_STATE: ReferenceMentionState = { open: false, from: 0, to: 0, query: "" };

export const referenceMentionPluginKey = new PluginKey<ReferenceMentionState>("docReferenceMention");

/**
 * TipTap extension mirroring SlashMenu's trigger-tracking plugin, but for
 * `@query`: tracks the live range as plugin state so DocEditor can draw a
 * floating picker over the docs tree (`ReferencePicker`). Selecting an entry
 * replaces the `@query` range with a `docReference` inline atom node (source
 * refs remain a plain-path text affordance in v1 — see the "Custom path…"
 * entry the picker always offers at the bottom).
 */
export const ReferenceMention = Extension.create({
  name: "docReferenceMention",

  addKeyboardShortcuts() {
    // TipTap hoists every extension's keymap plugin ahead of all
    // addProseMirrorPlugins plugins (including its own core Enter→splitBlock
    // keymap), so the plugin-prop swallow below runs too LATE to stop other
    // keymaps (DocKeymap, core splitBlock) from ALSO acting on Enter/Tab
    // while the picker is open. These bindings swallow the picker's keys at
    // the front of the chain — the actual navigation/selection already
    // happened in DocEditor's capture-phase document keydown listener, which
    // fires before ProseMirror sees the event at all.
    const swallowWhileOpen = () => {
      const state = referenceMentionPluginKey.getState(this.editor.state);
      return state?.open === true;
    };
    return {
      Enter: swallowWhileOpen,
      Tab: swallowWhileOpen,
      ArrowUp: swallowWhileOpen,
      ArrowDown: swallowWhileOpen,
      Escape: () => {
        const state = referenceMentionPluginKey.getState(this.editor.state);
        if (!state?.open) return false;
        this.editor.view.dispatch(
          this.editor.view.state.tr.setMeta(referenceMentionPluginKey, { forceClose: true }),
        );
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<ReferenceMentionState>({
        key: referenceMentionPluginKey,
        state: {
          init: () => CLOSED_MENTION_STATE,
          apply(tr, prev) {
            const meta = tr.getMeta(referenceMentionPluginKey) as
              | (Partial<ReferenceMentionState> & { forceClose?: boolean })
              | undefined;
            if (meta?.forceClose) return CLOSED_MENTION_STATE;
            if (meta && prev.open) return { ...prev, ...meta };

            const { selection } = tr;
            if (!selection.empty) return CLOSED_MENTION_STATE;
            const { $from } = selection;
            const pos = $from.pos;
            if (!$from.parent.inlineContent) return CLOSED_MENTION_STATE;

            if (!prev.open) {
              const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
              const match = /(^|\s)@([^\s@]*)$/.exec(textBefore);
              if (!match) return CLOSED_MENTION_STATE;
              const query = match[2] ?? "";
              const from = pos - query.length - 1;
              return { open: true, from, to: pos, query };
            }

            if (pos < prev.from) return CLOSED_MENTION_STATE;
            const sliceStart = tr.doc.resolve(prev.from);
            if (!sliceStart.sameParent($from)) return CLOSED_MENTION_STATE;
            const mentionText = $from.parent.textBetween(
              sliceStart.parentOffset,
              $from.parentOffset,
              undefined,
              "￼",
            );
            if (!mentionText.startsWith("@") || /\s/.test(mentionText.slice(1))) {
              return CLOSED_MENTION_STATE;
            }
            return { ...prev, to: pos, query: mentionText.slice(1) };
          },
        },
        props: {
          handleKeyDown(view, event) {
            const state = referenceMentionPluginKey.getState(view.state);
            if (!state?.open) return false;
            // Escape closes here; ArrowUp/ArrowDown/Enter navigation is
            // handled by DocEditor (a capture-phase document listener),
            // since the filtered entry list + selected index live in its
            // Model, not in PM plugin state.
            if (event.key === "Escape") {
              view.dispatch(view.state.tr.setMeta(referenceMentionPluginKey, { forceClose: true }));
              return true;
            }
            if (["ArrowUp", "ArrowDown", "Enter", "Tab"].includes(event.key)) {
              // Prevent PM's default handling (e.g. Enter creating a new
              // paragraph) while the picker is open — the document listener
              // performs the actual navigation/selection.
              return true;
            }
            return false;
          },
        },
      }),
    ];
  },
});

/** Replaces the `@query` range with a reference chip and closes the picker. */
export function insertReference(editor: Editor, from: number, to: number, ref: SpectreRef, label: string) {
  editor
    .chain()
    .focus()
    .deleteRange({ from, to })
    .insertContent({ type: "docReference", attrs: { ref, label } })
    .run();
  editor.view.dispatch(editor.view.state.tr.setMeta(referenceMentionPluginKey, { forceClose: true }));
}

// ---------------------------------------------------------------------------
// The picker as data: what DocEditor's Model keeps
// ---------------------------------------------------------------------------

/** The mention plugin state: what DocEditor's Model keeps. */
export const ReferenceMentionData = Schema.Struct({
  open: Schema.Boolean,
  from: Schema.Number,
  to: Schema.Number,
  query: Schema.String,
});
export type ReferenceMentionData = typeof ReferenceMentionData.Type;

export const CLOSED_REFERENCE_MENTION: ReferenceMentionData = CLOSED_MENTION_STATE;

/** The mention data in an editor state. The closed state is always the same object. */
export const referenceMentionData = (state: Editor["state"]): ReferenceMentionData => {
  const mention = referenceMentionPluginKey.getState(state);
  return mention?.open ? mention : CLOSED_REFERENCE_MENTION;
};

/** Whether two mention states draw the same picker. */
export const sameReferenceMention = (a: ReferenceMentionData, b: ReferenceMentionData): boolean =>
  a === b || (a.open === b.open && a.from === b.from && a.to === b.to && a.query === b.query);

export const ReferencePickerEntryData = Schema.Struct({ path: Schema.String, label: Schema.String });

/** The ref a picker row inserts: a doc ref, or a source ref for a typed path. */
export const PickedReference = Schema.Struct({ kind: Schema.Literals(["doc", "source"]), path: Schema.String });
export type PickedReference = typeof PickedReference.Type;

/** The entries matching the query: by label or path, ignoring case. All of them for an empty query. */
export const filterReferenceEntries = (
  entries: ReadonlyArray<ReferencePickerEntry>,
  rawQuery: string,
): ReadonlyArray<ReferencePickerEntry> => {
  const query = rawQuery.trim().toLowerCase();
  return query
    ? entries.filter((entry) => entry.label.toLowerCase().includes(query) || entry.path.toLowerCase().includes(query))
    : entries;
};

/** The picker's rows: the matching entries, then the source-path row when a query is typed. */
export const referencePickerRows = (entries: ReadonlyArray<ReferencePickerEntry>, rawQuery: string) => {
  const query = rawQuery.trim();
  const filtered = filterReferenceEntries(entries, query);
  const showCustomPath = query.length > 0;
  return { query, filtered, showCustomPath, rowCount: filtered.length + (showCustomPath ? 1 : 0) };
};

/** The ref and label row `index` inserts, or undefined past the last row. */
export const pickedRow = (
  entries: ReadonlyArray<ReferencePickerEntry>,
  rawQuery: string,
  index: number,
): { readonly ref: PickedReference; readonly label: string } | undefined => {
  const { query, filtered, showCustomPath } = referencePickerRows(entries, rawQuery);
  const entry = filtered[index];
  if (entry !== undefined) return { ref: { kind: "doc", path: entry.path }, label: entry.label };
  return showCustomPath && index === filtered.length ? { ref: { kind: "source", path: query }, label: query } : undefined;
};

/** Inserts the picked reference at the `@query` range and closes the picker (`insertReference`). */
export class InsertReference extends Command.Service<InsertReference>()("ReferenceMention/InsertReference", {
  args: { session: Schema.String, from: Schema.Number, to: Schema.Number, ref: PickedReference, label: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session, from, to, ref, label }) =>
        Effect.sync(() => {
          const editor = liveEditor(registry, session);
          if (editor !== undefined) insertReference(editor, from, to, { kind: ref.kind, path: ref.path }, label);
        });
    }),
  );
}

/** Places the picker at the `@query` range (bottom-start, 6px, flip, shift). */
export const PlaceReferencePicker = Mount.make(
  "PlaceReferencePicker",
  { args: { session: Schema.String, from: Schema.Number, to: Schema.Number } },
  (node: HTMLElement, args, changes) =>
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      const editor = liveEditor(registry, args.session);
      if (editor === undefined) return Component.noop;
      let range = { from: args.from, to: args.to };
      const floating = yield* Effect.acquireRelease(
        Effect.sync(() =>
          followFloating(rangeReference(editor, () => range), node, {
            placement: "bottom-start",
            middleware: menuMiddleware(6),
          })
        ),
        (floating) => Effect.sync(() => floating.stop()),
      );
      return yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.from === range.from && next.to === range.to) return;
          range = { from: next.from, to: next.to };
          floating.update();
        })).pipe(Effect.as(Component.noop));
    }),
);

const hintRow = "px-2 py-1.5 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground";

/**
 * Floating `@`-mention picker: lists matching doc-tree entries plus an
 * always-present "insert as source path" row for the plain-path v1
 * source-ref flow, once a query is typed. DocEditor draws it while the
 * mention is open, from the entries and load status its Model keeps. Rows act
 * on mousedown with the default cancelled, so the editor keeps focus.
 */
export const ReferencePicker = <M>(
  h: Html.H<M>,
  options: {
    readonly session: string;
    readonly mention: ReferenceMentionData;
    readonly entries: ReadonlyArray<ReferencePickerEntry>;
    readonly status: "ready" | "loading" | "error";
    readonly selectedIndex: number;
    readonly onPick: (index: number) => M;
  },
) => {
  const { mention, status, selectedIndex } = options;
  const { query, filtered, showCustomPath } = referencePickerRows(options.entries, mention.query);
  return h.div
    .attr("data-doc-reference-picker", "true")
    .class("z-[var(--ds-z-popover)] max-h-72 w-72 overflow-y-auto rounded-[var(--radius)] border bg-popover p-1 text-[length:var(--ds-font-size-ui-lg)] text-popover-foreground shadow-[var(--ds-shadow-glass)]")
    .onMount(PlaceReferencePicker({ session: options.session, from: mention.from, to: mention.to }))
    .children(
      h.div.children(
        status === "loading" ? h.div.key("loading").class(hintRow).children("Loading docs…") : null,
        status === "error" ? h.div.key("error").class(hintRow).children("Couldn't load docs") : null,
        status === "ready" && filtered.length === 0 && !showCustomPath
          ? h.div.key("hint").class(hintRow).children("Type to search docs…")
          : null,
        filtered.map((entry, index) =>
          h.button
            .key(entry.path)
            .attrs({ type: "button", "data-selected": String(index === selectedIndex) })
            .class("flex w-full flex-col items-start rounded-[var(--radius)] px-2 py-1.5 text-left hover:bg-muted data-[selected=true]:bg-muted")
            .on("mousedown", options.onPick(index), { preventDefault: true })
            .children(
              h.span.class("font-medium").children(entry.label),
              h.span.class("text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground").children(entry.path),
            )
        ),
        showCustomPath
          ? h.button
            .key("custom-path")
            .attrs({ type: "button", "data-selected": String(filtered.length === selectedIndex) })
            .class("flex w-full flex-col items-start rounded-[var(--radius)] border-t px-2 py-1.5 text-left hover:bg-muted data-[selected=true]:bg-muted")
            .on("mousedown", options.onPick(filtered.length), { preventDefault: true })
            .children(
              h.span.class("font-medium").children(`Reference source path "${query}"`),
              h.span.class("text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground").children("Insert as a source reference"),
            )
          : null,
      ),
    );
};
