import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Effect, Schema, Stream } from "effect";
import { DocEditorRegistry, liveEditor } from "../editor-registry";
import { handleVideoUrlPaste } from "../input/video-embed";
import { followFloating, menuMiddleware, rangeReference } from "./floating";

/**
 * Minimal Notion-style link authoring (Cmd/Ctrl+K + paste-URL-over-selection)
 * for the block editor. The `link` mark itself already round-trips end-to-end
 * (schema via StarterKit, convert.ts's DeltaSpan `attributes.link` <-> mark
 * bridge, read-surface rendering in DocBlockRenderer) — what was missing was
 * any way to AUTHOR one. `autolink` and `openOnClick` stay deliberately off
 * (see the StarterKit config of doc-editor-session.ts): typing behavior must
 * not change, and clicking a link in edit mode places the cursor instead of
 * navigating.
 *
 * Two affordances, both Notion-modeled:
 *
 * 1. Mod-K with a non-empty text selection opens a small floating popover
 *    anchored at the selection (same plugin-state + `LinkEditorPopover`
 *    pattern as SlashMenu/ReferenceMention): one URL input, prefilled when
 *    the selection already carries a link. Enter applies the mark to the
 *    tracked range (an empty input removes it), the "Remove" button (shown
 *    only when a link exists) removes it, Escape closes without changes and
 *    returns focus to the editor, clicking outside closes. With no/empty
 *    selection Mod-K is not handled (returns false) — the popover never
 *    opens on nothing, matching Notion.
 *
 * 2. Pasting a single plausible http(s) URL over a non-empty single-block
 *    text selection wraps the selection in a link instead of replacing the
 *    text (Notion's paste-link-on-selection). The same URL at a COLLAPSED
 *    cursor inserts as plain unlinked text (handled here too — see the
 *    handlePaste comment on TipTap's unconditional link paste rule) — UNLESS
 *    it is a known video-provider URL, which becomes a docVideo block via
 *    input/video-embed.ts's handleVideoUrlPaste (checked first in the
 *    collapsed branch). Any other clipboard content — multiple lines, prose
 *    containing a URL, non-http schemes — falls through to the default paste.
 */

export type LinkEditorState = {
  open: boolean;
  /** Selection range the link will be applied to (mapped through doc edits while open). */
  from: number;
  to: number;
  /** href the selection already carried when opened ("" when none) — prefills the input and gates the Remove button. */
  href: string;
};

const CLOSED_LINK_STATE: LinkEditorState = { open: false, from: 0, to: 0, href: "" };

export const linkEditorPluginKey = new PluginKey<LinkEditorState>("docLinkEditor");

/** Transaction meta shape: open with a fresh range, or force-close. */
type LinkEditorMeta = Partial<LinkEditorState> & { forceClose?: boolean };

/** First link href carried by any text node in the range, or "". */
function hrefInRange(state: EditorState, from: number, to: number): string {
  let href = "";
  state.doc.nodesBetween(from, to, (node) => {
    if (href) return false;
    const mark = node.marks.find((m) => m.type.name === "link");
    if (mark) href = String(mark.attrs.href ?? "");
    return !href;
  });
  return href;
}

/**
 * A "single plausible URL": exactly one http(s) URL and nothing else — no
 * internal whitespace (so prose that merely CONTAINS a URL never matches)
 * and parseable by `new URL`. Deliberately scheme-restricted: `javascript:`
 * and friends must never become an href via paste.
 */
