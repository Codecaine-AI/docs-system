import { Subscription, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import type { SequenceDocument } from '@codecaine-ai/sequence/schema';
import { Effect, Schema, Stream } from 'effect';
import type { StandaloneSequenceEmbed as StandaloneSequenceEmbedComponent } from '../../docs-workbench/web/src/shared/_components/SequenceEmbed';
import type { DraftApi } from './draft-api';
import { PROXY_FRAME_CLASS } from './ProxyCanvas';

type SequenceEmbedModule = typeof import('./sequence-embed.chunk');
let sequenceChunkPromise: Promise<SequenceEmbedModule> | null = null;
const loadSequenceChunk = (): Effect.Effect<SequenceEmbedModule, Error> =>
  Effect.tryPromise({
    try: () => (sequenceChunkPromise ??= import('./sequence-embed.chunk')),
    catch: (error) => {
      sequenceChunkPromise = null;
      return error instanceof Error ? error : new Error(String(error));
    },
  });

/** Plain object wrapper so Effect UI's `$.evolve` never treats a callable component as a state-updater function. */
export type SequenceEmbedBox = { readonly render: typeof StandaloneSequenceEmbedComponent };

/** A sequence reference of a sequence block, with `src` already bundle-canonical. */
const ProxySequenceProps = Schema.Struct({
  /** The draft API the sidecar loads through. It compares by identity. */
  api: Schema.declare((value: unknown): value is DraftApi => typeof value === 'object' && value !== null),
  id: Schema.String,
  sequenceId: Schema.optional(Schema.String),
  src: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
});
type ProxySequenceProps = typeof ProxySequenceProps.Type;

/** A validated sequence document: it has no data encoding here, so it compares by identity. */
const SequenceDocumentData = Schema.declare(
  (value: unknown): value is SequenceDocument => typeof value === 'object' && value !== null,
);

/** The lazy-loaded sequence embed wrapper: compares by identity. */
const SequenceEmbedData = Schema.declare(
  (value: unknown): value is SequenceEmbedBox => typeof value === 'object' && value !== null && 'render' in value,
);

const ProxySequenceModel = Schema.Struct({
  document: Schema.NullOr(SequenceDocumentData),
  embed: Schema.NullOr(SequenceEmbedData),
  error: Schema.NullOr(Schema.String),
});

export const ProxySequenceMessage = UiSchema.TaggedEnum({
  SucceededLoadProxySequence: { document: SequenceDocumentData, embed: SequenceEmbedData },
  LoadedProxySequenceEmbed: { embed: SequenceEmbedData },
  FailedLoadProxySequence: { reason: Schema.String },
});

/** Loads the sequence chunk and sidecar in parallel, validates the document, then ends. */
const loadSidecar = (api: DraftApi, src: string) =>
  Subscription.make('ProxySequenceSidecar', src, (current) => Stream.fromEffect(
    Effect.all([api.sequence(current), loadSequenceChunk()], { concurrency: 2 }).pipe(Effect.match({
      onFailure: (error) => ProxySequenceMessage.FailedLoadProxySequence({ reason: error.message }),
      onSuccess: ([{ sequence }, chunk]) => {
        const validation = chunk.validateSequenceDocument(sequence);
        return validation.ok
          ? ProxySequenceMessage.SucceededLoadProxySequence({ document: sequence as SequenceDocument, embed: { render: chunk.StandaloneSequenceEmbed } })
          : ProxySequenceMessage.FailedLoadProxySequence({ reason: validation.errors.join('; ') });
      },
    })),
  ));

/** Loads only the lazy sequence embed chunk for a block with no sidecar `src`. */
const loadEmbedOnly = () =>
  Subscription.make('ProxySequenceEmbedChunk', 'embed', () => Stream.fromEffect(
    loadSequenceChunk().pipe(Effect.match({
      onFailure: (error) => ProxySequenceMessage.FailedLoadProxySequence({ reason: error.message }),
      onSuccess: (chunk) => ProxySequenceMessage.LoadedProxySequenceEmbed({ embed: { render: chunk.StandaloneSequenceEmbed } }),
    })),
  ));

const ProxySequenceDef = Html.component({
  name: 'ProxySequence',
  props: ProxySequenceProps,
  model: ProxySequenceModel,
  message: ProxySequenceMessage,
});

/**
 * The draft editor's sequence embed: it lazily loads the sequence viewer chunk
 * (and the sidecar through the draft API when `src` is set), then hands the
 * validated document to the Docs app's embed. A parent keys it by `src`, so a
 * new `src` loads again.
 */
export const ProxySequence = ProxySequenceDef.make({
  init: () => ({ document: null, embed: null, error: null }),
  update: {
    SucceededLoadProxySequence: ($, { document, embed }) => $.evolve({ document, embed, error: null }),
    LoadedProxySequenceEmbed: ($, { embed }) => $.evolve({ embed, error: null }),
    FailedLoadProxySequence: ($, { reason }) => $.evolve({ error: reason }),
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
    const { id, sequenceId, src, title } = h.props;
    if (model.error !== null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'sequence', 'data-source-id': id }).children(
        h.div.attrs({ 'data-docs-grip-anchor': '', class: 'font-medium text-destructive' }).children('Sequence failed to load'),
        h.div.class('mt-1').children(model.error),
      );
    }
    if (!src) {
      if (model.embed === null) {
        return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'sequence', 'data-source-id': id }).children('Loading sequence...');
      }
      return model.embed.render(h, { props: { id, sequenceId, title } });
    }
    if (model.document === null || model.embed === null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'sequence', 'data-source-id': id }).children('Loading sequence...');
    }
    return model.embed.render(h, { key: src, props: { id, initialDocument: model.document, title } });
  },
});
