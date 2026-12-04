How the current docs-system code realizes the system design: how the source is organized and why key implementation choices were made. This section is a concise transition from the design into the code.

## Source Areas

- packages/: the workspace packages, from the document model and the backlinks index to the viewer, the workbench and the command-line dialect. Decisions live under Packages and its per-package children.

- packages/docs-workbench: the composition host where the server and viewer meet. Host-wiring decisions live under Workbench.

- external/ mounts five independently owned submodules: annotations, canvas, sequence, design-system, and prompt-kit. Boundary decisions live under External Canvas and Sequence.

- evals/: the quality-climb writer and its briefs, which UI Hill Climb calls through the adapter in hill-climb/. The method and the results live under Quality Climb.

- themes/: theme folders and component style knobs. Decisions live under Theming.

## Tier Contract

This tier maps the design to current code and records key implementation choices. System Design owns behavior, state models, and load-bearing schemas. The source files own file-local detail, and point-in-time reports stay outside the docs tree.

The **inclusion test** is that an entry helps the reader locate how the design is implemented or understand why the code is built this way.

Agents adding code either conform to the decisions recorded here or file a proposal to change them: never silently deviate.

The layer's shape, code links, and rationale follow the optional Code Mapping standard and the Layered layout in Layout Patterns.
