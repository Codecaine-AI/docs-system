import { PresetsPane } from "./_components/PresetsPane";
import { ColorsPane } from "./_components/ColorsPane";
import { TypographyPane } from "./_components/TypographyPane";
import { BackgroundPane } from "./_components/BackgroundPane";
import { ReferencesPane } from "./_components/ReferencesPane";
import { SurfacesPane } from "./_components/SurfacesPane";
import { AnnotatePane } from "./_components/AnnotatePane";
import type { RailH } from "../../../../messages";
import type { PaneBodyProps } from "../../types";

/** The body of a `theme.*` pane. */
export const ThemePane = (h: RailH, props: PaneBodyProps) => {
  switch (props.selectedId) {
    case "theme.presets": return PresetsPane(h, props);
    case "theme.colors": return ColorsPane(h, props);
    case "theme.typography": return TypographyPane(h, props);
    case "theme.background": return BackgroundPane(h, props);
    case "theme.references": return ReferencesPane(h, props);
    case "theme.surfaces": return SurfacesPane(h, props);
    case "theme.annotate": return AnnotatePane(h, props);
    default: return null;
  }
};
