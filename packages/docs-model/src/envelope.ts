import { Type, type Static, type TObject, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const nonEmpty = Type.String({ minLength: 1 });

/**
 * One failed check on one block (or page/folder for doc- and tree-level checks).
 * No fix field: the authoring agent decides how to resolve the problem.
 */
export const IssueSchema = Type.Object(
  {
    check: nonEmpty,
    block: nonEmpty,
    problem: nonEmpty,
  },
  { additionalProperties: false },
);

export type Issue = Static<typeof IssueSchema>;

/** Base fields present on every page-mutating tool reply and on docs_check. */
export const AgentMutationEnvelopeBaseProperties = {
  ok: Type.Boolean(),
  hash: nonEmpty,
  issues: Type.Optional(Type.Array(IssueSchema, { minItems: 1 })),
  call_id: Type.Optional(nonEmpty),
} as const;

/** Minimal continuation tokens that specific mutating tools may include. */
export const ContinuationTokenProperties = {
  component_hash: Type.Optional(nonEmpty),
  patch_id: Type.Optional(nonEmpty),
  tree_hash: Type.Optional(nonEmpty),
  tree_change_id: Type.Optional(nonEmpty),
  blockId: Type.Optional(nonEmpty),
  src: Type.Optional(nonEmpty),
  creation_id: Type.Optional(nonEmpty),
} as const;

export type ContinuationTokenKey = keyof typeof ContinuationTokenProperties;

/** Build an exact outputSchema for a mutating tool with only its allowed continuation tokens. */
export function mutationEnvelopeSchema(
  tokens: readonly ContinuationTokenKey[] = [],
): TObject {
  const properties: Record<string, TSchema> = { ...AgentMutationEnvelopeBaseProperties };
  for (const key of tokens) {
    properties[key] = ContinuationTokenProperties[key];
  }
  return Type.Object(properties, { additionalProperties: false });
}

/** Full union envelope schema covering all allowed continuation tokens. */
export const AgentMutationEnvelopeSchema = Type.Object(
  {
    ...AgentMutationEnvelopeBaseProperties,
    ...ContinuationTokenProperties,
  },
  { additionalProperties: false },
);

export type AgentMutationEnvelope = Static<typeof AgentMutationEnvelopeSchema>;

/** Read-only check envelope: same base shape plus non-blocking advisory issues. */
export const DocsCheckEnvelopeSchema = Type.Object(
  {
    ...AgentMutationEnvelopeBaseProperties,
    advisory: Type.Optional(Type.Array(IssueSchema)),
  },
  { additionalProperties: false },
);

export type DocsCheckEnvelope = Static<typeof DocsCheckEnvelopeSchema>;

export function isAgentMutationEnvelope(value: unknown): value is AgentMutationEnvelope {
  return Value.Check(AgentMutationEnvelopeSchema, value);
}

export function isDocsCheckEnvelope(value: unknown): value is DocsCheckEnvelope {
  return Value.Check(DocsCheckEnvelopeSchema, value);
}
