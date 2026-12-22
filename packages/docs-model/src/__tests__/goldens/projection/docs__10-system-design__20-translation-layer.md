The translation layer projects one canonical document tree onto two equal surfaces, rendering interactive visuals for humans and deterministic text with visual previews for agents. Read Manifesto for why human-AI alignment needs separate surfaces, and read Foundation for the visual bridge overview.

## Dual-Surface Architecture

<!-- canvas: ./assets/canvases/dual-surface-architecture.canvas.json title="Dual-Surface Architecture" -->

Every page lives in a `doc.json` bundle whose normalized block tree follows the data model and deterministic serialization. Neither reader edits raw JSON directly because every mutation passes through one shared server write authority.

- **Canonical State**

  - Stable block IDs keep links, annotations, and operations anchored across edits and reorders.

  - Canonical bytes make every save diffable, hashable, and verifiable by golden tests.

- **Shared Write Authority**

  - Both the workbench editor and agent clients submit typed block operations through one validated server path.

  - Schema checks, optimistic content hashes, and draft locks guard every write before disk changes.

  - Prose checks report draft findings and enforce gates by write path and phase, as defined in Lints and Checks.

## Forecast Figures

In the Manifesto, the chart under One Spoken Correction shows why the withdrawal date changes the decision. Both forecasts exclude the transfer and any late fee.

**Account balances before any late fee**

| Day | Event | Friday withdrawal | Tuesday withdrawal |
| --- | --- | --- | --- |
| Thursday | Opening balance | $600 | $600 |
| Friday | $900 bill due | −$300 | $600 |
| Monday | $1,000 paycheck | $700 | $1,600 |
| Tuesday | Revised $900 withdrawal | $700 | $700 |

The revised forecast keeps at least $100 in the account. The agent can stop comparing transfer options and check if the biller charges a late fee after Friday.

## What Each Reader Needs

Put the decision, the visual that explains it and the open risk together on the top page. Keep exact figures and sources one level in. Introduce each detail page in one sentence and link to it. Link each detail page back to the figure it supports.

For the decision alone, the agent can stop at the top page. To check a calculation, the agent reads the dated amounts from the source revision behind the chart. If the text omits a fact, open the full record or flag the gap.

> **INFO** — Use the figures to check the balance. Inspect the image to check if the screen cuts off the fee warning.

Give the agent the goal, the example, the source revision, the open risk and the next check. Mark the result as proposed, failed or verified. Keep the current facts in one place and earlier revisions available on demand.

Compare the agent’s answer with the full record. Count all input tokens across the task, including images and follow-up reads.

## Live Cross-Surface Round Trip

Both surfaces share one revision chain through the server write authority. Step through the interactive figure below to see a human edit, an agent write with SSE live reload, and a 409 or 423 refusal on the same paragraph block.

