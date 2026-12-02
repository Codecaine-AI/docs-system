// generated from src/components/interaction-surface/InteractionSurfaceDocsBlock.tsx@6e160305b48c3c191ed2bd20a3c531017def657f9831667a3518f0fc9a1ced80
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { isCallFormName, type Field } from "@codecaine-ai/docs-model"
import { monoBreaks } from "../mono-breaks"
import { tokenizeExampleCall, tokenizeSigType } from "./signature-tokens"

// TODO(port:V-CHILD) InteractionSurfaceBlock: the child <DescriptionsSwitch> from ../state-shape/field-ledger has no ported view

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

export type InteractionSurfaceParam = Field;

export type InteractionSurfaceOperation = {
  name: string;
  description?: string;
  params?: InteractionSurfaceParam[];
  returns?: string;
  /** Explicit documentation of output fields and a JSON example; never inferred from the type name. */
  returnShape?: { fields: Field[]; example?: string };
  /** Authored code text of one example invocation; never inferred. */
  exampleCall?: string;
  kind?: "action" | "query" | "event";
};

const RETURNS_ARROW = "→";

const ELIDED_PARAMS = "…";

export const PunctToken = <M>(h: Html.H<M>, { text }: { text: string }) => {
  return h.span.attr("data-sig-token", "punct").children(viewChild(text));
}

export const QualifiedName = <M>(h: Html.H<M>, { name }: { name: string }) => {
  if (isCallFormName(name)) return h.span.attr("data-sig-token", "name").children(viewChild(tokenizeExampleCall(name).flatMap(({ tokens }) => tokens).map((token, index) => token.kind === "space" ? token.text : h.span.key(String(index)).attr("data-sig-token", viewAria(token.kind)).children(viewChild(token.text)))));
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return h.span.attr("data-sig-token", "name").children(viewChild(name));
  const receiver = name.slice(0, dot).split(".");
  return h.span.attr("data-sig-token", "name").children(viewChild(receiver.map((segment, index) => h.span.key(String(index)).children(h.span.attr("data-sig-token", "receiver").children(viewChild(segment)), h.span.attr("data-sig-token", "punct").children(".")))), viewChild(name.slice(dot + 1)));
}

export const TypeToken = <M>(h: Html.H<M>, { text }: { text: string }) => {
  return h.span.attr("data-sig-token", "type").children(viewChild(tokenizeSigType(text).map((token, index) => token.kind === "space" ? token.text : h.span.key(String(index)).attr("data-sig-token", viewAria(token.kind)).children(viewChild(monoBreaks(token.text))))));
}

export const SignatureTailTokens = <M>(h: Html.H<M>, { operation }: { operation: InteractionSurfaceOperation }) => {
  return h.span.attr("data-operation-tail", "true").children(viewChild(!isCallFormName(operation.name) && h.span.attr("data-operation-params", "true").children(PunctToken(h, { text: "(" }), viewChild(operation.params?.length ? h.span.attr("data-sig-token", "elided").children(viewChild(ELIDED_PARAMS)) : null), PunctToken(h, { text: ")" }))), viewChild(operation.returns && [" ", h.span.attr("data-sig-token", "returns").attr("data-operation-returns", "true").children(viewChild(RETURNS_ARROW), " ", TypeToken(h, { text: operation.returns }))]));
}
