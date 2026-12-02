// generated from src/components/state-shape/field-ledger.tsx@526dfe017ea18da30227633d4fcdf72fc23bfd7c9af76f634d0f14c6c288670a
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { tokenizeSigType } from "../interaction-surface/signature-tokens"
import { monoBreaks } from "../mono-breaks"

// TODO(port:V-ATTR) FieldType: a spread of props onto <span>
// TODO(port:V-VIEW) FieldName: it uses Fragment from React
// TODO(port:V-CHILD) StaticFieldRow: the child <DescribedName> from ../described-name has no ported view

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

export const TypeMemberTokens = <M>(h: Html.H<M>, { text, camel = false }: { text: string; camel?: boolean }) => {
  return [viewChild(tokenizeSigType(text).map((token, index) => {
    if (token.kind === "space") return token.text;
    if (token.kind === "type-name") return [viewChild(monoBreaks(token.text, { camel }))].flat();
    const role = token.kind === "boolean" || token.kind === "null" ? "keyword" : token.kind;
    return h.span.key(String(index)).attr("data-type-tok", viewAria(role)).children(viewChild(monoBreaks(token.text)));
  }))].flat();
}
