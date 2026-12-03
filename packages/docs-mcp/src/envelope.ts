import type {
  AgentMutationEnvelope,
  ContinuationTokenKey,
  DocsCheckEnvelope,
  Issue,
} from "@codecaine-ai/docs-model";
import type { DocsToolContent, DocsToolResult } from "./tools";

/** Image content a result carries after its JSON text. Bytes never enter JSON or structuredContent. */
export const RESULT_IMAGES = Symbol("result images");

/**
 * Marks a reply whose `ok: false` means saved-with-issues (or check-with-issues),
 * NOT a refused tool call. `response()` omits `isError` when this symbol is set.
 */
export const SAVED_WITH_ISSUES = Symbol("saved with issues");

export type ContinuationTokens = Partial<Record<ContinuationTokenKey, string>>;

export function buildMutationEnvelope(input: {
  hash: string;
  issues?: readonly Issue[];
  tokens?: ContinuationTokens;
  images?: DocsToolContent[];
}): Record<string | symbol, unknown> {
  const issues = input.issues?.length ? [...input.issues] : undefined;
  const envelope: AgentMutationEnvelope = {
    ok: !issues,
    hash: input.hash,
    ...(issues ? { issues } : {}),
    ...pickTokens(input.tokens),
  };
  return {
    ...envelope,
    ...(issues ? { [SAVED_WITH_ISSUES]: true } : {}),
    ...(input.images?.length ? { [RESULT_IMAGES]: input.images } : {}),
  };
}

export function buildCheckEnvelope(input: {
  hash: string;
  issues?: readonly Issue[];
  advisory?: readonly Issue[];
}): Record<string | symbol, unknown> {
  const issues = input.issues?.length ? [...input.issues] : undefined;
  const advisory = input.advisory?.length ? [...input.advisory] : undefined;
  const envelope: DocsCheckEnvelope = {
    ok: !issues,
    hash: input.hash,
    ...(issues ? { issues } : {}),
    ...(advisory ? { advisory } : {}),
  };
  return {
    ...envelope,
    ...(issues ? { [SAVED_WITH_ISSUES]: true } : {}),
  };
}

function pickTokens(tokens?: ContinuationTokens): ContinuationTokens {
  if (!tokens) return {};
  const out: ContinuationTokens = {};
  for (const [key, value] of Object.entries(tokens)) {
    if (typeof value === "string" && value.length > 0) {
      out[key as ContinuationTokenKey] = value;
    }
  }
  return out;
}

export function formatToolResponse(result: Record<string | symbol, unknown>): DocsToolResult {
  const { [RESULT_IMAGES]: images, [SAVED_WITH_ISSUES]: savedWithIssues, ...data } = result;
  const record = data as Record<string, unknown>;
  const content: DocsToolContent[] = [
    { type: "text", text: JSON.stringify(record) },
    ...((images as DocsToolContent[] | undefined) ?? []),
  ];
  const isError = record.ok === false && !savedWithIssues;
  return {
    content,
    structuredContent: record,
    ...(isError ? { isError: true } : {}),
  };
}
