The visual system defines the shared contract for the document surface. Semantic tokens name visual roles, typography assigns faces by reading role, and themes tune those roles without changing fixed system UI structure. Components read the contract instead of branching on light or dark mode. Implementation details live in Theming: Overview.

## Visual Contract

Six specifications cover tokens, typography, themes, syntax colors, lanes, and text measurement.

- Tokens

  - Palette-to-semantic resolution, the shared corner radius, editor accent, and coupled row geometry.

- Typography and Fonts

  - Body, heading, code, and numeric roles, the bundled Inter and IBM Plex Mono faces, and the stock reading metrics.

- Themes

  - The closed customization boundary, sparse theme folders, overlay precedence, the shared Global theme, and the living Default.

- Code Colors From Your Editor

  - The syntax roles that color every code surface from your VS Code or Cursor theme, and the colors of inline code chips.

- Block Widths and Lanes

  - The text, code, and wide lanes, their stock pixel widths, and how blocks and table columns size inside them.

- Text Measurement

  - How layout lints and diagram layouts measure text without rendering, and when their widths are exact.
