The reading surface renders a left-justified full-width page where each top-level block claims its own layout lane. Stable page furniture and navigation keep document context visible across modes. Each block family's own rendering stays in Block vocabulary.

## Structure

The workbench stock defaults in `DEFAULT_STYLE_RAIL_SETTINGS` define the document frame below. Every project starts from these values and layers the active theme described in Themes. A host without a saved Global theme reads the project's `themes/` folder or falls back to stock defaults.

| Control | Stock Default | Effect |
| --- | --- | --- |
| `--style-content-width` | `60ch` | Maximum text-lane measure |
| `--style-code-width` | `88ch` | Maximum code-lane measure |
| `--style-wide-width` | `1100px` | Maximum wide-lane width |
| `--style-content-margin` | `88px` | Horizontal content padding |
| `--style-content-top` | `24px` | Top offset before the page title |
| `--style-title-padding` | `20px` | Gap from the page title to the first block |
| `--style-content-bottom` | `24px` | Bottom run-out after the document |

## Surface Rules

Five rules govern the frame around the document body.

- **Per-block layout lanes**

  - Each top-level block claims a `text`, `code`, `wide`, or `full` lane, and the default is the text lane.

    - Every lane is left-justified on the shared content rail unless a per-block theme override explicitly centers it.

    - A lane is a maximum, so a block whose content is narrower than its lane shrinks to that content.

  - Secondary panes are layout siblings. Opening one pushes and reflows the document, and it never covers content.

- **Page title**

  - The title is fixed page furniture outside the editor and renderer, so users cannot select or drag it. `docPageTitle` reads `doc.json`'s title and falls back to the folder name in Title Case with domain acronyms uppercased.

  - It renders one visual step above a block H1 (`--ds-font-size-title`, 2.25rem) inside a text-lane wrapper so it wraps on the prose right edge.

  - Clicking the title edits `doc.json`'s title in place (Enter or blur commits, Escape reverts). The bundle folder name, URL, and inbound links stay unchanged.

- **Numbered navigation**

  - The sidebar walks the numbered bundle tree in the reading order defined by Numbering.

- **Reference peek**

  - A plain doc-reference click opens a right-docked, read-only view of the target.

  - The next reference click, including one inside the peek, replaces the target. Escape closes the peek.

  - Cmd/Ctrl-click and every source reference navigate fully.

  - The peek is a secondary document with the same typography and vertical rhythm as the main page, plus narrower horizontal padding.

- **Backlinks**

  - A plain "Referenced by" footer renders in edit mode and static exports when inbound links are present. Each link opens the owning bundle for a unique referencing source path.

## PDF Export

The live workbench exposes Export beside the sidebar title. The dialog opens with the current page checked and ZIP of PDFs selected. Checkboxes select pages or whole folders, and Select section selects a parent page with its descendants.

| Export Aspect | Contract |
| --- | --- |
| Page scope | Reads 1 to 100 saved pages in sidebar order. One page can span multiple A4 sheets. |
| Combined PDF | Starts each page on a new sheet and numbers the whole file continuously. |
| Separate PDFs | Prefixes each download with a sequence number and the page's final path segment. |
| ZIP archive | Stores each page at its docs-root-relative path plus .pdf, keeping numbered folders. |
| Print rendering | Omits editor controls, uses light colors, draws static diagrams, expands disclosures, and turns code annotations into notes. |
| Embedded media and errors | Prints HTML without scripts and notes videos. Missing sidecars, external assets, or tall HTML stop the batch with an error. |

The dialog shows progress and download links when the export completes. Cancel stops the client batch, though an in-flight server render completes first. Static exports omit PDF export.

## Design Rationale

Four choices keep reading steady across modes and panes.

- **One reading rhythm**

  - The document keeps one measure and typography across its main modes, so changing modes does not redefine the reading surface.

  - The peek reuses that rhythm because it is a secondary document, not a different class of content.

- **Context stays visible**

  - A pushed layout keeps the document visible while a secondary pane is open.

  - A reference peek lets the reader inspect a target without leaving the source. Explicit gestures still select full navigation.

- **Navigation identity stays synchronized**

  - Both `DocPage` and `DocPeekPanel` call `docPageTitle` in `packages/docs-viewer/src/render/doc-title.ts`, so main and peek titles never drift.

  - Editing the shown title updates only `doc.json`, so URLs and inbound links stay stable during casual renames.

- **The text lane follows a book's measure**

  - The text lane is `60ch` (675px at 18px Inter), holding about 79 characters. That measure matches the reference book line of about 80 characters in Typography and Fonts.

Cross-doc linking governs the division between tree navigation and substantive reference links.
