Every block type belongs to one `ComponentBundle` that combines a closed TypeBox state schema, typed actions, and a markdown `agentView`. Fourteen component families in `ALL_COMPONENTS` partition all 23 types in `DOC_BLOCK_TYPES`, detailed per type in Block Vocabulary.

**Block design contract card**

| Contract | Source | Stored Path | Hash Scope | Write Path |
| --- | --- | --- | --- | --- |
| `ComponentBundle` | `model types.ts` | Compiled in ALL_COMPONENTS | Boot-checked (`assertComponentRegistry`) | Static export via `GET /api/blocks` |
| Local `ComponentAction` (46) | `model index.ts` | Block in `doc.json` | `expected_hash` (canonical) | `componentAction` via `applyDocOpsToBundle` |
| Forwarded `ComponentAction` (9) | `server store.ts` | Linked canvas or sequence sidecar | `expected_hash` + `expected_component_hash` | `forwardCanvasAction` / `forwardSequenceAction` |

## Component Bundle Contract

Each family registers four model parts inside `@codecaine-ai/docs-model`, while `EMPTY_STATE_BY_TYPE` derives blank insert props directly from every closed schema.

**ComponentBundle** — packages/docs-model/src/components/types.ts#ComponentBundle

```
manifest: ComponentManifest  # Family identity, owned block types, summary, and optional authoring guidance.
  name: string  # Component folder name, discovery key, and viewer mirror key.
  ownedTypes: readonly DocBlockType[]  # Block types owned by this family. Together all bundles partition `DOC_BLOCK_TYPES`.
  description: string  # Agent-facing summary served verbatim by `buildBlocksDiscovery`.
  authoring?: { whenToUse: string; example: string; docsPath: string }  # Selection guidance (`whenToUse`, `example`, `docsPath`) for the authoring catalog.
states: Partial<Record<DocBlockType, BlockStateDefinition>>  # Per-type state definitions checked as total over `ownedTypes` at boot.
  <blockType>: BlockStateDefinition  # Closed schema, text capability flag, and optional semantic check for one block type.
    schema: TObject  # Closed TypeBox object schema (`additionalProperties: false`) used for validation and `EMPTY_STATE_BY_TYPE`.
    carriesText: boolean  # True when blocks of this type hold inline `DeltaSpan[]` text.
    check?: (props: Record<string, unknown>, basePath: string) => DocValidationIssue[]  # Optional semantic check run after schema validation, reporting issues relative to `basePath`.
actions: readonly ComponentAction[]  # Typed `<blockType>.<verb>` mutations with TypeBox `params` and either local `apply` or `forward: { authority }`.
agentView: (block: DocBlock, ctx: ProjectionContext) => string | null  # Projects one block into deterministic markdown for agents. Returns `null` to omit the block.
```

```json
{
  "manifest": {
    "name": "state-shape",
    "ownedTypes": [
      "state-shape"
    ],
    "description": "Typed field tree with a source pointer and JSON example.",
    "authoring": {
      "whenToUse": "Document a persisted or in-memory record.",
      "example": "Define DocDocument and its fields.",
      "docsPath": "10-system-design/40-block-vocabulary/40-structured-reference/10-state-shape"
    }
  },
  "states": {
    "state-shape": {
      "schema": "StateShapeState (additionalProperties: false)",
      "carriesText": false,
      "check": "checkSiblingNames and JSON.parse on example"
    }
  },
  "actions": [
    "state-shape.addField",
    "state-shape.updateField",
    "state-shape.removeField",
    "state-shape.setExample"
  ],
  "agentView": "projectStateShape(block, ctx) -> markdown"
}
```

Two browser-side companions consume the same block state outside the model package.

- Doc Renderer descriptors live in `packages/docs-viewer/src/render/block-registry.ts` and are documented in Human Surface.

- Bounded theming knobs live in `packages/docs-workbench/web/src/shared/style-rail-settings/` and are documented in Style Rail.

## Surface Fan-Out and Boot Checks

One registered `ComponentBundle` fans out to viewer rendering on the human side and `agentView` plus action dispatch on the agent side.

```
ComponentBundle Registry [model] — packages/docs-model/src/components/index.ts · ALL_COMPONENTS, EMPTY_STATE_BY_TYPE, ACTION_REGISTRY
↓ supplies schemas & actions
── `assertComponentRegistry` enforces exact 23-type partitioning, closed TypeBox schemas, `<type>.<verb>` keys, and `KNOWN_AUTHORITIES`. Import-time `EMPTY_STATE_BY_TYPE` checks every derived blank with `checkStateProps`. ──
Dual-Surface Fan-Out [surfaces]
  Human Viewer & Theme Knobs [react] — packages/docs-viewer/src/render/block-registry.ts · DocBlockDescriptor & style-rail tokens
  Agent View & Action Dispatch [runtime] — packages/docs-model/src/discovery.ts · agentView, buildBlocksDiscovery, ACTION_REGISTRY
── `buildRegistry` in `packages/docs-viewer/src/render/block-registry.ts` throws at import time if viewer descriptors drift from `DOC_BLOCK_TYPES`. ──
```

## Local and Forwarded Actions

`ACTION_REGISTRY` holds 55 actions across 14 families and 23 block types, split into 46 local `apply` actions and 9 forwarded sidecar actions. `GET /api/blocks` calls `buildBlocksDiscovery` (`schemaVersion: 2`) to serve `{ ops, components }` while omitting `forward` so authority routing stays in-process.

**Local apply versus forwarded authority actions**