export function isPlausibleUrl(text: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(text)) return false;
  try {
    new URL(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens the link popover for the current selection. Returns false (key not
 * handled, popover not opened) unless the selection is a non-empty text
 * selection whose blocks can carry a link mark at all.
 */
export function openLinkEditor(editor: Editor): boolean {
  const { state, view } = editor;
  const { selection } = state;
  if (selection.empty || !(selection instanceof TextSelection)) return false;
  const linkType = state.schema.marks.link;
  if (!linkType) return false;
  // A selection wholly inside a mark-less block (docCodeBlock's `marks: ""`)
  // has nothing a link could attach to — treat like no selection.
  if (!selection.$from.parent.type.allowsMarkType(linkType)) return false;
  const { from, to } = selection;
  view.dispatch(
    state.tr.setMeta(linkEditorPluginKey, {
      open: true,
      from,
      to,
      href: hrefInRange(state, from, to),
    } satisfies LinkEditorMeta),
  );
  return true;
}

/**
 * Applies `href` as a link mark over the tracked range (replacing any
 * existing link there), or removes the link when `href` is empty — then
 * closes the popover and returns the cursor to the end of the range,
 * Notion-style. Exported for the popover and tests.
 */
export function applyLinkAtRange(editor: Editor, from: number, to: number, rawHref: string): void {
  const href = rawHref.trim();
  const { state, view } = editor;
  const linkType = state.schema.marks.link;
  if (!linkType) return;
  const tr = state.tr;
  if (href) tr.addMark(from, to, linkType.create({ href }));
  else tr.removeMark(from, to, linkType);
  tr.setMeta(linkEditorPluginKey, { forceClose: true } satisfies LinkEditorMeta);
  view.dispatch(tr.scrollIntoView());
  editor.chain().focus().setTextSelection(to).run();
}

/** Closes the popover without changes: a meta-only transaction. */
const closeLinkEditor = (editor: Editor): void => {
  editor.view.dispatch(editor.view.state.tr.setMeta(linkEditorPluginKey, { forceClose: true } satisfies LinkEditorMeta));
};

export const LinkEditor = Extension.create({
  name: "docLinkEditor",

  addKeyboardShortcuts() {
    return {
      "Mod-k": () => openLinkEditor(this.editor),
      // Escape closes the popover even while the EDITOR holds focus (the
      // input's own keydown covers the focused-input case) — same split as
      // ReferenceMention's Escape binding.
      Escape: () => {
        const state = linkEditorPluginKey.getState(this.editor.state);
        if (!state?.open) return false;
        closeLinkEditor(this.editor);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<LinkEditorState>({
        key: linkEditorPluginKey,
        state: {
          init: () => CLOSED_LINK_STATE,
          apply(tr, prev) {
            const meta = tr.getMeta(linkEditorPluginKey) as LinkEditorMeta | undefined;
            if (meta?.forceClose) return CLOSED_LINK_STATE;
            if (meta?.open) return { ...CLOSED_LINK_STATE, ...meta, open: true };
            if (!prev.open) return prev;
            if (meta) return { ...prev, ...meta };
            if (!tr.docChanged) return prev;
            // The doc changed under the open popover (e.g. a host-driven
            // transaction): keep the anchored range pointing at the same
            // text. If the mapping collapsed it, the context is gone — close
            // rather than link an empty range.
            const from = tr.mapping.map(prev.from, 1);
            const to = tr.mapping.map(prev.to, -1);
            if (from >= to) return CLOSED_LINK_STATE;
            return { ...prev, from, to };
          },
        },
        props: {
          // Paste-URL-over-selection (Notion): only when the clipboard is a
          // single plausible http(s) URL AND the selection is a non-empty
          // text range within ONE textblock that allows link marks. Every
          // other case returns false → default paste.
          handlePaste(view, event) {
            const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
            if (!isPlausibleUrl(text)) return false;
            const { state } = view;
            const { selection } = state;
            if (!(selection instanceof TextSelection)) return false;
            if (selection.empty) {
              // A known VIDEO-provider URL at a collapsed cursor becomes a
              // docVideo block instead (Notion's paste-an-embed) — checked
              // FIRST, from inside this handler, because this plugin is the
              // one already positioned ahead of TipTap Link's paste rule (see
              // below); a separate plugin couldn't reliably beat this
              // plain-text branch. handleVideoUrlPaste declines (returns
              // false) when the schema has no docVideo node or the cursor
              // isn't in a wrapped text block — those fall through to plain
              // text, as does every non-provider URL.
              if (handleVideoUrlPaste(view, text)) return true;
              // A URL at a collapsed cursor inserts as PLAIN text. This must
              // be handled here (not left to the default): TipTap Link's
              // `addPasteRules` linkifies pasted URLs UNCONDITIONALLY —
              // `linkOnPaste: false` only gates its over-selection handler —
              // and this plugin is the only one positioned ahead of it.
              view.dispatch(state.tr.insertText(text).scrollIntoView());
              return true;
            }
            const { $from, $to, from, to } = selection;
            if (!$from.sameParent($to) || !$from.parent.isTextblock) return false;
            const linkType = state.schema.marks.link;
            if (!linkType || !$from.parent.type.allowsMarkType(linkType)) return false;
            view.dispatch(
              state.tr.addMark(from, to, linkType.create({ href: text })).scrollIntoView(),
            );
            return true;
          },
        },
      }),
    ];
  },
});

// ---------------------------------------------------------------------------
// The popover as data
// ---------------------------------------------------------------------------

/** The link editor's plugin state: what DocEditor's Model keeps and the popover draws. */
export const LinkEditorData = Schema.Struct({
  open: Schema.Boolean,
  from: Schema.Number,
  to: Schema.Number,
  href: Schema.String,
});
export type LinkEditorData = typeof LinkEditorData.Type;

export const CLOSED_LINK_EDITOR: LinkEditorData = CLOSED_LINK_STATE;

/** The link editor's data in an editor state. The closed state is always the same object. */
export const linkEditorData = (state: Editor["state"]): LinkEditorData => {
  const link = linkEditorPluginKey.getState(state);
  return link?.open ? link : CLOSED_LINK_EDITOR;
};

/** Whether two link editor states draw the same popover. */
export const sameLinkEditor = (a: LinkEditorData, b: LinkEditorData): boolean =>
  a === b || (a.open === b.open && a.from === b.from && a.to === b.to && a.href === b.href);

// ---------------------------------------------------------------------------
// Commands and Mounts
// ---------------------------------------------------------------------------

/** Applies the typed href over the tracked range, or removes the link when it is empty (`applyLinkAtRange`). */
export class ApplyLink extends Command.Service<ApplyLink>()("LinkEditor/ApplyLink", {
  args: { session: Schema.String, from: Schema.Number, to: Schema.Number, href: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session, from, to, href }) =>
        Effect.sync(() => {
          const editor = liveEditor(registry, session);
          if (editor !== undefined) applyLinkAtRange(editor, from, to, href);
        });
    }),
  );
}

