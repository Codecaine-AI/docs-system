import type { Html } from "@effect/ui/html";
import type { SiteConfig } from "../../data/api";
import { docTitleFromPath } from "../../shared/doc-title";

export type TopbarTitleOptions = {
  readonly path: string | null;
  readonly siteTitle: SiteConfig["title"];
};

/** The topbar h1's content: the old DocPage header's breadcrumb above the page title, or the site title. */
export const TopbarTitle = <M>(h: Html.H<M>, { path, siteTitle }: TopbarTitleOptions) =>
  path
    ? [
      h.span.attrs({ class: "docs-topbar-crumb", title: path, "aria-hidden": "true" }).children(`docs/${path}`),
      h.span.class("docs-topbar-page").children(docTitleFromPath(path)),
    ]
    : siteTitle ?? "Docs";
