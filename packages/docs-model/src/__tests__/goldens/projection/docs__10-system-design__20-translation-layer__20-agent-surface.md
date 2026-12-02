The agent surface is transport-agnostic, using `docs-mcp` as the primary protocol for live agent sessions and `docs-cli` as the shell companion for scripts and CI. This page defines the read projection, typed mutation contract, vision previews, and prose style gate.

## Inside the Agent Surface

Every agent editing task runs through four gated stages over docs-mcp. Step through the interactive figure below to inspect the exact calls, feedback fields, and completion gates.

> **HTML: Inside the Agent Surface**

```html-embed
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
:root {
  --ds-color-surface-page: #fdfdfd;
  --ds-color-surface-panel: #f8f8f7;
  --ds-color-surface-sunken: color-mix(in srgb, #1f1f1f 5%, #f8f8f7);
  --ds-color-code-bg: color-mix(in srgb, #ebeced 30%, transparent);
  --ds-color-text-ink: #1f1f1f;
  --ds-color-text-body: #2a2a2a;
  --ds-color-text-muted: #666562;
  --ds-color-text-faint: #9b9a97;
  --ds-color-border-default: #e6e5e3;
  --ds-color-border-subtle: #efeeec;
  --ds-color-code-border: #e6e5e3;
  --ds-color-blue-soft: #ddebf1;
  --ds-color-blue-text: #0b6e99;
  --ds-color-blue-solid: #0b6e99;
  --ds-color-violet-soft: #eae4f2;
  --ds-color-violet-text: #6940a5;
  --ds-color-green-soft: #e2efe6;
  --ds-color-green-line: color-mix(in srgb, #287c55 38%, #f8f8f7);
  --ds-color-green-text: #26744f;
  --ds-color-green-solid: #287c55;
  --ds-color-amber-soft: #f5ecd7;
  --ds-color-amber-text: #945d00;
  --ds-color-red-soft: #fbe4e4;
  --ds-color-red-text: #c62121;
  --ds-font-family-sans: Inter, ui-sans-serif, system-ui, sans-serif;
  --ds-font-family-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --ds-font-size-ui-xs: 12px;
  --ds-font-size-ui-sm: 13px;
  --ds-font-weight-medium: 500;
  --ds-font-weight-semibold: 600;
  --ds-radius-pill: 9999px;
  --ds-border-width-hairline: 1px;
  --ds-shadow-card: 0 0 0 1px #0000000f, 0 1px 2px -1px #0000000f, 0 2px 4px 0 #0000000a;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ds-color-surface-page: #0d1117;
    --ds-color-surface-panel: #151b23;
    --ds-color-surface-sunken: color-mix(in srgb, #f0f6fc 5%, #151b23);
    --ds-color-code-bg: #1e1e1e;
    --ds-color-text-ink: #f0f6fc;
    --ds-color-text-body: #d1d9e0;
    --ds-color-text-muted: #9198a1;
    --ds-color-text-faint: #656c76;
    --ds-color-border-default: #3d444d;
    --ds-color-border-subtle: #262c36;
    --ds-color-code-border: #3c3c3c;
    --ds-color-blue-soft: color-mix(in srgb, #4493f8 13%, #151b23);
    --ds-color-blue-text: #4493f8;
    --ds-color-blue-solid: #4493f8;
    --ds-color-violet-soft: color-mix(in srgb, #ab7df8 13%, #151b23);
    --ds-color-violet-text: #ab7df8;
    --ds-color-green-soft: color-mix(in srgb, #3fb950 13%, #151b23);
    --ds-color-green-line: color-mix(in srgb, #3fb950 45%, #151b23);
    --ds-color-green-text: #3fb950;
    --ds-color-green-solid: #3fb950;
    --ds-color-amber-soft: color-mix(in srgb, #d29922 14%, #151b23);
    --ds-color-amber-text: #e3b341;
    --ds-color-red-soft: color-mix(in srgb, #f85149 13%, #151b23);
    --ds-color-red-text: #f85b53;
    --ds-shadow-card: 0 0 0 1px #ffffff14;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; font-family: var(--ds-font-family-sans); color: var(--ds-color-text-body); font-size: var(--ds-font-size-ui-sm); line-height: 1.45; }
.wrap { padding: 12px 2px 6px; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.caption { font-size: var(--ds-font-size-ui-xs); color: var(--ds-color-text-muted); }
.tabs { display: inline-flex; gap: 2px; padding: 2px; background: var(--ds-color-surface-sunken); border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); border-radius: 6px; }
.tab { appearance: none; border: 0; background: transparent; color: var(--ds-color-text-muted); font: var(--ds-font-weight-medium) var(--ds-font-size-ui-xs)/1 var(--ds-font-family-sans); padding: 6px 10px; border-radius: 4px; cursor: pointer; }
.tab[aria-selected="true"] { background: var(--ds-color-surface-page); color: var(--ds-color-text-ink); box-shadow: var(--ds-shadow-card); }
.grid { display: grid; grid-template-columns: 1fr 1.25fr; gap: 12px; }
@media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
.card { background: var(--ds-color-surface-panel); border: var(--ds-border-width-hairline) solid var(--ds-color-border-default); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; }
.head { display: flex; align-items: center; justify-content: space-between; padding: 8px 11px; background: var(--ds-color-surface-page); border-bottom: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); }
.title { font-size: 11px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; color: var(--ds-color-text-muted); }
.pill { font-family: var(--ds-font-family-mono); font-size: 11px; padding: 2px 7px; border-radius: var(--ds-radius-pill); font-weight: 500; }
.pill.blue { background: var(--ds-color-blue-soft); color: var(--ds-color-blue-text); }
.pill.green { background: var(--ds-color-green-soft); color: var(--ds-color-green-text); }
.pill.amber { background: var(--ds-color-amber-soft); color: var(--ds-color-amber-text); }
.pill.red { background: var(--ds-color-red-soft); color: var(--ds-color-red-text); }
.body { padding: 11px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
.code { font-family: var(--ds-font-family-mono); font-size: 11.5px; background: var(--ds-color-code-bg); border: var(--ds-border-width-hairline) solid var(--ds-color-code-border); border-radius: 6px; padding: 8px 10px; white-space: pre-wrap; word-break: break-word; color: var(--ds-color-text-ink); }
.row { display: flex; align-items: center; justify-content: space-between; padding: 6px 9px; background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); border-radius: 6px; font-size: 12px; }
.row.ok { border-color: var(--ds-color-green-line); background: var(--ds-color-green-soft); color: var(--ds-color-green-text); font-weight: 500; }
.row.err { background: var(--ds-color-red-soft); color: var(--ds-color-red-text); font-weight: 500; }
.preview-box { background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-default); border-radius: 6px; padding: 8px 10px; }
.note { font-size: 11.5px; color: var(--ds-color-text-muted); }
</style>
</head>
<body>
<div class="wrap">
  <div class="bar">
    <div class="caption" id="cap">Every agent edit task follows four gated stages through docs-mcp.</div>
    <div class="tabs" role="tablist">
      <button class="tab" role="tab" aria-selected="true" data-stage="begin">1. Begin &amp; Unlock</button>
      <button class="tab" role="tab" aria-selected="false" data-stage="read">2. Read &amp; Project</button>
      <button class="tab" role="tab" aria-selected="false" data-stage="mutate">3. Mutate &amp; Feedback</button>
      <button class="tab" role="tab" aria-selected="false" data-stage="check">4. Gate &amp; Finish</button>
    </div>
  </div>
  <div class="grid" id="grid"></div>
</div>
<script>
const STAGES = {
  begin: {
    cap: 'A task pins the current guidance snapshot with docs_begin and unlocks writes by reading topic "style".',
    reqPill: ['session setup', 'blue'], resPill: ['write-gated', 'green'],
    req: `<div class="code">1. docs_capabilities()\n2. docs_begin({ project: "docs-system" })\n3. docs_guidance({ task_id, topic: "style" })</div><div class="note">Optional topics (standards-*, components, sequence-writing) load on demand.</div>`,
    res: `<div class="row ok"><span>task_id pinned</span><code>t-8f2a...</code></div><div class="row ok"><span>topic "style" read</span><span>writes unlocked</span></div><div class="row err"><span>Write before style?</span><span>403 Refused</span></div><div class="note">First touch of any page pins its baseline so docs_check gates only violations this task introduced.</div>`
  },
  read: {
    cap: 'docs_read delivers compact deterministic Markdown paired with stable block IDs, expected_hash, and current lints.',
    reqPill: ['query', 'blue'], resPill: ['DocReadPayload', 'green'],
    req: `<div class="code">docs_read({\n  project: "docs-system",\n  path: "10-system-design/20-translation-layer"\n})</div><div class="note">CLI equivalent: <code>docs-cli render &lt;path&gt;</code> for scripts and grep.</div>`,
    res: `<div class="code">expected_hash: "H2"\nmarkdown: "Every page lives in a doc.json bundle..."\ndoc.blocks["intro"]: { type: "paragraph", ... }\nlint: { phase: "complete", blocking: [] }</div><div class="note"><code>html</code> blocks project fenced source and prose claims; visual blocks carry bundle-relative sidecar paths.</div>`
  },
  mutate: {
    cap: 'Every mutation returns ok, the next expected_hash, structured findings, and a next directive (plus inline PNG for Sequence).',
    reqPill: ['typed op', 'blue'], resPill: ['DocWriteFeedback', 'green'],
    req: `<div class="code">docs_apply_ops({\n  path, expected_hash: "H2", task_id,\n  ops: [{ type: "updateBlock", blockId: "intro", ... }]\n})</div><div class="note">Tree ops (<code>docs_create</code>, <code>docs_move</code>) also return live <code>tree_health</code>.</div>`,
    res: `<div class="row ok"><span>ok: true · expected_hash: "H3"</span><span>0 style_findings</span></div><div class="preview-box"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><strong style="font-size:11.5px">Visual Feedback</strong><span class="pill green">Sequence PNG shipped</span></div><div class="note"><code>docs_sequence_*</code> returns an inline PNG today. <code>docs_canvas_*</code> returns lint findings only; Canvas and <code>html</code> inline renders are <span class="pill amber">Proposed</span>.</div></div>`
  },
  check: {
    cap: 'docs_check runs all completion gates against the task baseline before the agent declares done.',
    reqPill: ['completion gate', 'blue'], resPill: ['DocCheckResult', 'green'],
    req: `<div class="code">docs_check({\n  project: "docs-system",\n  path: "10-system-design/20-translation-layer",\n  task_id\n})</div><div class="note">Pre-existing debt on untouched blocks stays advisory; newly introduced issues block completion.</div>`,
    res: `<div class="row ok"><span>Schema &amp; structure</span><span>valid</span></div><div class="row ok"><span>style_gate (task-introduced)</span><span>0 open</span></div><div class="row ok"><span>components (touched Canvas / Sequence)</span><span>ok</span></div><div class="row ok"><span>tree_gate (9-cap, dense, max-depth)</span><span>0 open</span></div>`
  }
};
function render(key) {
  const s = STAGES[key];
  document.getElementById('cap').textContent = s.cap;
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.stage === key)));
  document.getElementById('grid').innerHTML = `<div class="card"><div class="head"><span class="title">Agent Call</span><span class="pill ${s.reqPill[1]}">${s.reqPill[0]}</span></div><div class="body">${s.req}</div></div><div class="card"><div class="head"><span class="title">Server Response</span><span class="pill ${s.resPill[1]}">${s.resPill[0]}</span></div><div class="body">${s.res}</div></div>`;
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => render(b.dataset.stage)));
render('begin');
</script>
</body>
</html>
```

