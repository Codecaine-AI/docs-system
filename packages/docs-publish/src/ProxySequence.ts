import { Subscription, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { validateSequenceDocument, type SequenceDocument } from '@codecaine-ai/sequence/schema';
import { Effect, Schema, Stream } from 'effect';
import { StandaloneSequenceEmbed } from '../../docs-workbench/web/src/shared/_components/SequenceEmbed';
import type { DraftApi } from './draft-api';
import { PROXY_FRAME_CLASS } from './ProxyCanvas';

/** A sequence reference of a sequence block, with `src` already bundle-canonical. */
export const ProxySequenceProps = Schema.Struct({
  /** The draft API the sidecar loads through. It compares by identity. */
  api: Schema.declare((value: unknown): value is DraftApi => typeof value === 'object' && value !== null),
  id: Schema.String,
  sequenceId: Schema.optional(Schema.String),
  src: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
});
export type ProxySequenceProps = typeof ProxySequenceProps.Type;

/** A validated sequence document: it has no data encoding here, so it compares by identity. */
const SequenceDocumentData = Schema.declare(
  (value: unknown): value is SequenceDocument => typeof value === 'object' && value !== null,
);

export const ProxySequenceModel = Schema.Struct({
  document: Schema.NullOr(SequenceDocumentData),
  error: Schema.NullOr(Schema.String),
});

export const ProxySequenceMessage = UiSchema.TaggedEnum({
  SucceededLoadProxySequence: { document: SequenceDocumentData },
  FailedLoadProxySequence: { reason: Schema.String },
});

/** Loads a sequence sidecar through the draft API and validates it: one message, then the Stream ends. */
const loadSidecar = (api: DraftApi, src: string) =>
  Subscription.make('ProxySequenceSidecar', src, (current) => Stream.fromEffect(
    api.sequence(current).pipe(Effect.match({
      onFailure: (error) => ProxySequenceMessage.FailedLoadProxySequence({ reason: error.message }),
      onSuccess: ({ sequence }) => {
        const validation = validateSequenceDocument(sequence);
        return validation.ok
          ? ProxySequenceMessage.SucceededLoadProxySequence({ document: sequence as SequenceDocument })
          : ProxySequenceMessage.FailedLoadProxySequence({ reason: validation.errors.join('; ') });
      },
    })),
  ));

const ProxySequenceDef = Html.component({
  name: 'ProxySequence',
  props: ProxySequenceProps,
  model: ProxySequenceModel,
  message: ProxySequenceMessage,
});

/**
 * The draft editor's sequence embed: it loads the sidecar through the draft
 * API, then hands the validated document to the Docs app's embed. A block
 * with no `src` goes to the embed as it is. A parent keys it by `src`, so a
 * new `src` loads again.
 */
export const ProxySequence = ProxySequenceDef.make({
  init: () => ({ document: null, error: null }),
  update: {
    SucceededLoadProxySequence: ($, { document }) => $.evolve({ document, error: null }),
    FailedLoadProxySequence: ($, { reason }) => $.evolve({ error: reason }),
  },
  // Loads until the sidecar or its error is in. A parent keys this component by `src`.
  subscriptions: ({ model, props }) => [
    props.src !== undefined && props.src !== '' && model.document === null && model.error === null && loadSidecar(props.api, props.src),
  ],
  view: (h, model) => {
    const { id, sequenceId, src, title } = h.props;
    if (!src) return StandaloneSequenceEmbed(h, { props: { id, sequenceId, title } });
    if (model.error !== null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'sequence', 'data-source-id': id }).children(
        h.div.attrs({ 'data-docs-grip-anchor': '', class: 'font-medium text-destructive' }).children('Sequence failed to load'),
        h.div.class('mt-1').children(model.error),
      );
    }
    if (model.document === null) {
      return h.section.attrs({ class: PROXY_FRAME_CLASS, 'data-docs-block-type': 'sequence', 'data-source-id': id }).children('Loading sequence...');
    }
    return StandaloneSequenceEmbed(h, { key: src, props: { id, initialDocument: model.document, title } });
  },
});

