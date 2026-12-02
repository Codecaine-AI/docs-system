The human surface renders every document inside the workbench as visual blocks first, with inline editing, bounded theme knobs, annotations, and staged proposals. This page states what the surface owes a human reader and how every edit reaches canonical state.

## Inside the Human Surface

Every workbench view maps user interaction to a concrete server endpoint without exposing raw JSON. Switch modes below to inspect reading, in-place editing, annotation review, and bounded styling alongside their wire calls.

> **HTML: Inside the Human Surface**

```html-embed
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
:root {
  --ds-color-surface-page: #fdfdfd;
  --ds-color-surface-panel: #f8f8f7;
  --ds-color-surface-inset: #f9f9f9;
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
    --ds-color-surface-inset: #010409;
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
html, body {
  margin: 0; padding: 0;
  font-family: var(--ds-font-family-sans);
  color: var(--ds-color-text-body);
  font-size: var(--ds-font-size-ui-sm);
  line-height: 1.45;
}
.wrap { padding: 12px 2px 6px; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.caption { font-size: var(--ds-font-size-ui-xs); color: var(--ds-color-text-muted); }
.tabs { display: inline-flex; gap: 2px; padding: 2px; background: var(--ds-color-surface-sunken); border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); border-radius: 6px; }
.tab { appearance: none; border: 0; background: transparent; color: var(--ds-color-text-muted); font: var(--ds-font-weight-medium) var(--ds-font-size-ui-xs)/1 var(--ds-font-family-sans); padding: 6px 10px; border-radius: 4px; cursor: pointer; }
.tab[aria-selected="true"] { background: var(--ds-color-surface-page); color: var(--ds-color-text-ink); box-shadow: var(--ds-shadow-card); }
.shell {
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-default);
  border-radius: 8px;
  overflow: hidden;
  background: var(--ds-color-surface-page);
}
.topbar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 7px 12px;
  background: var(--ds-color-surface-panel);
  border-bottom: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  font-size: 11.5px;
}
.crumb { font-family: var(--ds-font-family-mono); color: var(--ds-color-text-muted); }
.actions { display: flex; gap: 6px; align-items: center; }
.chip {
  font-size: 11px; padding: 2px 8px; border-radius: 4px;
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-default);
  background: var(--ds-color-surface-page); color: var(--ds-color-text-body);
}
.chip.active { border-color: var(--ds-color-blue-solid); background: var(--ds-color-blue-soft); color: var(--ds-color-blue-text); font-weight: 600; }
.chip.green { border-color: var(--ds-color-green-solid); background: var(--ds-color-green-soft); color: var(--ds-color-green-text); font-weight: 600; }
.grid {
  display: grid;
  grid-template-columns: 180px 1fr 220px;
  min-height: 225px;
}
@media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
.side {
  background: var(--ds-color-surface-panel);
  border-right: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  padding: 10px 8px;
  font-size: 11.5px;
}
.nav { padding: 4px 7px; border-radius: 4px; color: var(--ds-color-text-muted); margin-bottom: 2px; white-space: nowrap; }
.nav.sub { padding-left: 16px; }
.nav.cur { background: var(--ds-color-blue-soft); color: var(--ds-color-blue-text); font-weight: 600; }
.main { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.doc-h { font-size: 16px; font-weight: 700; color: var(--ds-color-text-ink); }
.blk {
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  border-radius: 6px; padding: 8px 10px; position: relative;
}
.blk.focus { border-color: var(--ds-color-blue-solid); background: var(--ds-color-blue-soft); }
.ref { display: inline-block; padding: 1px 6px; border-radius: 4px; background: var(--ds-color-violet-soft); color: var(--ds-color-violet-text); font-size: 11.5px; font-weight: 500; }
.drawer {
  background: var(--ds-color-surface-panel);
  border-left: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  padding: 10px 12px;
  display: flex; flex-direction: column; gap: 8px;
  font-size: 12px;
}
.d-title { font-size: 11px; font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; color: var(--ds-color-text-muted); }
.menu { background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-default); border-radius: 6px; padding: 4px; box-shadow: var(--ds-shadow-card); }
.mi { padding: 4px 8px; border-radius: 4px; font-size: 11.5px; display: flex; justify-content: space-between; }
.mi.sel { background: var(--ds-color-blue-soft); color: var(--ds-color-blue-text); font-weight: 600; }
.diff-del { background: var(--ds-color-red-soft); color: var(--ds-color-red-text); padding: 2px 5px; border-radius: 3px; text-decoration: line-through; font-size: 11.5px; }
.diff-add { background: var(--ds-color-green-soft); color: var(--ds-color-green-text); padding: 2px 5px; border-radius: 3px; font-size: 11.5px; }
.knob-row { display: flex; justify-content: space-between; align-items: center; padding: 5px 7px; background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); border-radius: 4px; font-size: 11.5px; }
.wirebar {
  padding: 7px 12px;
  background: var(--ds-color-code-bg);
  border-top: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  font-family: var(--ds-font-family-mono);
  font-size: 11px;
  color: var(--ds-color-text-muted);
  display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.wirebar strong { color: var(--ds-color-text-ink); }
</style>
</head>
<body>
<div class="wrap">
  <div class="bar">
    <div class="caption" id="cap">Click a mode to see what the workbench renders and which API call it emits.</div>
    <div class="tabs" role="tablist">
      <button class="tab" role="tab" aria-selected="true" data-mode="read">Read &amp; Peek</button>
      <button class="tab" role="tab" aria-selected="false" data-mode="edit">In-Place Edit</button>
      <button class="tab" role="tab" aria-selected="false" data-mode="review">Annotate &amp; Proposals</button>
      <button class="tab" role="tab" aria-selected="false" data-mode="style">Style &amp; Export</button>
    </div>
  </div>
  <div class="shell" id="shell"></div>
</div>
<script>
const MODES = {
  read: {
    cap: 'Reading renders typed visual blocks natively and opens linked docs in Side Peek without losing context.',
    top: `<span class="chip">Saved</span><span class="chip">Style</span><span class="chip">Export</span>`,
    main: `
      <div class="doc-h">Translation Layer</div>
      <div class="blk">Every page lives in a <code>doc.json</code> bundle defined by <span class="ref">Data Model</span>.</div>
      <div class="blk" style="background:var(--ds-color-surface-panel)">
        <div style="font-size:11px;font-weight:600;color:var(--ds-color-text-muted);margin-bottom:4px">TYPED VISUAL BLOCK</div>
        <div style="display:flex;gap:6px;font-size:11.5px">
          <span class="chip active">Human UI</span><span>↔</span><span class="chip">DocsStore</span><span>↔</span><span class="chip green">Agent MCP</span>
        </div>
      </div>`,
    drawer: `
      <div class="d-title">Side Peek · Data Model</div>
      <div style="font-weight:600;color:var(--ds-color-text-ink)">30-data-model</div>
      <div style="color:var(--ds-color-text-muted)">Shows the linked contract beside the active page while keeping your scroll position.</div>
      <div class="chip active" style="align-self:flex-start">Open full page</div>`,
    wire: `<strong>GET api/bundle?path=20-translation-layer</strong><span>→ BundlePayload { doc, doc_hash, annotations }</span>`
  },
  edit: {
    cap: 'Typing, slash menus, and block drags acquire a DraftLock and submit typed operations against expected_hash.',
    top: `<span class="chip active">DraftLock · s-42</span><span class="chip">Style</span><span class="chip">Export</span>`,
    main: `
      <div class="doc-h">Translation Layer</div>
      <div class="blk focus">
        <div style="font-family:var(--ds-font-family-mono);font-size:10.5px;color:var(--ds-color-blue-text);margin-bottom:2px">⋮⋮ block: intro · typing</div>
        <div>Ready for review|</div>
      </div>
      <div class="menu">
        <div class="mi sel"><span>State Shape</span><span>/state</span></div>
        <div class="mi"><span>Interaction Surface</span><span>/surface</span></div>
        <div class="mi"><span>Canvas / Sequence</span><span>/diagram</span></div>
      </div>`,
    drawer: `
      <div class="d-title">Autosave Pipeline</div>
      <div style="color:var(--ds-color-text-muted)">1. Heartbeat <code>DraftLock</code> while editing.<br>2. Debounce keystrokes into <code>updateBlock</code>.<br>3. Submit with <code>expected_hash</code> and <code>session_id</code>.</div>`,
    wire: `<strong>POST api/ops</strong><span>{ path, session_id: "s-42", expected_hash: "H1", ops: [updateBlock] }</span>`
  },
  review: {
    cap: 'Annotations anchor to stable block IDs, and agent proposals render inline diffs for one-click accept or reject.',
    top: `<span class="chip">Saved</span><span class="chip active">1 Proposal</span><span class="chip">Export</span>`,
    main: `
      <div class="doc-h">Translation Layer</div>
      <div class="blk focus">
        <div style="font-size:11px;font-weight:600;color:var(--ds-color-blue-text);margin-bottom:4px">STAGED PROPOSAL · block: intro</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span class="diff-del">Draft</span><span>→</span><span class="diff-add">Ready for review</span>
        </div>
        <div style="display:flex;gap:6px;margin-top:8px">
          <span class="chip green">Accept</span><span class="chip">Reject</span>
        </div>
      </div>`,
    drawer: `
      <div class="d-title">Block Annotation</div>
      <div style="font-weight:600;color:var(--ds-color-text-ink)">@agent-request on intro</div>
      <div style="color:var(--ds-color-text-muted)">"Show the 409 retry step explicitly."</div>
      <div class="chip" style="align-self:flex-start">Resolve thread</div>`,
    wire: `<strong>POST api/proposals/:id/accept</strong><span>→ validates hash, writes doc.json, broadcasts SSE</span>`
  },
  style: {
    cap: 'Bounded Style Rail knobs tune theme tokens without altering canonical content; Export builds PDF or ZIP bundles.',
    top: `<span class="chip">Saved</span><span class="chip active">Style</span><span class="chip active">Export</span>`,
    main: `
      <div class="doc-h">Translation Layer</div>
      <div class="blk">Content structure stays invariant while typography, color tokens, and code themes update live.</div>
      <div style="display:flex;gap:6px;margin-top:4px">
        <span class="chip active">Export page (PDF)</span>
        <span class="chip">Export selection (ZIP)</span>
      </div>`,
    drawer: `
      <div class="d-title">Style Rail</div>
      <div class="knob-row"><span>Theme</span><strong>Editorial</strong></div>
      <div class="knob-row"><span>Code</span><strong>GitHub</strong></div>
      <div class="knob-row"><span>Density</span><strong>Balanced</strong></div>`,
    wire: `<strong>PUT api/themes · POST api/export/pdf</strong><span>→ saves theme tokens or renders printable PDF</span>`
  }
};
function render(key) {
  const m = MODES[key];
  document.getElementById('cap').textContent = m.cap;
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === key)));
  document.getElementById('shell').innerHTML = `
    <div class="topbar">
      <span class="crumb">docs/10-system-design/20-translation-layer</span>
      <div class="actions">${m.top}</div>
    </div>
    <div class="grid">
      <div class="side">
        <div class="nav">00-foundation</div>
        <div class="nav">10-system-design</div>
        <div class="nav sub cur">20-translation-layer</div>
        <div class="nav sub">30-data-model</div>
        <div class="nav sub">40-block-vocabulary</div>
      </div>
      <div class="main">${m.main}</div>
      <div class="drawer">${m.drawer}</div>
    </div>
    <div class="wirebar">${m.wire}</div>`;
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => render(b.dataset.mode)));
render('read');
</script>
</body>
</html>
```