## Payloads and Tool Contracts

Agent reads, mutations, and completion checks return structured payloads so tools verify every change before finishing a task.

**DocReadPayload** — packages/docs-mcp/src/tools.ts

```
ok: boolean  # True when the bundle loaded and validated cleanly.
bundlePath: string  # Normalized bundle path relative to the corpus docs root.
hash: string  # Current SHA-256 content hash of doc.json.
expected_hash: string  # Alias for hash passed verbatim to the next write tool.
markdown: string  # Deterministic Markdown projection used for fast reading and grep.
doc: DocDocument  # Full validated block tree carrying stable block IDs.
lint: LintReport  # Current complete-phase authoring lint report for the page.
```

```json
{
  "ok": true,
  "bundlePath": "10-system-design/20-translation-layer",
  "hash": "H2",
  "expected_hash": "H2",
  "markdown": "Every page lives in a doc.json bundle...",
  "doc": {
    "schemaVersion": 1,
    "root": "root"
  },
  "lint": {
    "phase": "complete",
    "findings": [],
    "blocking": []
  }
}
```

**DocWriteFeedback** — packages/docs-mcp/src/tools.ts

```
ok: boolean  # True when the mutation committed atomically to disk.
expected_hash: string  # New revision hash required by any subsequent write in the same task.
style_findings?: StyleFeedback  # Up to 5 style findings on touched blocks from this write.
tree_health?: TreeHealthReport  # Live folder structure findings returned by docs_create and docs_move.
next: string  # Actionable directive telling the agent what remains open before completion.
doc_omitted_blocks?: number  # Count of untouched blocks pruned from the echoed doc to keep responses compact.
```

