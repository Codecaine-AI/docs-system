import { Subscription, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { validateInteractiveCanvasDocument, type InteractiveCanvasDocument } from '@codecaine-ai/canvas/schema';
import { Effect, Schema, Stream } from 'effect';
import { StandaloneCanvasEmbed } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed';
import type { DraftApi } from './draft-api';

/** The frame of the loading and failure cards, as the Docs app's embed draws its cards. */
export const PROXY_FRAME_CLASS = 'not-prose my-4 rounded-[var(--radius)] border bg-background p-4 text-[length:var(--ds-font-size-ui-lg)] text-muted-foreground';

/** A canvas reference of a canvas block, with `src` already bundle-canonical. */
export const ProxyCanvasProps = Schema.Struct({
  /** The draft API the sidecar loads through. It compares by identity. */
  api: Schema.declare((value: unknown): value is DraftApi => typeof value === 'object' && value !== null),
  id: Schema.String,
  canvasId: Schema.optional(Schema.String),
  src: Schema.optional(Schema.String),
  view: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
});
export type ProxyCanvasProps = typeof ProxyCanvasProps.Type;

/** A validated canvas document: it has no data encoding here, so it compares by identity. */
const CanvasDocumentData = Schema.declare(
  (value: unknown): value is InteractiveCanvasDocument => typeof value === 'object' && value !== null,
);

export const ProxyCanvasModel = Schema.Struct({
  document: Schema.NullOr(CanvasDocumentData),
  error: Schema.NullOr(Schema.String),
});

export const ProxyCanvasMessage = UiSchema.TaggedEnum({
  SucceededLoadProxyCanvas: { document: CanvasDocumentData },
  FailedLoadProxyCanvas: { reason: Schema.String },
});

/** Loads a canvas sidecar through the draft API and validates it: one message, then the Stream ends. */
const loadSidecar = (api: DraftApi, src: string) =>
  Subscription.make('ProxyCanvasSidecar', src, (current) => Stream.fromEffect(
    api.canvas(current).pipe(Effect.match({
      onFailure: (error) => ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: error.message }),
      onSuccess: ({ canvas }) => {
        const validation = validateInteractiveCanvasDocument(canvas);
        return validation.ok
          ? ProxyCanvasMessage.SucceededLoadProxyCanvas({ document: validation.document })
          : ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: validation.issues.map((issue) => issue.message).join('; ') });
      },
    })),
  ));

const ProxyCanvasDef = Html.component({
  name: 'ProxyCanvas',
  props: ProxyCanvasProps,
  model: ProxyCanvasModel,
  message: ProxyCanvasMessage,
});

/**
 * The draft editor's canvas embed: it loads the sidecar through the draft
 * API, then hands the validated document to the Docs app's embed. A block
 * with no `src` goes to the embed as it is. A parent keys it by `src`, so a
 * new `src` loads again.
 */
export const ProxyCanvas = ProxyCanvasDef.make({
  init: () => ({ document: null, error: null }),
  update: {
    SucceededLoadProxyCanvas: ($, { document }) => $.evolve({ document, error: null }),
    FailedLoadProxyCanvas: ($, { reason }) => $.evolve({ error: reason }),
  },
  // Loads until the sidecar or its error is in. A parent keys this component by `src`.
  subscriptions: ({ model, props }) => [
    props.src !== undefined && props.src !== '' && model.document === null && model.error === null && loadSidecar(props.api, props.src),
  ],
  view: (h, model) => {
    const { id, canvasId, src, view, title } = h.props;
    if (!src) return StandaloneCanvasEmbed(h, { props: { id, canvasId, title, view } });
    if (model.error !== null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'canvas', 'data-source-id': id }).children(
        h.div.attrs({ 'data-docs-grip-anchor': '', class: 'font-medium text-destructive' }).children('Canvas failed to load'),
        h.div.class('mt-1').children(model.error),
      );
    }
    if (model.document === null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'canvas', 'data-source-id': id }).children('Loading canvas...');
    }
    return StandaloneCanvasEmbed(h, { key: src, props: { id, initialDocument: model.document, title, view } });
  },
});