| Aspect | Local apply Action (46) | Forwarded Action (9) |
| --- | --- | --- |
| Definition | `apply(block, params)` returning `ComponentActionResult` | `forward: { authority }` in `KNOWN_AUTHORITIES` (canvas, sequence) |
| Live count | 46 actions across 12 non-diagram families | 6 canvas actions and 3 sequence actions |
| Execution path | Runs pure in applyOps as a shallow-merge props patch with inverse ops | Routed in docs-server to forwardCanvasAction or forwardSequenceAction |
| Batching rule | Combines with other DocOp items inside one atomic batch | Must be sent alone (one op on POST /api/ops or a dedicated MCP tool) |
| Hash precondition | `expected_hash` on canonical doc.json | `expected_hash` on doc.json plus `expected_component_hash` on the sidecar |
| Discovery payload | Included in GET /api/blocks with action, description, and params | Included in GET /api/blocks without forward metadata |

The two calls below contrast a local action on `docs/10-guides/20-retries` with a forwarded sequence action that guards both files.

**Local versus forwarded action dispatch**

```
[action] state-shape.setExample(path: string, blockId: string, expected_hash: string, params: object) -> ApplyDocOpsResult  # Updates a state-shape block's JSON example inside doc.json through componentAction. Rejects invalid JSON with status 400, stale expected_hash with 409, and foreign draft locks with 423.
  path: string  # Bundle path of the target page.
  blockId: string  # Target state-shape block ID in doc.json.
  expected_hash: string  # Current SHA-256 hash of canonical doc.json.
  params: object  # Action payload validated against the setExample TypeBox schema.
    example: string | null  # Valid JSON text for the example pane, or null to remove the example.
  Example call:
    docs_state_shape_set_example({
      project: "docs-system-79bdfb95",
      path: "10-guides/20-retries",
      blockId: "b-shape",
      expected_hash: "a1b2c3d4e5f6",
      params: { example: "{\"delaySeconds\": 30}" },
    })
  Returns ApplyDocOpsResult:
    ok: true | false  # True when the props patch validated and persisted.
    hash?: string  # Only when ok is true. New SHA-256 hash of canonical doc.json.
    patch_id?: string  # Only when ok is true. Patch ledger ID recorded for undo.
    detail?: string  # Only when ok is false. Refusal reason for 400, 409, or 423.
  Example:
    {
      "ok": true,
      "hash": "f7e8d9c0b1a2",
      "patch_id": "p-901"
    }
[action] sequence.setProgram(path: string, blockId: string, expected_hash: string, expected_component_hash: string, params: object) -> ForwardSequenceActionResult  # Forwards a whole-program rewrite to the sequence authority for the block's .sequence.json sidecar. Must be sent alone and checks both expected_hash on doc.json and expected_component_hash on the sidecar.
  path: string  # Bundle path containing the sequence block.
  blockId: string  # Target sequence block ID whose src points to the sidecar.
  expected_hash: string  # Current SHA-256 hash of canonical doc.json.
  expected_component_hash: string  # Current SHA-256 hash of the .sequence.json sidecar from docs_component_read.
  params: object  # Whole-program payload forwarded to sequence_apply_patch.
    program: string  # Complete sequence program text replacing every participant and item.
  Example call:
    docs_sequence_set_program({
      project: "docs-system-79bdfb95",
      path: "10-guides/20-retries",
      blockId: "b-seq",
      expected_hash: "a1b2c3d4e5f6",
      expected_component_hash: "9988776655aa",
      params: { program: "Client -> Server: retry after 30s" },
    })
  Returns ForwardSequenceActionResult:
    ok: true | false  # True when both hash preconditions passed and the sidecar saved.
    sequenceHash?: string  # Only when ok is true. New SHA-256 hash of the sequence sidecar.
    patchId?: string  # Only when ok is true. Patch ledger ID recorded for sidecar undo.
    detail?: string  # Only when ok is false. Refusal reason for 400, 409, or 423.
  Example:
    {
      "ok": true,
      "sequenceHash": "1122334455bb",
      "patchId": "p-902"
    }
```

## Adding a Block Type

Registering a new block type follows five ordered phases across the model registry, viewer descriptors, theme knobs, and boot checks.

```process-outline
Add a Block Type
     -> Register Schema and Empty State
          -> Add the block type string to DOC_BLOCK_TYPES in packages/docs-model/src/doc-schema.ts.
          -> Define a closed TypeBox BlockStateDefinition and optional check function in packages/docs-model/src/components/<family>/state.ts.
          > EMPTY_STATE_BY_TYPE derives blank insert props from required schema keys and validates them at import time.
     -> Add Typed Actions
          -> Define <type>.<verb> actions with TypeBox params using local apply or a KNOWN_AUTHORITIES forward target.
          -> Export the ComponentBundle in ALL_COMPONENTS inside packages/docs-model/src/components/index.ts.
     -> Implement Agent View
          -> Implement agentView(block, ctx) to project the block state into deterministic markdown.
          > Return null only when the block intentionally emits no markdown.
     -> Register Viewer Descriptor and Theme Knobs
          -> Register a DocBlockDescriptor in packages/docs-viewer/src/render/block-registry.ts with layout and React renderers.
          -> Declare bounded theme knobs in packages/docs-workbench/web/src/shared/style-rail-settings/ instead of hardcoded colors.
     -> Verify Boot Checks and Goldens
          -> Run make typecheck and make test-changed to verify assertComponentRegistry, EMPTY_STATE_BY_TYPE, and buildRegistry.
          -> Update discovery and projection goldens, then confirm GET /api/blocks serves the new type and actions.
```

## Proposed Extensions

> **INFO: Proposed: Unified Feedback & Sub-Profiles** — Agent Mutation Feedback Envelope proposes an `AgentMutationEnvelope` that returns domain lints and inline visual renders across visual blocks. Upcoming chart kinds and canvas diagram families will register as typed sub-profiles inside this closed component contract.