```json
{
  "ok": true,
  "expected_hash": "H3",
  "style_findings": {
    "shown": [],
    "omitted": 0
  },
  "tree_health": {
    "ok": true,
    "findings": []
  },
  "next": "Changes are saved. Run docs_check with task_id before reporting completion.",
  "doc_omitted_blocks": 18
}
```

**DocCheckResult** — packages/docs-mcp/src/tools.ts

```
ok: boolean  # True only when schema, blocking lints, touched components, style_gate, and tree_gate all pass.
structurally_valid: boolean  # Schema validation status of the persisted bundle.
hash: string  # Current revision hash of the checked page.
lint: LintReport  # Complete-phase deterministic authoring lint findings.
components: ComponentCheck[]  # Per-block lint status for Canvas and Sequence sidecars. touched_by_task gates failures.
style_gate?: StyleFinding[]  # Task-introduced style violations that fail ok when task_id is supplied.
tree_health: TreeHealthReport  # Live folder structure findings for the page parent and own children. Newly introduced cap, dense, or depth issues populate tree_gate.
```

```json
{
  "ok": true,
  "structurally_valid": true,
  "hash": "H3",
  "lint": {
    "phase": "complete",
    "findings": [],
    "blocking": []
  },
  "components": [],
  "style_gate": [],
  "tree_health": {
    "ok": true,
    "findings": []
  }
}
```

