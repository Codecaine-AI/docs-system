// The two lucide icons the shell draws that docs-viewer's icon set (src/effect-ui/icons.ts)
// does not have, built with its LucideIcon helper. Shapes from lucide-react 0.563.0.
// docs-viewer exports no subpath for its icon helpers yet, so they are imported by path.
import type { View } from "@effect/ui";
import { LucideIcon } from "../../../../docs-viewer/src/effect-ui/icon";

export const FolderIcon = LucideIcon("folder", [
  ["path", { d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" }],
]);

export const SlidersHorizontalIcon = LucideIcon("sliders-horizontal", [
  ["path", { d: "M10 5H3" }],
  ["path", { d: "M12 19H3" }],
  ["path", { d: "M14 3v4" }],
  ["path", { d: "M16 17v4" }],
  ["path", { d: "M21 12h-9" }],
  ["path", { d: "M21 19h-5" }],
  ["path", { d: "M21 5h-7" }],
  ["path", { d: "M8 10v4" }],
  ["path", { d: "M8 12H3" }],
]);

/**
 * An icon as a view with no requirements. LucideIcon draws its shapes with
 * `h.el`, which types its requirements as unknown for any host element; these
 * are plain SVG elements that need no service. A slot's content keeps its
 * requirements, so an icon in a slot (the topbar's buttons) goes through this.
 */
export const PlainIcon = <M>(icon: View.Input<M, unknown>): View.Input<M> => icon as View.Input<M>;
