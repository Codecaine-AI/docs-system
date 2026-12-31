import { Html } from '@effect/ui/html';
import type { DocDocument } from '@codecaine-ai/docs-model/doc-schema';
import { Schema } from 'effect';
import { Maximize2Icon } from '../../docs-viewer/src/effect-ui/icons';
import { DOC_SURFACE_TYPOGRAPHY_CLASSES, DocBlockRenderer, type DocBlockRendererHost } from '../../docs-viewer/src/render/DocBlockRenderer';

const DocDocumentData = Schema.declare((value: unknown): value is DocDocument => typeof value === 'object' && value !== null);
const HostData = Schema.declare((value: unknown): value is DocBlockRendererHost => typeof value === 'object' && value !== null);

const PublishedArticleProps = Schema.Struct({
  document: DocDocumentData,
  bundlePath: Schema.String,
  /** The post's asset resolver and its diagram figures (`DiagramFigure`). */
  host: HostData,
});
type PublishedArticleProps = typeof PublishedArticleProps.Type;

/**
 * One published post: the workbench doc surface around the read renderer.
 * publish.ts renders it once on the server, with no hydration.
 */
export const PublishedArticle = Html.component({
  name: 'PublishedArticle',
  props: PublishedArticleProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.class(DOC_SURFACE_TYPOGRAPHY_CLASSES).children(
      DocBlockRenderer(h, { props: { document: h.props.document, bundlePath: h.props.bundlePath, host: h.props.host } }),
    ),
});

/** What a published diagram shows: its asset URLs and the size the static SVG was laid out at. */
export type DiagramFigureInput = {
  readonly kind: 'canvas' | 'sequence';
  readonly label: string;
  /** The sidecar JSON the viewer opens. */
  readonly source: string;
  /** The fitted static SVG. */
  readonly image: string;
  readonly view: string | undefined;
  readonly width: number;
  readonly height: number;
};

/**
 * A published diagram: the fitted static image, with the sidecar URL that
 * viewers.js opens in the full-screen viewer on click.
 */
export const DiagramFigure = <M>(h: Html.H<M>, diagram: DiagramFigureInput) =>
  h.figure
    .attrs({ 'data-docs-diagram': diagram.kind, 'data-title': diagram.label, 'data-src': diagram.source, 'data-view': diagram.view })
    .children(
      h.a.attrs({ class: 'docs-diagram-preview', href: diagram.image, 'aria-label': `Enlarge ${diagram.label}` }).children(
        h.img.attrs({ 'data-visual-surface': '', src: diagram.image, alt: diagram.label, width: String(diagram.width), height: String(diagram.height) }),
        h.span.attrs({ class: 'docs-diagram-expand', 'aria-hidden': 'true' }).children(Maximize2Icon(h, { class: 'size-4' })),
      ),
    );