**Core Agent MCP Operations**

```
[action] docs_begin(project: string) -> { ok: true, task_id: string, snapshot_id: string }  # Start a pinned editing task and return task_id. All writes require reading guidance topic style under this task_id.
  project: string  # Project ID discovered from docs_capabilities.
  Example call:
    docs_begin({ project: "docs-system" })
[query] docs_guidance(task_id: string, topic: string) -> { ok: true, topic: string, guidance: string }  # Read a guidance topic under task_id. Reading topic style unlocks write tools, and sequence-writing unlocks sequence tools.
  task_id: string  # Active task identifier from docs_begin.
  topic: string  # Topic ID such as style, components, sequence-writing, or standards-layout-patterns.
  Example call:
    docs_guidance({ task_id: "t-8f2a9c", topic: "style" })
[query] docs_read(project: string, path: string) -> DocReadPayload  # Read a page's Markdown projection, stable block IDs, revision hash, and complete-phase lints.
  project: string  # Target project ID.
  path: string  # Bundle path relative to the corpus docs root.
  Example call:
    docs_read({ project: "docs-system", path: "10-system-design/20-translation-layer" })
[action] docs_apply_ops(project: string, path: string, expected_hash: string, ops: DocOp[]) -> DocWriteFeedback  # Apply an atomic batch of typed DocOp mutations against expected_hash. Refuses with 409 on stale hash or 423 on active DraftLock.
  project: string  # Target project ID.
  path: string  # Bundle path to update.
  expected_hash: string  # Revision hash from the latest docs_read or write.
  ops: DocOp[]  # Ordered typed operations to apply atomically.
  Example call:
    docs_apply_ops({ project: "docs-system", path: "10-system-design/20-translation-layer", expected_hash: "H2", task_id: "t-8f2a9c", ops: [updateOp] })
[action] docs_create(path: string, title: string, expected_absent: true) -> DocWriteFeedback  # Create a new bundle through the tree service and return live tree_health findings for its parent folder.
  path: string  # Target bundle path.
  title: string  # Display title for the new bundle.
  expected_absent: true  # Must be true so existing bundles are never overwritten.
  Example call:
    docs_create({ project: "docs-system", path: "90-specs/50-new-spec", title: "New Spec", expected_absent: true, task_id: "t-8f2a9c" })
[query] docs_check(project: string, path: string, task_id: string) -> DocCheckResult  # Run final schema, style_gate, touched component, and tree_gate checks under task_id before reporting done.
  project: string  # Target project ID.
  path: string  # Bundle path to verify.
  task_id: string  # Active task identifier for baseline-scoped gates.
  Example call:
    docs_check({ project: "docs-system", path: "10-system-design/20-translation-layer", task_id: "t-8f2a9c" })
```

