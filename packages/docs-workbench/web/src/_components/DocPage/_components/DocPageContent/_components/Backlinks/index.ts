import type { Html } from "@effect/ui/html";
import type { BacklinkRow } from "../../../../../../data/api";
import type { WorkbenchMode } from "../../../../types";

export type BacklinksOptions = {
  readonly isStatic: boolean;
  readonly mode: WorkbenchMode;
  readonly backlinks: ReadonlyArray<BacklinkRow>;
};

/** The "Referenced by" footer: one link per source, to the bundle that owns it. Edit mode and static pages only. */
export const Backlinks = <M>(h: Html.H<M>, { isStatic, mode, backlinks }: BacklinksOptions) => {
  if (!(isStatic || mode === "edit") || backlinks.length === 0) return null;
  return h.footer.key("backlinks").class("mt-10 border-t pt-4").children(
    h.div.class("text-ui-xs font-medium uppercase tracking-micro text-muted-foreground").children("Referenced by"),
    h.ul.class("mt-2 space-y-1").children(
      [...new Set(backlinks.map((row) => row.sourcePath))].map((sourcePath) => {
        // Index sources are doc.json / canvas sidecar file paths: link to the owning bundle folder.
        const owningBundle = sourcePath.replace(/\/assets\/canvases\/[^/]+$/i, "").replace(/\/doc\.json$/i, "");
        return h.li.key(sourcePath).children(
          h.a
            .attr("href", `#/${owningBundle}`)
            .class("font-mono text-ui-xs text-primary underline underline-offset-2")
            .children(sourcePath),
        );
      }),
    ),
  );
};