## Wire Payloads and Operations

The workbench loads a bundle snapshot, listens for live SSE frames, and sends every user action through typed HTTP operations.

**BundlePayload** — packages/docs-workbench/web/src/data/api/docs.ts#BundlePayload

```
path: string  # Bundle path relative to the corpus docs root.
document_path: string  # Repo-relative path to the bundle's doc.json file on disk.
doc: DocDocument  # Validated canonical DocDocument tree rendered by docs-viewer.
doc_hash: string  # Content hash passed back as expected_hash on the next POST api/ops write.
annotations: AnnotationsDocument | null  # Anchored review threads from annotations.json, or null when absent.
annotations_hash: string | null  # Revision hash guarding concurrent annotation writes, or null when absent.
```

```json
{
  "path": "10-system-design/20-translation-layer",
  "document_path": "docs/10-system-design/20-translation-layer/doc.json",
  "doc": {
    "schemaVersion": 1,
    "title": "Translation layer",
    "root": "root"
  },
  "doc_hash": "H2",
  "annotations": null,
  "annotations_hash": null
}
```

**DocsChangeEventFrame** — packages/docs-workbench/web/src/data/api/events.ts#DocsChangeEventFrame

```
path: string  # Canonical bundle path whose doc.json changed on disk.
changedIds: string[]  # Block IDs modified by the applied write so open tabs refresh targeted blocks.
patchId: string  # Patch ledger identifier recorded for guarded undo.
actor: string  # Origin of the mutation, such as workbench session or external-agent.
```

