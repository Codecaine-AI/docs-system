The style rail is the right-docked inspector for tuning active values from Themes without leaving the workbench. Its mirrored layout keeps controls next to the document and navigation on the outer edge. This page defines the rail's geometry, navigation roster, override signals, reset scope, and control rules.

## Structure

> **Decision: Mirrored Two-Pane Split** — The detail pane sits on the left beside the document, and the navigation rail sits flush on the right edge. Both panes scroll independently as flat surfaces.

| Region | Position | Geometry |
| --- | --- | --- |
| Expanded inspector | Right-docked shell sibling above 800px | Clamped between 23.5rem and min(46rem, 50vw), leaving 22.5rem for the document column |
| Detail pane | Left, beside the document | The grid width left after the navigation rail (minmax(0, 1fr)) |
| Navigation rail | Right, at the screen edge | 13rem fixed width |
| Closed inspector | Hidden off-canvas | Re-opened from the topbar Style button |

Six flat groups in `STYLE_RAIL_GROUPS` organize all 32 destinations with no nested navigation levels.

- **Theme**

  - Presets, Colors, Typography, Background, Surfaces, and Annotate.

- **Layout**

  - Transitions, Sidebar, Editor, Side peek, and Scrollbar.

- **Content types**

  - Four content-type groups hold 21 panes. Combined with 6 Theme panes and 5 Layout panes, `STYLE_RAIL_GROUPS` defines 32 destinations.

    - Rich text holds Paragraph, Heading, List item, Callout, Divider, Image, Video, and References.

    - Code holds Code, Inline code, and Linked panels.

    - Structure holds Structured table, File tree, Call stack & component tree, State shape, and Interaction surface.

    - Diagrams holds Sequence, Canvas, Process Outline, Stack, and Chart.

  - Each destination opens one detail pane directly, and group headers add no extra click.

## Rail Rules

Six rules keep styling fast, transparent, and safe to reset.

- **Every control is reachable in two clicks**

  - Open the panel. Then select a navigation item.

  - Every subgroup in the selected pane stays expanded with no accordions or chevrons.

- **Every override leaf belongs to one pane**

  - The rail derives override state by comparing active settings against defaults and the token registry rather than storing duplicate state.

  - A value shown as a convenience in another pane still contributes to only its owning pane. Counts cannot double-count it.

  - Light or dark mode is a mode selection, not an override leaf, and does not enter the counts.

  - **Override state is visible at three levels**

    - A control row carries a hollow dot at its default and a filled dot when overridden.

    - A block navigation item shows its override count. Other navigation items show a presence dot.

    - The detail header reports No overrides, 1 override, or the exact plural count.

- **A default value is semantic absence**

  - At stock default, `styleRailVars` removes the inline custom property so the active theme stylesheet stays authoritative.

  - A stored length or number equal to its registry default does not count as an override.

- **Resets stay within their named scope**

  - A color-row reset clears that color and returns it to the theme value.

  - Reset {block} to theme appears only when the pane has an effective override. It deletes only that block's component override record.

  - List item also restores its marker and indent settings because those leaves belong to the List item pane.

  - Reset Surfaces tokens to theme clears only registered Surfaces component tokens and keeps independent surface knobs intact.

  - Reset to defaults restores the full repo baseline from `getStyleRailBaseline`.

- **The rail edits the shared Global theme**

  - While the Global theme is active, every change saves to it and reaches every project. The save button reads **Save global style**.

  - Rail collapse and the selected pane stay per project.

  - If the Global theme cannot be read for any reason other than being missing, the rail stops saving.

- **Component controls are registry-driven and kind-aware**

  - Color tokens render color inputs with a return-to-theme action when `styleRailColorControls()` is enabled. When hidden (the default), stored colors stay saved without overriding design-system tokens.

  - Length and number tokens render sliders from registry minimum, maximum, step, unit, and default metadata.

  - A registered token appears automatically inside an existing component pane.

> **Decision** — Navigation rows show only an icon, a label, and override status with no value previews. Colors and Typography share that same row shape.

> **Decision: Navigation classification is explicit** — The token registry supplies controls inside a pane, while `STYLE_RAIL_GROUPS` explicitly classifies each destination with its icon, label, and group. Registering a theme file alone creates no rail destination.

## Design Rationale

Five choices keep repeated theme tuning predictable.

- **The mirrored split preserves reach and working width**

  - The controls stay beside the surface they change, while stable navigation occupies the panel's outer edge.

  - The 13rem rail fits labels and badges without crowding controls, and the 46rem ceiling keeps dense panes legible on wide screens.

- **Shallow navigation serves repeated tuning**

  - Styling is a comparison loop. A fixed destination and fully expanded controls keep each adjustment within the same short path.

- **Derived status cannot drift from the values**

  - Rows, navigation, and pane headers answer from one attribution model, so their signals agree after every change and reset.

- **Defaults return authority to the theme**

  - Removing the inline value lets later theme changes flow through instead of leaving a hidden local value in charge.

- **Registry-driven controls keep extension bounded**

  - Declared token metadata drives every slider and picker, so block components add no custom rail widgets.
