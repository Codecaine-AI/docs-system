import { Subscription, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import type { InteractiveCanvasDocument } from '@codecaine-ai/canvas/schema';
import { Effect, Schema, Stream } from 'effect';
import type { StandaloneCanvasEmbed as StandaloneCanvasEmbedComponent } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed';
import type { DraftApi } from './draft-api';

/** The frame of the loading and failure cards, as the Docs app's embed draws its cards. */
export const PROXY_FRAME_CLASS = 'not-prose my-4 rounded-[var(--radius)] border bg-background p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground';

type CanvasEmbedModule = typeof import('./canvas-embed.chunk');
let canvasChunkPromise: Promise<CanvasEmbedModule> | null = null;
const loadCanvasChunk = (): Effect.Effect<CanvasEmbedModule, Error> =>
  Effect.tryPromise({
    try: () => (canvasChunkPromise ??= import('./canvas-embed.chunk')),
    catch: (error) => {
      canvasChunkPromise = null;
      return error instanceof Error ? error : new Error(String(error));
    },
  });

/** Plain object wrapper so Effect UI's `$.evolve` never treats a callable component as a state-updater function. */
export type CanvasEmbedBox = { readonly render: typeof StandaloneCanvasEmbedComponent };

/** A canvas reference of a canvas block, with `src` already bundle-canonical. */
const ProxyCanvasProps = Schema.Struct({
  /** The draft API the sidecar loads through. It compares by identity. */
  api: Schema.declare((value: unknown): value is DraftApi => typeof value === 'object' && value !== null),
  id: Schema.String,
  canvasId: Schema.optional(Schema.String),
  src: Schema.optional(Schema.String),
  view: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
});
type ProxyCanvasProps = typeof ProxyCanvasProps.Type;

/** A validated canvas document: it has no data encoding here, so it compares by identity. */
const CanvasDocumentData = Schema.declare(
  (value: unknown): value is InteractiveCanvasDocument => typeof value === 'object' && value !== null,
);

/** The lazy-loaded canvas embed wrapper: compares by identity. */
const CanvasEmbedData = Schema.declare(
  (value: unknown): value is CanvasEmbedBox => typeof value === 'object' && value !== null && 'render' in value,
);

const ProxyCanvasModel = Schema.Struct({
  document: Schema.NullOr(CanvasDocumentData),
  embed: Schema.NullOr(CanvasEmbedData),
  error: Schema.NullOr(Schema.String),
});

export const ProxyCanvasMessage = UiSchema.TaggedEnum({
  SucceededLoadProxyCanvas: { document: CanvasDocumentData, embed: CanvasEmbedData },
  LoadedProxyCanvasEmbed: { embed: CanvasEmbedData },
  FailedLoadProxyCanvas: { reason: Schema.String },
});

/** Loads the canvas chunk and sidecar in parallel, validates the document, then ends. */
const loadSidecar = (api: DraftApi, src: string) =>
  Subscription.make('ProxyCanvasSidecar', src, (current) => Stream.fromEffect(
    Effect.all([api.canvas(current), loadCanvasChunk()], { concurrency: 2 }).pipe(Effect.match({
      onFailure: (error) => ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: error.message }),
      onSuccess: ([{ canvas }, chunk]) => {
        const validation = chunk.validateInteractiveCanvasDocument(canvas);
        return validation.ok
          ? ProxyCanvasMessage.SucceededLoadProxyCanvas({ document: validation.document, embed: { render: chunk.StandaloneCanvasEmbed } })
          : ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: validation.issues.map((issue) => issue.message).join('; ') });
      },
    })),
  ));

/** Loads only the lazy canvas embed chunk for a block with no sidecar `src`. */
const loadEmbedOnly = () =>
  Subscription.make('ProxyCanvasEmbedChunk', 'embed', () => Stream.fromEffect(
    loadCanvasChunk().pipe(Effect.match({
      onFailure: (error) => ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: error.message }),
      onSuccess: (chunk) => ProxyCanvasMessage.LoadedProxyCanvasEmbed({ embed: { render: chunk.StandaloneCanvasEmbed } }),
    })),
  ));

const ProxyCanvasDef = Html.component({
  name: 'ProxyCanvas',
  props: ProxyCanvasProps,
  model: ProxyCanvasModel,
  message: ProxyCanvasMessage,
});

/**
 * The draft editor's canvas embed: it lazily loads the canvas viewer chunk (and
 * the sidecar through the draft API when `src` is set), then hands the validated
 * document to the Docs app's embed. A parent keys it by `src`, so a new `src`
 * loads again.
 */
export const ProxyCanvas = ProxyCanvasDef.make({
  init: () => ({ document: null, embed: null, error: null }),
  update: {
    SucceededLoadProxyCanvas: ($, { document, embed }) => $.evolve({ document, embed, error: null }),
    LoadedProxyCanvasEmbed: ($, { embed }) => $.evolve({ embed, error: null }),
    FailedLoadProxyCanvas: ($, { reason }) => $.evolve({ error: reason }),
  },
  // Loads until the embed chunk (and sidecar, if `src` is set) or an error is in. A parent keys this component by `src`.
  subscriptions: ({ model, props }) => {
    const hasSrc = props.src !== undefined && props.src !== '';
    if (model.error !== null) return [];
    if (hasSrc) {
      return [model.document === null && loadSidecar(props.api, props.src!)];
    }
    return [model.embed === null && loadEmbedOnly()];
  },
  view: (h, model) => {
    const { id, canvasId, src, view, title } = h.props;
    if (model.error !== null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'canvas', 'data-source-id': id }).children(
        h.div.attrs({ 'data-docs-grip-anchor': '', class: 'font-medium text-destructive' }).children('Canvas failed to load'),
        h.div.class('mt-1').children(model.error),
      );
    }
    if (!src) {
      if (model.embed === null) {
        return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'canvas', 'data-source-id': id }).children('Loading canvas...');
      }
      return model.embed.render(h, { props: { id, canvasId, title, view } });
    }
    if (model.document === null || model.embed === null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'canvas', 'data-source-id': id }).children('Loading canvas...');
    }
    return model.embed.render(h, { key: src, props: { id, initialDocument: model.document, title, view } });
  },
});
