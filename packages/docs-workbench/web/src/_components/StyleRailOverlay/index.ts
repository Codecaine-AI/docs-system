import { Component, Mount } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { Fragment, type ViewAttrs } from "../../../../../docs-viewer/src/effect-ui/view";
import type { StyleRailSettings } from "../../shared/style-rail-settings";

/** The rail's settings: normalized JSON, crossing as it is. */
const StyleRailSettingsData = Schema.declare(
  (value: unknown): value is StyleRailSettings => typeof value === "object" && value !== null,
);

const StyleRailOverlayProps = Schema.Struct({ settings: StyleRailSettingsData, dark: Schema.Boolean });
export type StyleRailOverlayProps = typeof StyleRailOverlayProps.Type;

const SVG = "http://www.w3.org/2000/svg";

const SVG_ATTRS: ViewAttrs = { class: "h-full w-full", focusable: "false", preserveAspectRatio: "none" };

/** The noise recipe: the turbulence frequency and the linear transfer every color channel takes. */
const GrainArgs = { frequency: Schema.String, slope: Schema.String, intercept: Schema.String };

/**
 * Fills the grain `<filter>` with its primitives and keeps their numbers on
 * the rail's settings. The SVG filter primitives (feTurbulence and the rest)
 * have no builder on `h`, so the mount creates them in the SVG namespace.
 */
const DrawGrainFilter = Mount.make(
  "DrawGrainFilter",
  { args: GrainArgs },
  (filter: SVGFilterElement, args, changes) => {
    const make = (tag: string, attrs: Readonly<Record<string, string>>) => {
      const element = document.createElementNS(SVG, tag);
      for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
      return element;
    };
    const turbulence = make("feTurbulence", {
      baseFrequency: args.frequency,
      numOctaves: "2",
      seed: "7",
      stitchTiles: "stitch",
      type: "fractalNoise",
    });
    const channels = ["feFuncR", "feFuncG", "feFuncB"].map((tag) =>
      make(tag, { type: "linear", slope: args.slope, intercept: args.intercept })
    );
    const transfer = make("feComponentTransfer", {});
    // feTurbulence emits noisy alpha too; the layer is made opaque so the
    // blend result depends only on the luminance above.
    transfer.append(...channels, make("feFuncA", { type: "linear", slope: "0", intercept: "1" }));
    filter.append(turbulence, make("feColorMatrix", { type: "saturate", values: "0" }), transfer);
    return Stream.runForEach(changes, ({ frequency, slope, intercept }) =>
      Effect.sync(() => {
        turbulence.setAttribute("baseFrequency", frequency);
        for (const channel of channels) {
          channel.setAttribute("slope", slope);
          channel.setAttribute("intercept", intercept);
        }
      })).pipe(Effect.as(Component.noop));
  },
);

/** The noise numbers for the grain settings and the page's light or dark mode. */
export const grainRecipe = (grain: StyleRailSettings["grain"], dark: boolean) => {
  // Static noise, the original recipe. Overlay is symmetric around the
  // base, so it gets plain mid-gray-centered noise. Multiply can only
  // darken and screen can only lighten, so for those the noise is biased
  // into the band next to the blend's neutral point (just below white for
  // multiply, just above black for screen) — the static lands without
  // shifting the page's average luminance.
  const blend = grain.blendMode === "auto" ? (dark ? "screen" : "overlay") : grain.blendMode;
  const bias =
    blend === "multiply"
      ? { scale: 0.45, offset: 0.55 }
      : blend === "screen"
        ? { scale: 0.45, offset: 0 }
        : { scale: 1, offset: 0 };
  const slope = grain.contrast * bias.scale;
  const intercept = ((1 - grain.contrast) / 2) * bias.scale + bias.offset;
  return { frequency: String(grain.frequency), slope: String(slope), intercept: String(intercept) };
};

/**
 * Full-viewport SVG turbulence grain (ported from ccbcu's
 * DashboardStyleOverlay). Opacity/blend come from the CSS vars;
 * frequency/contrast bind here.
 */
export const StyleRailOverlay = Html.component({
  name: "StyleRailOverlay",
  props: StyleRailOverlayProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { settings, dark } = h.props;
    // Off, the overlay draws nothing: no element of its own.
    const layer = settings.grain.enabled
      ? [h.div.attrs({ "aria-hidden": "true", class: "docs-grain-layer" }).children(
        h.svg.attrs(SVG_ATTRS).children(
          h.filter
            .attrs({ id: "docs-grain-filter", "color-interpolation-filters": "sRGB" })
            .onMount(DrawGrainFilter(grainRecipe(settings.grain, dark))),
          h.rect.attrs({ filter: "url(#docs-grain-filter)", height: "100%", width: "100%" }),
        ),
      )]
      : [];
    return Fragment(h, { slots: { children: layer } });
  },
});
