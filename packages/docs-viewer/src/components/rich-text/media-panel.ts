import type { Html } from "@effect/ui/html";
import type { IconAttrs } from "../../effect-ui/icon";
import { flatView, type DocNode, type DocView } from "../../effect-ui/view";

/*
 * The one panel the media blocks (image, video, html) share: a head row with
 * the text-family tile, a sans title and a mono meta note, over a body. The
 * image block's head carries only the tile and an Expand button. Each
 * block keeps its own frame knobs (--docs-image-* / --docs-video-*) on the
 * panel element; everything else here reads the shared role tokens, each with
 * its LIGHT default as the literal fallback (docs-publish ships no theme
 * layer). Class strings are literals so the Tailwind scanner sees them.
 */

/** Marks a media panel (image-viewer.css insets the expand trigger's focus ring inside it). */
export const MEDIA_PANEL_CLASS = "docs-media-panel";

export const MEDIA_PANEL_FILL =
  "overflow-hidden bg-[var(--docs-panel,#f8f8f7)] text-[color:var(--docs-text,#2a2a2a)]";

/** Head row layout; the title typography comes from the caller (MEDIA_HEAD_TEXT or a block's own knobs). */
export const MEDIA_HEAD_CLASSES =
  "m-0 flex min-h-8 items-center px-3 py-1.5 bg-[var(--docs-panel,#f8f8f7)] border-b border-[color:var(--docs-rule-soft,#efeeec)]";

/** Default head title typography: sans 600 13.5px ink. */
export const MEDIA_HEAD_TEXT =
  "gap-x-2 text-[length:var(--ds-font-size-ui-md)] font-semibold leading-[var(--ds-line-height-tight)] text-[color:var(--docs-ink,#1f1f1f)]";

const MEDIA_TITLE_CLASSES = "min-w-0 wrap-anywhere";
const MEDIA_TITLE_MONO_CLASSES = "min-w-0 wrap-anywhere font-mono text-[length:var(--ds-font-size-code)] font-medium";
const MEDIA_META_CLASSES =
  "ml-auto flex-none whitespace-nowrap font-mono text-[length:var(--ds-font-size-ui-xs)] font-[var(--ds-font-weight-regular)] leading-none text-[color:var(--docs-muted,#666562)]";
const MEDIA_TILE_CLASSES =
  "inline-flex size-4 flex-none items-center justify-center rounded-[var(--ds-radius-base)] bg-[var(--docs-fam-text-solid,#9b9a97)] text-[color:var(--docs-tile-glyph,#ffffff)]";

/** Focus ring shared by every media control: 2px accent ring, 2px out. */
export const MEDIA_FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-[color:var(--docs-focus-ring,#0078df)]";

/** Ghost button (Watch, Expand, the HTML viewer's zoom controls): 22px, hairline, page fill. */
export const MEDIA_GHOST_BUTTON =
  "inline-flex h-5.5 flex-none cursor-pointer items-center gap-1 rounded-[var(--radius,2px)] border border-[color:var(--docs-rule,#e6e5e3)] bg-[var(--docs-page,#fdfdfd)] px-2 font-sans text-[length:var(--ds-font-size-ui-xs)] font-medium leading-none text-[color:var(--docs-text,#2a2a2a)] hover:bg-[var(--docs-hover,#ebebea)] hover:text-[color:var(--docs-ink,#1f1f1f)] disabled:cursor-default disabled:opacity-50";

/**
 * Primary button (the app embed's Start): a 28px control filled with the blue
 * solid and its on-solid glyph (>= 4.5:1 in both themes; the accent is under
 * AA with white). The --ds-* fallbacks keep it themed where no --docs-* role
 * layer is loaded.
 */
export const MEDIA_PRIMARY_BUTTON =
  "inline-flex h-7 flex-none cursor-pointer items-center gap-1.5 rounded-[var(--radius,var(--ds-radius-base))] border border-transparent bg-[var(--docs-c-blue-solid,var(--ds-color-blue-solid))] px-3 font-sans text-[length:var(--ds-font-size-ui-md)] font-semibold leading-none text-[color:var(--docs-tile-glyph,var(--ds-color-blue-on-solid))] hover:bg-[var(--docs-c-blue-solid,var(--ds-color-blue-solid))]/90 disabled:cursor-default disabled:opacity-50";

/** A lucide icon view function from effect-ui/icons.ts, such as `ImageIcon`. */
export type MediaGlyph = <M>(h: Html.H<M>, attrs?: IconAttrs) => DocNode<M>;

/** 16px text-family tile with an 11px glyph. Decorative: the title names the block. */
export const MediaTile = <M>(h: Html.H<M>, icon: MediaGlyph) =>
  h.span
    .attrs({ class: MEDIA_TILE_CLASSES, "aria-hidden": "true", "data-media-tile": "" })
    .children(icon(h, { size: 11, "stroke-width": 2.25, "aria-hidden": "true" }));

/**
 * Head contents: optional tile, the title (sans, or mono for a bare file name),
 * a mono meta note, then the caller's controls. Siblings with no element
 * around them: pass the result to the head row's `.children(...)`.
 */
export const MediaHeadContent = <M>(
  h: Html.H<M>,
  options: {
    readonly icon?: MediaGlyph | undefined;
    readonly title: DocView<M>;
    readonly titleMono?: boolean | undefined;
    readonly meta?: string | undefined;
    readonly children?: DocView<M>;
  },
): Array<DocNode<M>> =>
  flatView(
    options.icon ? MediaTile(h, options.icon) : null,
    h.span
      .attrs({ class: options.titleMono ? MEDIA_TITLE_MONO_CLASSES : MEDIA_TITLE_CLASSES, "data-media-title": "" })
      .children(options.title),
    options.meta ? h.span.class(MEDIA_META_CLASSES).children(options.meta) : null,
    options.children ?? null,
  );

/** Last path segment of a src or URL path ("./assets/images/a.svg" -> "a.svg"). */
export function assetFileName(src: string): string {
  const path = src.split(/[?#]/)[0] ?? src;
  const name = path.split("/").filter(Boolean).pop() ?? path;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
