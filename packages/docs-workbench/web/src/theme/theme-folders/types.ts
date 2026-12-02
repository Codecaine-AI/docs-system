import type { StyleRailSettings } from "../../shared/style-rail-settings";
import { Schema } from "effect"

export const ThemeModeValue = Schema.Union([Schema.String, Schema.Struct({ light: Schema.mutableKey(Schema.String), dark: Schema.mutableKey(Schema.String) })])
export type ThemeModeValue = typeof ThemeModeValue.Type

export const ThemeComponents = Schema.Record(Schema.String, Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(ThemeModeValue))))
export type ThemeComponents = typeof ThemeComponents.Type

/** Theme manifests may override any rail leaf without restating its siblings. */
export type StyleRailDefaults = {
  [Key in keyof StyleRailSettings]?: StyleRailSettings[Key] extends object
    ? DeepPartial<StyleRailSettings[Key]>
    : StyleRailSettings[Key];
};

type DeepPartial<Value> = Value extends object
  ? { [Key in keyof Value]?: DeepPartial<Value[Key]> }
  : Value;

// Port note (S-STRUCT): ThemeManifest stays a TypeScript type: it uses the generic type `Partial<Record<"body" | "heading" | "code" | "number", string>>`.
export type ThemeManifest = {
  name: string;
  /** Id of the theme this one layers over; missing token values fall through. */
  base?: string;
  /** Dark-mode flag applied when the theme is selected. */
  dark?: boolean;
  /** Font stacks written to the per-surface font tokens (custom stacks allowed). */
  fonts?: Partial<Record<"body" | "heading" | "code" | "number", string>>;
  /**
   * The repo-side style-rail settings file: this block IS where the rail's
   * knobs persist, and loading a theme installs it as the rail's BASELINE
   * (StyleRail.tsx setStyleRailBaseline) — what "default" means, what Reset
   * returns to, and what a --theme-locked serve or static export renders.
   * Browser localStorage is only a cache/fallback when this block is absent;
   * it never overrides a loaded repo value.
   */
  railDefaults?: StyleRailDefaults;
};

// Port note (S-STRUCT): ThemeDefinition stays a TypeScript type: it uses ThemeManifest, which stays a TypeScript type.
export type ThemeDefinition = {
  id: string;
  manifest: ThemeManifest;
  components: ThemeComponents;
  source: "builtin" | "repo";
};

export const ThemeTokenDefinition = Schema.Union([Schema.Struct({ vars: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))), kind: Schema.mutableKey(Schema.Literal("color")) }), Schema.Struct({
  vars: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  kind: Schema.mutableKey(Schema.Literal("length")),
  min: Schema.mutableKey(Schema.Number),
  max: Schema.mutableKey(Schema.Number),
  step: Schema.mutableKey(Schema.Number),
  /** px for most lengths; ch where the length is a count of mono glyphs (the ledger name column). */
  unit: Schema.mutableKey(Schema.Literals(["px", "ch"])),
  defaultValue: Schema.mutableKey(Schema.Number)
}), Schema.Struct({ vars: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))), kind: Schema.mutableKey(Schema.Literal("number")), min: Schema.mutableKey(Schema.Number), max: Schema.mutableKey(Schema.Number), step: Schema.mutableKey(Schema.Number), unit: Schema.mutableKey(Schema.optionalKey(Schema.Never)), defaultValue: Schema.mutableKey(Schema.Number) })])
export type ThemeTokenDefinition = typeof ThemeTokenDefinition.Type

