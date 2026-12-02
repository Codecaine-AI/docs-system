// generated from web/src/_components/TopbarTitle/index.tsx@bc0824d9a9c0cb5bba9862d8ad3717ad2f00f2391b2919158e9ba82f5b1bf51e
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { SiteConfig } from "../../data/api"
import { docTitleFromPath } from "../../shared/doc-title"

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

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

export type TopbarTitleProps = {
  path: string | null;
  siteTitle: SiteConfig["title"];
};

export const TopbarTitle = <M>(h: Html.H<M>, { path, siteTitle }: TopbarTitleProps) => {
  return path ? (
    [h.span.class("docs-topbar-crumb").attr("title", viewAttr(path)).attr("aria-hidden", "true").children("docs/", viewChild(path)), h.span.class("docs-topbar-page").children(viewChild(docTitleFromPath(path)))]
  ) : (
    siteTitle ?? "Docs"
  );
}