/** Closes the popover without changes and hands focus, with the original selection, back to the editor. */
export class CloseLinkEditor extends Command.Service<CloseLinkEditor>()("LinkEditor/CloseLinkEditor", {
  args: { session: Schema.String, from: Schema.Number, to: Schema.Number },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session, from, to }) =>
        Effect.sync(() => {
          const editor = liveEditor(registry, session);
          if (editor === undefined) return;
          closeLinkEditor(editor);
          editor.chain().focus().setTextSelection({ from, to }).run();
        });
    }),
  );
}

/**
 * Places the popover at the tracked selection range (bottom-start, 6px, flip,
 * shift), and closes it without changes on a press outside it. The press
 * listener is in the capture phase, so it runs before ProseMirror's own
 * mousedown handling.
 */
export const PlaceLinkEditor = Mount.make(
  "PlaceLinkEditor",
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
      const onMouseDown = (event: MouseEvent) => {
        if (event.target instanceof Node && node.contains(event.target)) return;
        if (!editor.isDestroyed) closeLinkEditor(editor);
      };
      const owner = node.ownerDocument;
      yield* Effect.acquireRelease(
        Effect.sync(() => owner.addEventListener("mousedown", onMouseDown, true)),
        () => Effect.sync(() => owner.removeEventListener("mousedown", onMouseDown, true)),
      );
      return yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (next.from === range.from && next.to === range.to) return;
          range = { from: next.from, to: next.to };
          floating.update();
        })).pipe(Effect.as(Component.noop));
    }),
);

/**
 * Moves focus into the URL input when the popover opens, and selects its text
 * so typing replaces a prefill. Synchronous focus, not requestAnimationFrame:
 * rAF stalls in background tabs, and the URL keystrokes would land in the doc.
 * `preventScroll`, because the panel is not placed yet. An Escape keeps to the
 * popover: it does not reach the host's own Escape handlers.
 */
export const FocusLinkInput = Mount.make("FocusLinkInput", { args: {} }, (node: HTMLInputElement) =>
  Effect.gen(function*() {
    node.focus({ preventScroll: true });
    node.select();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.stopPropagation();
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => node.addEventListener("keydown", onKeyDown)),
      () => Effect.sync(() => node.removeEventListener("keydown", onKeyDown)),
    );
    return Component.noop;
  }));

// ---------------------------------------------------------------------------
// The popover
// ---------------------------------------------------------------------------

