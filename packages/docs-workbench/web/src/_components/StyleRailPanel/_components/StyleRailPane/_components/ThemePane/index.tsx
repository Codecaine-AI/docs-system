import type { ComponentType } from "react";
import type { StyleRailPaneId } from "../../../../nav";
import { PresetsPane } from "./_components/PresetsPane";
import { ColorsPane } from "./_components/ColorsPane";
import { TypographyPane } from "./_components/TypographyPane";
import { BackgroundPane } from "./_components/BackgroundPane";
import { ReferencesPane } from "./_components/ReferencesPane";
import { SurfacesPane } from "./_components/SurfacesPane";
import { AnnotatePane } from "./_components/AnnotatePane";
import type { PaneBodyProps } from "../../types";

export const THEME_PANE_BODIES = {
  "theme.presets": PresetsPane,
  "theme.colors": ColorsPane,
  "theme.typography": TypographyPane,
  "theme.background": BackgroundPane,
  "theme.surfaces": SurfacesPane,
  "theme.annotate": AnnotatePane,
  "theme.references": ReferencesPane,
} satisfies Record<Extract<StyleRailPaneId, `theme.${string}`>, ComponentType<PaneBodyProps>>;
