import type { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { DocView } from "../../effect-ui/view";
import type { AppEmbedHost, DocCanvasEmbedInput, DocSequenceEmbedInput } from "../../render/block-registry";

/**
 * A node view is mounted deep inside ProseMirror's DOM tree: it gets only
 * what its node's attrs carry. The editor host threads the same
 * `renderCanvas`/`resolveAssetSrc` wiring that the read renderer takes, so
 * canvas embeds and asset URLs behave the same in the editor and on the read
 * surface. It reaches every node view as `props.context`.
 *
 * The editor host gives the first value to `EffectUiRuntime.configure({ context })`
 * and each later one to `setNodeViewContext(editor, context)`
 * (effect-ui-node-view.ts). Keep the value's identity while nothing in it
 * changes: a new object re-renders every node view.
 *
 * The render functions work for any component's `h`, so they are generic in
 * the message type and cannot send a message of their own.
 */
export type DocEditorNodeViewContextValue = {
  renderCanvas?: (<M>(h: Html.H<M>, input: DocCanvasEmbedInput) => DocView<M>) | undefined;
  renderSequence?: (<M>(h: Html.H<M>, input: DocSequenceEmbedInput) => DocView<M>) | undefined;
  resolveAssetSrc?: ((src: string) => string) | undefined;
  appEmbeds?: AppEmbedHost | undefined;
  /** The page's color scheme; static pages leave it out (light). */
  colorScheme?: "light" | "dark" | undefined;
  /**
   * True only in the workbench: a chart adds its tooltip, focusable marks and
   * legend toggle. Static publish, its client script and PDF export leave it
   * out, so a chart there keeps only the native title on each mark.
   */
  interactiveCharts?: boolean | undefined;
};

/** The context as a props field. It holds functions, so it has no data encoding: it compares by identity. */
export const DocEditorNodeViewContext = Schema.declare(
  (value: unknown): value is DocEditorNodeViewContextValue => typeof value === "object" && value !== null,
);