## Transport Mapping

Core agent workflows map across the MCP tools and the shell CLI without changing the underlying canonical state or validation rules.

**Agent operations by transport**

| Operation | MCP Tool (Primary) | CLI Command (Shell and CI) |
| --- | --- | --- |
| Discover projects and guidance | `docs_capabilities`, `docs_guidance` | None (MCP session protocol) |
| Start an edit task | `docs_begin` | None (MCP task pin) |
| List or search pages | `docs_tree`, `docs_search` | `docs-cli grep <term>` |
| Read markdown and block IDs | `docs_read`, `docs_component_read` | `docs-cli render <path>` |
| Apply typed mutations | `docs_apply_ops`, component tools | None (MCP or HTTP API) |
| Validate and check style | `docs_check` | `docs-cli audit`, `docs-cli style lint` |

## Reading and Visual Feedback

Page reads return deterministic markdown paired with exact block IDs, revision hashes, and complete-phase lints. Inline PNG visual previews ship today on Sequence mutations, while Canvas and html previews are proposed.

- **Deterministic Projection and Block IDs**

  - Every block type implements a pure markdown projection pinned byte-for-byte by golden tests, keeping headings, callouts, tables, and references greppable.

  - `docs_read` returns the normalized block tree alongside rendered markdown so agents target exact block IDs and carry the current revision hash.

- **Honest Visual Feedback (Shipped vs. Proposed)**

  - Sequence edits (`docs_sequence_*`) return an inline rendered PNG alongside lint diagnostics today. Canvas edits (`docs_canvas_*`) return structured lint findings without an inline PNG yet.

  - Sandboxed `html` blocks project their title and fenced source paired with required prose claims. Generalizing inline visual previews to Canvas, `html`, and future charts is proposed in Agent Mutation Feedback Envelope.

```bash
docs-cli render 10-system-design/10-doc-standards/10-structure
docs-cli grep "depth ladder"
```
> **L1 (Render):** Prints the page as deterministic markdown from doc.json.
> **L2 (Grep):** Searches rendered markdown across every doc bundle in the tree.

## Writing and the Style Gate

Agents never patch markdown text or edit `doc.json` directly on disk. Every edit runs as a validated typed operation inside a pinned task.

- **Typed Operations and Concurrency**

  - Writes submit typed operations addressed by block ID through `docs_apply_ops` or component tools, as defined in the mutation model.

  - Optimistic `expected_hash` preconditions and draft locks prevent concurrent human and agent writers from overwriting each other.

  - Every write validates against the closed block schemas before persisting, so a rejected batch leaves the document unchanged.

- **Pinned Guidance and Prose Style Gate**

  - `docs_begin` pins the active guidance snapshot and refuses content writes until the task reads `docs_guidance` topic `style`.

  - Every write returns immediate `style_findings` for touched blocks, and `docs_check` with `task_id` blocks completion on introduced style violations or failing components.

- **Standardized Mutation Feedback Envelope**

  - Today, write tools return `ok`, `expected_hash`, `style_findings`, `component_findings`, `tree_health`, `next`, and inline rendered PNGs on Sequence mutations.

  - Agent Mutation Feedback Envelope proposes generalizing this same cross-block feedback contract across every visual block type.
