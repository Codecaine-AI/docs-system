// generated from web/src/_components/StyleRailOverlay/index.tsx@bcf1eb32d260535c15d9d5c447eeb46d2b0ce696f99adfdff843595e2cdb1b6c
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { StyleRailSettings } from "../../shared/style-rail-settings"

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

export type StyleRailOverlayProps = { settings: StyleRailSettings; dark: boolean };

export const StyleRailOverlay = <M>(h: Html.H<M>, { settings, dark }: StyleRailOverlayProps) => {
  const { grain } = settings;
  if (!grain.enabled) return null;
  const blend = grain.blendMode === "auto" ? (dark ? "screen" : "overlay") : grain.blendMode;
  const bias =
    blend === "multiply"
      ? { scale: 0.45, offset: 0.55 }
      : blend === "screen"
        ? { scale: 0.45, offset: 0 }
        : { scale: 1, offset: 0 };
  const slope = grain.contrast * bias.scale;
  const intercept = ((1 - grain.contrast) / 2) * bias.scale + bias.offset;
  return (
    h.div.attr("aria-hidden", "true").class("docs-grain-layer").children(h.svg.class("h-full w-full").attr("focusable", "false").attr("preserveAspectRatio", "none").children(h.filter.attr("id", "docs-grain-filter").attr("color-interpolation-filters", "sRGB").children(h.el("feTurbulence").attr("basefrequency", viewAttr(String(grain.frequency))).attr("numoctaves", "2").attr("seed", "7").attr("stitchtiles", "stitch").attr("type", "fractalNoise"), h.el("feColorMatrix").attr("type", "saturate").attr("values", "0"), h.el("feComponentTransfer").children(h.el("feFuncR").attr("type", "linear").attr("slope", viewAttr(String(slope))).attr("intercept", viewAttr(String(intercept))), h.el("feFuncG").attr("type", "linear").attr("slope", viewAttr(String(slope))).attr("intercept", viewAttr(String(intercept))), h.el("feFuncB").attr("type", "linear").attr("slope", viewAttr(String(slope))).attr("intercept", viewAttr(String(intercept))), h.el("feFuncA").attr("type", "linear").attr("slope", "0").attr("intercept", "1"))), h.rect.attr("filter", "url(#docs-grain-filter)").attr("height", "100%").attr("width", "100%")))
  );
}
