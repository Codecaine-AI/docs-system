This section maps the system design to live source code and records key implementation choices. Use it to find which workspace package or submodule owns each capability.

## Source Areas

Five top-level repo folders organize the packages, external submodules, themes, and quality-climb harness.

| Area | Path | Responsibility |
| --- | --- | --- |
| Workspace packages | `packages/` | Model, index, server, viewer, CLI, MCP, style, and publish packages. |
| Workbench host | `packages/docs-workbench` | Composition host joining docs-server, the Effect UI viewer, and PDF export. |
| External submodules | `external/` | Five submodules: annotations, canvas, design-system, prompt-kit, and sequence. |
| Quality climb | `evals/`, `hill-climb/` | Fixed AI writer, briefs, and UI Hill Climb adapter scripts. |
| Themes | `themes/` | Built-in theme folders and component style token defaults. |

Each area maps to a dedicated implementation page.

- Read Packages for workspace boundaries under packages/.

- Read Workbench for host wiring in packages/docs-workbench.

- Read External Canvas and Sequence for submodule boundaries under external/.

- Read Quality Climb for the writer in evals/ and the adapter in hill-climb/.

- Read Theming for built-in theme folders and style tokens under themes/.

## Tier Contract

The Implementation tier follows the Code Mapping standard and the Layered layout in Layout Patterns. Four rules govern every page in this tier.

- System Design owns behavior, state models, and schemas, while Implementation maps those contracts to source code.

- Source files own file-local detail, and point-in-time reports stay outside the docs tree.

- Every entry must help readers find where the design lives or understand why the code uses that shape.

- Contributors and agents must follow recorded decisions here or stage a proposal before changing them.
