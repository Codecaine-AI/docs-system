import type { Html } from "@effect/ui/html";
import { resolveBundleAssetSrc, resolveBundleCanvasSrc, resolveBundleSequenceSrc } from "@codecaine-ai/docs-viewer/bundle-src";
import type { DocCanvasEmbedInput, DocSequenceEmbedInput } from "../../../../../docs-viewer/src/render/block-registry";
import {
  DocBlockRendererMessage,
  type DocBlockRendererHost,
  type DocCanvasEmbed,
  type DocSequenceEmbed,
} from "../../../../../docs-viewer/src/render/DocBlockRenderer";
import type { DocEditorNodeViewContextValue } from "../../../../../docs-viewer/src/editor/views/node-view-context";
import { assetUrl } from "../../data/api";
import { StandaloneCanvasEmbed } from "../../shared/_components/CanvasEmbed";
import { StandaloneSequenceEmbed } from "../../shared/_components/SequenceEmbed";

/**
 * The page's wiring for the doc surfaces: the canvas and sequence embeds and
 * the asset URLs of the read renderer and of the editor's node views. Each is
 * one object per bundle path: the surfaces compare it by identity, and a new
 * one renders the whole page again.
 */

type RendererH = Html.H<DocBlockRendererMessage>;

type ColorScheme = "light" | "dark";

/** One value per path and color scheme: the last one, while both stay. */
const perPath = <A>(make: (path: string, colorScheme: ColorScheme) => A) => {
  let last: { path: string; colorScheme: ColorScheme; value: A } | null = null;
  return (path: string, colorScheme: ColorScheme = "light"): A => {
    if (last === null || last.path !== path || last.colorScheme !== colorScheme) {
      last = { path, colorScheme, value: make(path, colorScheme) };
    }
    return last.value;
  };
};

const sequenceEmbed = (h: RendererH, embed: DocSequenceEmbed) =>
  StandaloneSequenceEmbed(h, {
    key: `sequence:${embed.id}`,
    props: { id: embed.id, sequenceId: embed.sequenceId, src: embed.src, title: embed.title },
  });

const readHost = (path: string, selectable: boolean, colorScheme: ColorScheme, interactiveCharts: boolean): DocBlockRendererHost => ({
  renderCanvas: (h: RendererH, embed: DocCanvasEmbed) => {
    const canvasSrc = embed.src;
    return StandaloneCanvasEmbed(h, {
      key: `canvas:${embed.id}`,
      props: {
        id: embed.id,
        canvasId: embed.canvasId,
        src: canvasSrc,
        title: embed.title,
        view: embed.view,
        selectable: selectable && canvasSrc !== undefined,
      },
      // Annotation targeting: an object click names the embedding block's canonical src.
      onEmit: (event) =>
        event._tag === "SelectedObject" && canvasSrc !== undefined
          ? DocBlockRendererMessage.SelectedCanvasObject({ canvasSrc, objectId: event.objectId })
          : undefined,
    });
  },
  renderSequence: sequenceEmbed,
  resolveAssetSrc: (src: string) => assetUrl(resolveBundleAssetSrc(path, src)),
  colorScheme,
  interactiveCharts,
});

/**
 * The read-only renderer's host (the static export site): canvas embeds stay
 * view-only, and charts stay static with no tooltip or legend toggle, as in
 * static publish.
 */
export const staticRendererHost = perPath((path, colorScheme) => readHost(path, false, colorScheme, false));

/** The annotate flow's host: a click on a canvas object reports it, for canvas-object targets. */
export const annotateRendererHost = perPath((path, colorScheme) => readHost(path, true, colorScheme, true));

/** The editor's node-view context: canvas embeds offer their Studio edit action. */
export const editorContext = perPath((path, colorScheme): DocEditorNodeViewContextValue => ({
  renderCanvas: <M>(h: Html.H<M>, input: DocCanvasEmbedInput) =>
    StandaloneCanvasEmbed(h, {
      key: `canvas:${input.id}`,
      props: {
        id: input.id,
        canvasId: input.canvasId,
        src: input.src ? resolveBundleCanvasSrc(path, input.src) : undefined,
        title: input.title,
        view: input.view,
        showEditAction: true,
      },
    }),
  renderSequence: <M>(h: Html.H<M>, input: DocSequenceEmbedInput) =>
    StandaloneSequenceEmbed(h, {
      key: `sequence:${input.id}`,
      props: {
        id: input.id,
        sequenceId: input.sequenceId,
        src: input.src ? resolveBundleSequenceSrc(path, input.src) : undefined,
        title: input.title,
      },
    }),
  resolveAssetSrc: (src: string) => assetUrl(resolveBundleAssetSrc(path, src)),
  colorScheme,
  interactiveCharts: true,
}));