```json
{
  "path": "10-system-design/20-translation-layer",
  "changedIds": [
    "intro"
  ],
  "patchId": "p-91a4",
  "actor": "external-agent"
}
```

**Workbench Document, Lock, and Review Operations**

```
[query] getBundle(path: string) -> Promise<BundlePayload>  # Load the active bundle document, its content hash, and anchored annotations for rendering.
  path: string  # Bundle path relative to the corpus docs root.
  Example call:
    getBundle("10-system-design/20-translation-layer")
[action] acquireDraftLock(path: string) -> Promise<DraftLockResult>  # Acquire or heartbeat an exclusive browser editing lock for the current session_id. Fails with 423 when another session holds the lock.
  path: string  # Bundle path being edited in place.
  Example call:
    acquireDraftLock("10-system-design/20-translation-layer")
[action] applyDocOps(path: string, ops: DocOp[], expected_hash: string) -> Promise<ApplyOpsResult>  # Submit typed DocOp mutations from typing, slash inserts, or block drags with expected_hash and session_id. Fails with 409 on stale hash or 423 on foreign lock.
  path: string  # Bundle path to mutate.
  ops: DocOp[]  # Ordered typed operations generated by the editor.
  expected_hash: string  # Last read doc_hash for optimistic concurrency.
  Example call:
    applyDocOps("10-system-design/20-translation-layer", [updateOp], "H1")
[event] subscribeSharedDocsEvents(onEvent: (frame: DocsChangeEventFrame) => void) -> () => void  # Subscribe to server-sent DocsChangeEventFrame broadcasts on /api/events so external agent writes update open pages live.
  onEvent: (frame: DocsChangeEventFrame) => void  # Listener invoked with each parsed DocsChangeEventFrame.
  Example call:
    subscribeSharedDocsEvents((frame) => reloadIfOpen(frame.path))
[action] acceptProposal(path: string, proposalId: string) -> Promise<ProposalDecisionResult>  # Accept or reject a staged agent proposal or export the current page to PDF or a multi-page ZIP bundle.
  path: string  # Bundle path holding the staged proposal.
  proposalId: string  # Identifier of the proposal being accepted.
  Example call:
    acceptProposal("10-system-design/20-translation-layer", "prop-12")
```

