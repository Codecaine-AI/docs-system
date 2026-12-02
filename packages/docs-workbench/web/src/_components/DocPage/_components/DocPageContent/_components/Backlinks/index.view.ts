// generated from web/src/_components/DocPage/_components/DocPageContent/_components/Backlinks/index.tsx@e8dc9af2f8176418fe29fa0a5ebcdb75095228f327c4b0dbf29ac1695f500d43
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { BacklinkRow } from "../../../../../../data/api"
import type { WorkbenchMode } from "../../../../types"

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

type BacklinksProps = {
  isStatic: boolean;
  mode: WorkbenchMode;
  backlinks: BacklinkRow[];
};

export const Backlinks = <M>(h: Html.H<M>, { isStatic, mode, backlinks }: BacklinksProps) => {
  return (
(isStatic || mode === "edit") && backlinks.length > 0 && (
              h.footer.class("mt-10 border-t pt-4").children(h.div.class("text-ui-xs font-medium uppercase tracking-micro text-muted-foreground").children("Referenced by"), h.ul.class("mt-2 space-y-1").children(viewChild([...new Set(backlinks.map((row) => row.sourcePath))].map((sourcePath) => {
                    // Index sources are doc.json / canvas sidecar file paths;
                    // link to the owning bundle folder.
                    const owningBundle = sourcePath
                      .replace(/\/assets\/canvases\/[^/]+$/i, "")
                      .replace(/\/doc\.json$/i, "");
                    return (
                      h.li.key(String(sourcePath)).children(h.a.attr("href", viewAttr(`#/${owningBundle}`)).class("font-mono text-ui-xs text-primary underline underline-offset-2").children(viewChild(sourcePath)))
                    );
                  }))))
            )
  );
}
