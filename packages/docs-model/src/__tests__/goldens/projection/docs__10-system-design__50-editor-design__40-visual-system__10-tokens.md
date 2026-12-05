Tokens define the visual contract between palette, theme, and rendered surface. They carry mode-aware colors, shared corner sharpness, component rules, and coupled row metrics to every consumer. Per-block appearance stays in Block vocabulary.

## Structure

Four layers carry raw design-system values to components without mode branches.

| Layer | Owns | Example |
| --- | --- | --- |
| Palette | Raw light and dark values from @codecaine-ai/design-system | --palette-accent |
| Semantic tokens | Surface, role, and component meaning | --docs-editor-accent |
| Consumers | Rendered styles without mode branches | var(--docs-editor-accent, #2383e2) |
| Theme and rail sources | Registered overrides for semantic values | Inline rail values outrank theme values |

## Token Rules

### Semantic Before Consumption

Every visual value enters components through a named semantic token.

- Raw colors stay in the palette.

- Semantic variables name the role with the `--docs-<component>-<part>` pattern.

- Consumers read semantic variables only. Light and dark mode never produce a branch at the use site.

- Zebra and rule tokens belong to the component or shared surface whose geometry they control. Similar values do not create shared ownership.

### One Corner Radius

The semantic contract sets `--radius` to `var(--ds-radius-base)` (2px at stock) and exposes a 0 to 16px range in 1px steps. Every Tailwind `rounded-*` step and component corner token resolves directly to `var(--radius)`.

| Role | Resolution |
| --- | --- |
| Tailwind rounded-xs through rounded-4xl | var(--radius) (2px at stock) |
| Block frames (code, table, callout, image, video, file-tree) | var(--radius) |
| Structured-table handle | var(--docs-table-handle-radius) -> var(--radius) |
| Block highlight and drop cursor | var(--docs-highlight-radius) and var(--docs-dropcursor-radius) -> var(--radius) |

Only pills and circles (`rounded-full`) and canvas shape geometry stay exempt from `--radius`.

> **Named deviation** — The `docs-system-classic` repo theme sets a 4px global radius and overrides highlight and drop-cursor radii to 1px. Stock defaults and `themes/default` keep every corner at 2px.

### Editor Accent

The fixed semantic token `--docs-editor-accent` gives selection outlines, drop indicators, focus rings, and drag furniture a full-strength accent. Background-wash colors are too pale for this job.

| Mode | Value |
| --- | --- |
| Light (--ds-light-color-accent) | #0078df |
| Dark (--ds-dark-color-accent) | #4493f8 |
| Host-neutral consumer fallback | #2383e2 |

> **Boundary: Editor accent is not a theme key** — `--docs-editor-accent` resolves through `--docs-accent` and stays outside `THEME_TOKEN_REGISTRY`, so themes cannot override editor chrome accent independently.

### Coupled Row Geometry

The code block locks line rows, zebra stripes, gutters, and annotation overlays to one token: `--docs-code-line-height` (stock 21px from `--ds-line-height-code`). All four layers read that token together so overlays stay aligned when the value changes.

Three principles keep tokens predictable across modes and components.

## Design Rationale

- **Mode changes stop at the semantic layer**

  - A consumer names what a value means once. Palette and theme changes re-resolve behind that name.

- **Sharpness travels across the surface**

  - Application framing and embedded document objects inherit one visual sharpness instead of drifting component by component.

- **Geometry stays fixed when interaction depends on it**

  - Sharing one row-height token keeps annotation overlays aligned with code rows at every scale.