**Concurrency refusals in the workbench**

| Status | Trigger | Workbench Recovery |
| --- | --- | --- |
| `409 Conflict` | Another client saved a newer doc_hash before POST api/ops arrived | Reloads the latest BundlePayload and prompts before overwriting newer changes |
| `423 Locked` | Another browser session holds an active DraftLock (returns held_by) | Shows the lock banner and keeps the page read-only until the lock expires or releases |

## Reading and Show the Shape

Visual and structured blocks carry system shapes directly so humans scan structure before reading prose.

- **Visuals First**

  - Tables, state shapes, stacks, sequences, canvases, annotated code, and file trees replace walls of plain text.

  - Prose states intent, constraints, and transitions around each visual block instead of repeating what the block shows.

- **Document Navigation**

  - The page title renders as chrome derived from bundle metadata, separate from body headings.

  - The sidebar walks the numbered tree in reading order, while cross-doc links and side peeks inspect related contracts in place.

## Inline Editing and Review

Humans edit documents directly in place and collaborate with agents through anchored annotations and staged proposals.

- **Inline Editing**

  - Typing follows Notion semantics for Enter, Backspace, markdown shortcuts, and the slash menu.

  - Every block carries a drag handle for reordering, margin band selection, and structure-preserving copy and paste.

- **Annotations and Proposals**

  - Annotations anchor to stable block IDs or text spans so humans can request targeted edits or leave review notes.

  - Agent proposals and multi-document change-sets render inline diffs so reviewers accept or reject changes on the page.

No edit writes raw bytes to disk. Every workbench action submits a typed operation through the server write authority defined in the mutation model.

## Bounded Theming and Embedding

Bounded theme controls let authors tune the reading surface without breaking layout or application chrome.

- **Bounded Theme Knobs**

  - Each typed block exposes color, font, and spacing controls through a closed token contract in the Style Rail.

  - Changes apply live and auto-save to the shared Global theme, while system UI chrome stays fixed.

- **Embeddable Surface**

  - The same viewer and editor package serves the standalone workbench and any host application that embeds docs in place.

  - Full layout, interaction, and token specifications live in Editor Design.