> **HTML: Live Cross-Surface Round Trip**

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
  --ds-color-violet-solid: #6940a5;
  --ds-color-green-soft: #e2efe6;
  --ds-color-green-line: color-mix(in srgb, #287c55 38%, #f8f8f7);
  --ds-color-green-text: #26744f;
  --ds-color-green-solid: #287c55;
  --ds-color-amber-soft: #f5ecd7;
  --ds-color-amber-text: #945d00;
  --ds-color-red-soft: #fbe4e4;
  --ds-color-red-text: #c62121;
  --ds-color-red-solid: #e03e3e;
  --ds-font-family-sans: Inter, ui-sans-serif, system-ui, sans-serif;
  --ds-font-family-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --ds-font-size-ui-xs: 12px;
  --ds-font-size-ui-sm: 13px;
  --ds-font-weight-medium: 500;
  --ds-font-weight-semibold: 600;
  --ds-space-2: 8px;
  --ds-radius-base: 4px;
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
    --ds-color-violet-solid: #ab7df8;
    --ds-color-green-soft: color-mix(in srgb, #3fb950 13%, #151b23);
    --ds-color-green-line: color-mix(in srgb, #3fb950 45%, #151b23);
    --ds-color-green-text: #3fb950;
    --ds-color-green-solid: #3fb950;
    --ds-color-amber-soft: color-mix(in srgb, #d29922 14%, #151b23);
    --ds-color-amber-text: #e3b341;
    --ds-color-red-soft: color-mix(in srgb, #f85149 13%, #151b23);
    --ds-color-red-text: #f85b53;
    --ds-color-red-solid: #f85149;
    --ds-shadow-card: 0 0 0 1px #ffffff14;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; font-family: var(--ds-font-family-sans); color: var(--ds-color-text-body); font-size: var(--ds-font-size-ui-sm); line-height: 1.45; -webkit-font-smoothing: antialiased; }
.wrap { padding: 12px 2px 6px; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.caption { font-size: var(--ds-font-size-ui-xs); color: var(--ds-color-text-muted); }
.tabs { display: inline-flex; gap: 2px; padding: 2px; background: var(--ds-color-surface-sunken); border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); border-radius: 6px; }
.tab { appearance: none; border: 0; background: transparent; color: var(--ds-color-text-muted); font: var(--ds-font-weight-medium) var(--ds-font-size-ui-xs)/1 var(--ds-font-family-sans); padding: 6px 10px; border-radius: 4px; cursor: pointer; }
.tab[aria-selected="true"] { background: var(--ds-color-surface-page); color: var(--ds-color-text-ink); box-shadow: var(--ds-shadow-card); }
.stage { display: grid; grid-template-columns: 1fr 22px 1.1fr 22px 1fr; align-items: stretch; gap: 0; }
@media (max-width: 720px) { .stage { grid-template-columns: 1fr; gap: 8px; } .connector { display: none; } }
.pane { background: var(--ds-color-surface-panel); border: var(--ds-border-width-hairline) solid var(--ds-color-border-default); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; }
.pane.active-blue { border-color: var(--ds-color-blue-solid); }
.pane.active-violet { border-color: var(--ds-color-violet-solid); }
.pane.active-green { border-color: var(--ds-color-green-solid); }
.pane.active-red { border-color: var(--ds-color-red-solid); }
.pane-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px 10px; border-bottom: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); background: var(--ds-color-surface-page); }
.pane-title { font-size: 11px; font-weight: var(--ds-font-weight-semibold); letter-spacing: 0.05em; text-transform: uppercase; color: var(--ds-color-text-muted); }
.pill { font-family: var(--ds-font-family-mono); font-size: 11px; padding: 2px 7px; border-radius: var(--ds-radius-pill); font-weight: var(--ds-font-weight-medium); }
.pill.blue { background: var(--ds-color-blue-soft); color: var(--ds-color-blue-text); }
.pill.violet { background: var(--ds-color-violet-soft); color: var(--ds-color-violet-text); }
.pill.green { background: var(--ds-color-green-soft); color: var(--ds-color-green-text); }
.pill.amber { background: var(--ds-color-amber-soft); color: var(--ds-color-amber-text); }
.pill.red { background: var(--ds-color-red-soft); color: var(--ds-color-red-text); }
.pane-body { padding: 10px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
.doc-block { background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-default); border-radius: 6px; padding: 9px 10px; }
.doc-block.hl-blue { border-color: var(--ds-color-blue-solid); background: var(--ds-color-blue-soft); }
.doc-block.hl-green { border-color: var(--ds-color-green-solid); background: var(--ds-color-green-soft); }
.doc-block.hl-red { border-color: var(--ds-color-red-solid); background: var(--ds-color-red-soft); }
.block-meta { display: flex; align-items: center; justify-content: space-between; font-family: var(--ds-font-family-mono); font-size: 10.5px; color: var(--ds-color-text-muted); margin-bottom: 4px; }
.block-text { color: var(--ds-color-text-ink); font-size: 13px; font-weight: var(--ds-font-weight-medium); }
.wire { font-family: var(--ds-font-family-mono); font-size: 11px; background: var(--ds-color-code-bg); border: var(--ds-border-width-hairline) solid var(--ds-color-code-border); border-radius: 6px; padding: 7px 9px; color: var(--ds-color-text-body); white-space: pre-wrap; word-break: break-word; }
.checks { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
.chk { font-family: var(--ds-font-family-mono); font-size: 11px; padding: 4px 7px; border-radius: 4px; background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle); display: flex; align-items: center; justify-content: space-between; }
.chk.ok { color: var(--ds-color-green-text); border-color: var(--ds-color-green-line); background: var(--ds-color-green-soft); }
.chk.fail { color: var(--ds-color-red-text); border-color: var(--ds-color-red-solid); background: var(--ds-color-red-soft); }
.store-box { background: var(--ds-color-surface-page); border: var(--ds-border-width-hairline) solid var(--ds-color-border-default); border-radius: 6px; padding: 7px 9px; margin-top: auto; }
.store-row { display: flex; justify-content: space-between; align-items: center; font-family: var(--ds-font-family-mono); font-size: 11px; }
.connector { display: flex; align-items: center; justify-content: center; font-family: var(--ds-font-family-mono); font-size: 13px; font-weight: 700; color: var(--ds-color-text-faint); }
.connector.on-blue { color: var(--ds-color-blue-text); }
.connector.on-green { color: var(--ds-color-green-text); }
.connector.on-red { color: var(--ds-color-red-text); }
.note { font-size: 11.5px; color: var(--ds-color-text-muted); }
</style>
</head>
<body>
<div class="wrap">
  <div class="bar">
    <div class="caption" id="cap">Human edits paragraph <code>intro</code> in the workbench; Write Authority advances <code>doc.json</code> from H1 to H2.</div>
    <div class="tabs" role="tablist">
      <button class="tab" role="tab" aria-selected="true" data-step="human">1. Human Edits</button>
      <button class="tab" role="tab" aria-selected="false" data-step="agent">2. Agent Writes + SSE</button>
      <button class="tab" role="tab" aria-selected="false" data-step="conflict">3. Conflict (409 / 423)</button>
    </div>
  </div>
  <div class="stage" id="stage"></div>
</div>
<script>
const STEPS = {
  human: {
    caption: 'Human edits paragraph <code>intro</code> in the workbench; Write Authority advances <code>doc.json</code> from H1 to H2.',
    c1: { sym: '→', cls: 'on-blue' },
    c2: { sym: '·', cls: '' },
    human: { cls: 'active-blue', pill: ['DraftLock s-42', 'blue'], html: `<div class="doc-block hl-blue"><div class="block-meta"><span>block: intro</span><span>edited live</span></div><div class="block-text">Ready</div></div><div class="wire">POST api/ops\nexpected_hash: "H1"\nsession_id: "s-42"\nops: [updateBlock("intro", "Ready")]</div><div class="note">Typing emits typed ops, never raw JSON writes.</div>` },
    center: { cls: 'active-violet', pill: ['DocsStore', 'violet'], html: `<div class="checks"><div class="chk ok"><span>Schema</span><span>OK</span></div><div class="chk ok"><span>Hash H1</span><span>OK</span></div><div class="chk ok"><span>Lock s-42</span><span>OK</span></div><div class="chk ok"><span>Atomic save</span><span>OK</span></div></div><div class="store-box"><div class="store-row"><strong>doc.json</strong><span class="pill violet">rev H2</span></div><div class="note" style="margin-top:4px">intro = "Ready" · sidecars untouched</div></div>` },
    agent: { cls: '', pill: ['docs-mcp', 'green'], html: `<div class="doc-block"><div class="block-meta"><span>next docs_read</span><span>idle</span></div><div class="block-text" style="color:var(--ds-color-text-muted)">Will read "Ready" at H2</div></div><div class="note">No manual sync needed. Both surfaces share one store.</div>` }
  },
  agent: {
    caption: 'Agent reads H2, submits typed ops to advance to H3, and SSE updates the open workbench live.',
    c1: { sym: '←', cls: 'on-blue' },
    c2: { sym: '←', cls: 'on-green' },
    human: { cls: 'active-blue', pill: ['SSE /api/events', 'blue'], html: `<div class="doc-block hl-blue"><div class="block-meta"><span>block: intro</span><span>live update</span></div><div class="block-text">Ready for review</div></div><div class="wire">DocsChangeEventFrame\npath: "20-translation-layer"\nchangedIds: ["intro"]\nactor: "external-agent"</div><div class="note">Open tab reloads H3 in place without losing scroll.</div>` },
    center: { cls: 'active-violet', pill: ['DocsStore', 'violet'], html: `<div class="checks"><div class="chk ok"><span>Schema</span><span>OK</span></div><div class="chk ok"><span>Hash H2</span><span>OK</span></div><div class="chk ok"><span>Style gate</span><span>OK</span></div><div class="chk ok"><span>SSE emit</span><span>OK</span></div></div><div class="store-box"><div class="store-row"><strong>doc.json</strong><span class="pill violet">rev H3</span></div><div class="note" style="margin-top:4px">intro = "Ready for review" · patch logged</div></div>` },
    agent: { cls: 'active-green', pill: ['docs-mcp', 'green'], html: `<div class="wire">docs_apply_ops\nexpected_hash: "H2", task_id\nupdateBlock("intro", "Ready for review")</div><div class="doc-block hl-green"><div class="block-meta"><span>response</span><span>ok: true</span></div><div class="note" style="color:var(--ds-color-text-ink)">expected_hash: "H3" · 0 style_findings · next: docs_check</div></div>` }
  },
  conflict: {
    caption: 'Stale hash (409) or active DraftLock (423) stops the write before disk changes. The client reloads H3 and retries.',
    c1: { sym: '·', cls: '' },
    c2: { sym: '✕', cls: 'on-red' },
    human: { cls: '', pill: ['workbench', 'blue'], html: `<div class="doc-block"><div class="block-meta"><span>block: intro</span><span>protected</span></div><div class="block-text">Ready for review</div></div><div class="note">Human edits and saved state at H3 stay untouched.</div>` },
    center: { cls: 'active-red', pill: ['Refused', 'red'], html: `<div class="checks"><div class="chk fail"><span>Hash H1 != H3</span><span>409</span></div><div class="chk fail"><span>DraftLock</span><span>423</span></div></div><div class="wire">ok: false, status: 409\ncurrent_hash: "H3"\n(or status: 423, held_by: "s-42")</div><div class="store-box"><div class="store-row"><strong>doc.json</strong><span class="pill amber">unchanged H3</span></div></div>` },
    agent: { cls: 'active-red', pill: ['retry loop', 'red'], html: `<div class="wire">docs_apply_ops\nexpected_hash: "H1"  // stale!</div><div class="doc-block hl-red"><div class="block-meta"><span>recovery</span><span>re-read H3</span></div><div class="note" style="color:var(--ds-color-text-ink)">1. Call docs_read for H3<br>2. Re-apply op against H3</div></div>` }
  }
};
function render(key) {
  const s = STEPS[key];
  document.getElementById('cap').innerHTML = s.caption;
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.step === key)));
  document.getElementById('stage').innerHTML = `<div class="pane ${s.human.cls}"><div class="pane-head"><span class="pane-title">Human Surface</span><span class="pill ${s.human.pill[1]}">${s.human.pill[0]}</span></div><div class="pane-body">${s.human.html}</div></div><div class="connector ${s.c1.cls}">${s.c1.sym}</div><div class="pane ${s.center.cls}"><div class="pane-head"><span class="pane-title">Write Authority</span><span class="pill ${s.center.pill[1]}">${s.center.pill[0]}</span></div><div class="pane-body">${s.center.html}</div></div><div class="connector ${s.c2.cls}">${s.c2.sym}</div><div class="pane ${s.agent.cls}"><div class="pane-head"><span class="pane-title">Agent Surface</span><span class="pill ${s.agent.pill[1]}">${s.agent.pill[0]}</span></div><div class="pane-body">${s.agent.html}</div></div>`;
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => render(b.dataset.step)));
render('human');
</script>
</body>
</html>
```

The sequence diagram below traces the exact call order across the workbench, write authority, bundle store, and MCP client, including live SSE delivery and stale-hash recovery.

<!-- sequence: ./assets/sequences/cross-surface-roundtrip.sequence.json title="Cross-surface round trip on block intro" -->

Both surfaces submit the same typed mutation core to the write authority, adding only their caller scope (session_id from the workbench or task_id from MCP).

**SharedWriteRequest**

```
path: string  # Canonical bundle path relative to the corpus docs root.
expected_hash: string  # SHA-256 content hash of the doc.json revision the caller read. Stale values fail with 409.
ops: DocOp[]  # Ordered batch of closed typed DocOp mutations applied atomically in one transaction.
session_id?: string  # Workbench browser session identifier attached by the Human Surface for DraftLock ownership.
task_id?: string  # Pinned MCP task identifier attached by the Agent Surface for guidance and completion gates.
```

```json
{
  "path": "10-system-design/20-translation-layer",
  "expected_hash": "H2",
  "ops": [
    {
      "type": "updateBlock",
      "blockId": "intro",
      "text": [
        {
          "insert": "Ready for review"
        }
      ]
    }
  ],
  "task_id": "t-8f2a9c"
}
```

## The Two Surfaces

- Human surface

  - Renders interactive typed blocks, inline editing, bounded theme controls, annotations, and staged proposals in the workbench.

- Agent surface

  - Projects deterministic markdown with stable block IDs and vision previews, and accepts typed mutations through `docs-mcp` as the primary protocol or `docs-cli` as the shell companion.

## Symmetry in Practice

Every core workflow maps cleanly across the human workbench and the transport-agnostic agent protocol.

**Surface symmetry across workflows**

| Interaction | Human Surface | Agent Surface |
| --- | --- | --- |
| Read | Interactive typed blocks and side peek in the workbench | Deterministic markdown via `docs_read` or `docs-cli render`, with block IDs and lints |
| Search | Sidebar tree, backlinks, and in-app navigation | `docs_search`, `docs_tree`, and `docs-cli grep` across rendered text |
| Write | Inline editing, slash menu, drag handles, and proposals | Typed block ops via `docs-mcp` (plus HTTP API for scripts) |
| Concurrency & Live Sync | `DraftLock` (423), optimistic hash (409), and live SSE `/api/events` | `expected_hash` (409), `task_id` first-touch baselines, and `tree_health` |
| Visual Feedback | Live browser rendering for every block type | Inline PNG on `docs_sequence_*` today. Canvas and `html` renders are proposed. |
| Discovery | Slash menu and block controls | `docs_capabilities` and `docs_guidance` topic `components` |

Neither surface is primary. When a feature improves one surface, the canonical state adds whatever structure keeps both views accurate.

## Honest Degradation for HTML Blocks

Built-in typed blocks carry structured semantics that project cleanly to both surfaces. Sandboxed `html` blocks hold freeform markup inside an opaque iframe, so the agent surface degrades them explicitly instead of guessing.

- **Agent Projection**

  - The markdown projection prints a labeled title quote followed by the raw source inside a fenced `html-embed` block.

  - Inline rendered image previews for `html` blocks are implemented in docs-mcp so vision-capable agents can verify rendered output alongside raw markup.

- **Required Prose Claim**

  - Every `html` block needs surrounding prose that states the exact claim, dimensions, or behavior the visual shows.

  - That prose claim makes sure text-only readers and search queries still capture the meaning when raw markup is noisy.
