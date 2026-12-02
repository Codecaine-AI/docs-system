import { describe, expect, test } from "bun:test";
import { DEFAULT_STYLE_RAIL_SETTINGS, type StyleRailSettings } from "../../shared/style-rail-settings";
import { componentHtml } from "../../../../../docs-viewer/src/effect-ui/testing/mount";
import { grainRecipe, StyleRailOverlay } from "./index";

const grain = (patch: Partial<StyleRailSettings["grain"]>): StyleRailSettings => ({
  ...DEFAULT_STYLE_RAIL_SETTINGS,
  grain: { ...DEFAULT_STYLE_RAIL_SETTINGS.grain, ...patch },
});

describe("StyleRailOverlay", () => {
  test("draws nothing while grain is off, and the full-viewport layer while it is on", async () => {
    expect(await componentHtml(StyleRailOverlay, { settings: grain({ enabled: false }), dark: false })).toBe("");
    expect(await componentHtml(StyleRailOverlay, { settings: grain({ enabled: true }), dark: false })).toBe(
      // main's markup: the filter primitives come from the DrawGrainFilter mount.
      '<div aria-hidden="true" class="docs-grain-layer"><svg class="h-full w-full" focusable="false" preserveAspectRatio="none">'
        + '<filter id="docs-grain-filter" color-interpolation-filters="sRGB">'
        + '<feTurbulence baseFrequency="0.8" numOctaves="2" seed="7" stitchTiles="stitch" type="fractalNoise"></feTurbulence>'
        + '<feColorMatrix type="saturate" values="0"></feColorMatrix><feComponentTransfer>'
        + '<feFuncR type="linear" slope="1.3" intercept="-0.15000000000000002"></feFuncR>'
        + '<feFuncG type="linear" slope="1.3" intercept="-0.15000000000000002"></feFuncG>'
        + '<feFuncB type="linear" slope="1.3" intercept="-0.15000000000000002"></feFuncB>'
        + '<feFuncA type="linear" slope="0" intercept="1"></feFuncA></feComponentTransfer></filter>'
        + '<rect filter="url(#docs-grain-filter)" height="100%" width="100%"></rect></svg></div>',
    );
  });

  test("biases the noise next to the blend's neutral point; auto blends screen in dark mode, overlay in light", () => {
    const base = { ...DEFAULT_STYLE_RAIL_SETTINGS.grain, frequency: 0.8, contrast: 2 };
    expect(grainRecipe({ ...base, blendMode: "overlay" }, false)).toEqual({ frequency: "0.8", slope: "2", intercept: "-0.5" });
    expect(grainRecipe({ ...base, blendMode: "multiply" }, false)).toEqual({ frequency: "0.8", slope: "0.9", intercept: String(-0.5 * 0.45 + 0.55) });
    expect(grainRecipe({ ...base, blendMode: "screen" }, false)).toEqual({ frequency: "0.8", slope: "0.9", intercept: String(-0.5 * 0.45) });
    expect(grainRecipe({ ...base, blendMode: "auto" }, true)).toEqual(grainRecipe({ ...base, blendMode: "screen" }, false));
    expect(grainRecipe({ ...base, blendMode: "auto" }, false)).toEqual(grainRecipe({ ...base, blendMode: "overlay" }, false));
  });
});
