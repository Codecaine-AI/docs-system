A theme changes registered document-surface roles while fixed system UI structure keeps tool identity steady. Theme folders are sparse, closed inputs, and the style rail layers user overrides above them. When served, one Global theme stored outside every repo sets the look every project renders. Implementation details live in Theming: Overview.

## Structure

Each theme folder holds one manifest and sparse component JSON files.

```
themes/
├── <id>/  # one theme folder whose name is the theme id
│   ├── components/  # sparse registered component values
│   │   └── code.json  # only code values that differ from the base
│   └── theme.json  # manifest: name, optional base and dark mode, font stacks, and rail defaults
└── default/  # the living Default theme
```

| Manifest field | Meaning |
| --- | --- |
| name | The theme label shown in the picker. |
| base | The built-in theme this folder layers over. |
| dark | The light or dark mode the theme declares. |
| fonts | Optional body, heading, code, and numeric stacks. |
| railDefaults | The theme's durable style-rail settings. |

## Theme Rules

### Closed Reach

Three rules bound what a theme folder can change.

- The `THEME_TOKEN_REGISTRY` allow-list bounds every component file and key a theme can target.

- Component files are sparse. An absent value falls through to the base theme and semantic contract.

- The loader ignores unknown files, unknown keys, and malformed mode values safely.

### Resolution and Selection

Resolution chains layers from the semantic contract up to the active style rail.

- Each folder layers over its named built-in base, and an unknown base stops the chain without error.

- A repo theme shadows a built-in theme with the same id.

- The id `global` is reserved, so the loader ignores any repo folder named `global`.

- Every theme resolves to a light and a dark value set. A single scalar value applies to both modes.

- Selecting a theme applies its mode, adopts its rail defaults, and saves the selection across sessions.

- Exported JSON files normalize on import, and invalid files leave active settings unchanged.

| Layer | Scope | Precedence |
| --- | --- | --- |
| Semantic contract | Fallback palette, roles, and geometry | Base |
| Theme folder | Registered role values, font stacks, and rail defaults | Over the semantic contract |
| Style rail | User values for exposed controls | Over the selected theme |
| System UI structure | Unregistered widths, row metrics, and framing | Fixed outside theme reach |

### The Global Theme

The Global theme uses reserved id `global` and lives at `<stateDirectory>/themes/global/` (default `~/.local/state/codecaine-docs/themes/global/`). It shares the theme-folder format and starts from stock defaults (18px Inter, 1.5 line height, 60ch text lane).

- **One look, edited from any project**

  - A style-rail change in any project saves to the Global theme. Every project shows the change on its next load, and open tabs of other projects on the same origin follow it without a reload.

  - The theme picker lists only **Global**, and the save button reads **Save global style**.

- **The server copy is the authority**

  - Projects share one browser cache under `docs-global:` keys for first-frame paint, and the server copy replaces it on load.

  - Until the Global theme is first saved, projects render the stock defaults. The first control change creates the theme.

  - Any read error other than a missing theme renders stock defaults and blocks writes. A transient server error cannot overwrite the shared theme.

- **Precedence**

  - While the Global theme is active, values resolve from Global and then from stock defaults. Repo themes stay out of the chain.

- **Hosts without a Global theme**

  - A standalone serve without a docs-service state folder keeps per-project theme selection, per-project caches, and repo themes.

  - A static export is read-only. It snapshots the Global theme when present, or the repo Default otherwise.

The Global theme shares the document's look. Workbench layout state stays with each project.

| State | Scope |
| --- | --- |
| Rail settings and component values | Shared through the Global theme |
| Light or dark mode | Shared through the Global theme |
| Rail collapse | Per project |
| Selected rail section | Per project |

> **Boundary: Repository themes are inactive for now** — Repo `themes/` folders stay on disk, but projects load only the Global theme while the host serves it.

### The Living Default

When no Global theme is served, `themes/default/` acts as the repo's living theme and autosaves every rail edit.

- Saved state stores every scalar rail setting for full restoration, while component JSON files stay sparse.

- Active rail overrides still win over the saved values.

- The repo copy is the durable authority. Browser-local state acts as a cache and fallback, never overriding values loaded from the repo.

- A fresh browser profile hydrates from the repo Default before autosave engages.

- A theme-locked serve applies the active theme unconditionally, hides the style rail, and rejects theme writes.

### The Customization Boundary

Registered colors, typography, global radius, document layout metrics, and component tokens follow the active theme. Unregistered chrome widths, row geometry, breakpoints, and interaction framing stay fixed so every project looks like the same tool.

## Design Rationale

Four principles shape the theme boundary.

- **Hand editing fails safely**

  - A typo or unsupported key cannot escape the closed vocabulary and change an arbitrary application property.

- **Default is adjustable by eye**

  - Visual feedback and automatic persistence make the repo's core look quick to tune without a manual export step.

- **Customization is bounded**

  - A theme can make the document its own without turning the surrounding workbench into a different product.

- **One reading look across projects**

  - Sharing one Global theme keeps every project visually consistent without copying edits across repos.