export const LinkEditorPopoverProps = Schema.Struct({
  /** The DocEditor session whose editor the popover writes to. */
  session: Schema.String,
  link: LinkEditorData,
});
export type LinkEditorPopoverProps = typeof LinkEditorPopoverProps.Type;

export const LinkEditorPopoverModel = Schema.Struct({ value: Schema.String });
export type LinkEditorPopoverModel = typeof LinkEditorPopoverModel.Type;

export const LinkEditorPopoverMessage = UiSchema.TaggedEnum({
  UpdatedUrl: { value: Schema.String },
  PressedEnter: {},
  PressedEscape: {},
  PressedRemove: {},
});
export type LinkEditorPopoverMessage = typeof LinkEditorPopoverMessage.Type;

const LinkEditorPopoverDef = Html.component({
  name: "LinkEditorPopover",
  props: LinkEditorPopoverProps,
  model: LinkEditorPopoverModel,
  message: LinkEditorPopoverMessage,
});

/**
 * Floating link popover — DocEditor draws it from `LinkEditor`'s plugin
 * state while it is open, so each open mounts it fresh with the input seeded
 * from the selection's existing href. It anchors at the tracked selection
 * range (PlaceLinkEditor) and renders a single URL input plus a Remove button
 * when the selection already carries a link.
 *
 * Unlike SlashMenu (which keeps the editor focused and swallows keys), this
 * popover moves focus INTO its input on open (FocusLinkInput) — typing a URL
 * must not land in the doc. Enter and Escape are handled on the input; a
 * press outside closes it.
 */
export const LinkEditorPopoverNoDeps = LinkEditorPopoverDef.make({
  init: ($) => ({ value: $.props.link.href }),
  update: {
    UpdatedUrl: ($, { value }) => $.evolve({ value }),
    PressedEnter: ($) => {
      const { session, link } = $.props;
      return $.run(ApplyLink.make({ session, from: link.from, to: link.to, href: $.model.value }));
    },
    PressedEscape: ($) => {
      const { session, link } = $.props;
      return $.run(CloseLinkEditor.make({ session, from: link.from, to: link.to }));
    },
    // Acts on mousedown with the default cancelled: before the input blurs,
    // as the menus keep focus.
    PressedRemove: ($) => {
      const { session, link } = $.props;
      return $.run(ApplyLink.make({ session, from: link.from, to: link.to, href: "" }));
    },
  },
  view: (h, model) => {
    const { session, link } = h.props;
    return h.div
      .attr("data-doc-link-editor", "true")
      .class("z-[var(--ds-z-popover)] flex w-80 items-center gap-1 rounded-[var(--radius)] border bg-popover p-1 text-[length:var(--ds-font-size-ui-lg)] text-popover-foreground shadow-[var(--ds-shadow-glass)]")
      .onMount(PlaceLinkEditor({ session, from: link.from, to: link.to }))
      .children(
        h.input
          .attrs({ type: "text", "data-doc-link-input": "true", placeholder: "Paste or type a link…" })
          .value(model.value)
          .class("h-7 min-w-0 flex-1 rounded-[var(--radius)] bg-transparent px-2 text-[length:var(--ds-font-size-ui-lg)] text-foreground outline-none placeholder:text-muted-foreground")
          .on("input", ({ value }) => LinkEditorPopoverMessage.UpdatedUrl({ value }))
          .on(
            "keydown",
            ({ key }) =>
              key === "Enter"
                ? LinkEditorPopoverMessage.PressedEnter()
                : key === "Escape"
                ? LinkEditorPopoverMessage.PressedEscape()
                : undefined,
            { preventDefault: true },
          )
          .onMount(FocusLinkInput()),
        link.href !== ""
          ? h.button
            .attrs({ type: "button", "data-doc-link-remove": "true" })
            .class("shrink-0 rounded-[var(--radius)] border px-1.5 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-medium text-muted-foreground hover:bg-muted hover:text-foreground")
            .on("mousedown", LinkEditorPopoverMessage.PressedRemove(), { preventDefault: true })
            .children("Remove")
          : null,
      );
  },
});

/** The link popover, with the Commands it writes the editor through. DocEditor provides the registry. */
export const LinkEditorPopover = LinkEditorPopoverNoDeps.pipe(
  Component.provide([ApplyLink.layer, CloseLinkEditor.layer]),
);
