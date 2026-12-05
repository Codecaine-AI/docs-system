This pure TypeScript package owns document schemas, the typed op kernel, the component registry, layout metrics, and Markdown projection. Source lives in packages/docs-model.

## Governed By

Six design pages define the contracts that this package enforces.

- Data Model defines the canonical document envelope, block tree, and serialization bytes.

- Block Vocabulary specifies the 24 block types, their props schemas, and their typed actions.

- Mutation Model and Lints and Checks govern the op kernel, inverse generation, and lint rules.

- Block Widths and Text Measurement govern lane caps and exact width measurement.

## Decisions

### Fixed Authority Modules

Each format contract lives in one module under packages/docs-model/src. Consumers import these modules instead of writing parallel validators or serializers.

| Module | Contract Owned |
| --- | --- |
| `doc-schema.ts` | Envelope, 24 block types, validation, traversal, and canonical serializer. |
| `doc-ops.ts` | Typed op kernel, block updates, and inverse op generation. |
| `annotations-schema.ts` | Annotation sidecar schema and stable target fingerprints. |
| `discovery.ts` | Agent discovery metadata and block capability descriptions. |
| `project-markdown.ts` | Markdown projection paired with delta conversion helpers. |

### Zero UI or Host Dependencies

The package imports zero browser UI frameworks, zero DOM libraries, and zero filesystem or HTTP modules. One validation and serialization path runs identically in browsers, Bun servers, and CLI commands.

- import-boundaries.test.ts rejects host-app imports and blocks React and TipTap imports across the package.

- Diagram imports from canvas and sequence use only their `/agent-schema` leaf entry points.

### Vertical Component Bundles and Boot Checks

Fifteen component bundles live under packages/docs-model/src/components, with shared primitives in `shared/`. Each bundle packs `manifest.ts`, `state.ts`, `actions/`, and `agent-view.ts` together.

- components/index.ts derives `COMPONENT_BY_TYPE`, `ACTION_REGISTRY`, and `EMPTY_STATE_BY_TYPE` from `ALL_COMPONENTS`.

- components/checks.ts validates full block-type coverage, unique actions, and valid blank states at import time.

- Canvas and sequence actions lift external schemas through `actions/lift.ts` and `shared/lift-diagram-operations.ts`.

- Text-carrying blocks edit through core ops, with `list-item.setChecked` as the sole typed props action exception.

### Layout Geometry and Text Measurement

Geometry constants and fit lints live under packages/docs-model/src/layout so viewers, PDF export, and lints never drift apart.

- metrics.ts defines the lane caps at stock body size: text 675 px, code 990 px, wide 1100 px, and full uncapped.

- block-width.ts, inline-measure.ts, and table-columns.ts feed the fit lints in rules.ts and lint/index.ts.

- Drift tests in docs-viewer and docs-workbench compare CSS variables against `metrics.ts`.

- Width checks call `@codecaine-ai/text-measure`, defaulting to an approximate table until a Bun host loads HarfBuzz.
