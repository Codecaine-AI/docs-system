Docs System is a communication protocol designed to minimize the gap of understanding between humans and AI. It bridges both minds across intent in general, spanning software systems, physical builds, plans, and research.

## One Block, Two Native Surfaces

Inspired by Notion, every document is a tree of closed typed blocks stored as raw JSON. Neither reader works in raw JSON directly. The human surface renders interactive visuals, and the agent surface renders compact deterministic text paired with rendered images for visual blocks.

> **HTML: One Block, Two Native Surfaces**

````html-embed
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
  --ds-color-syntax-key: #001080;
  --ds-color-syntax-string: #a31515;
  --ds-color-syntax-number: #098658;
  --ds-color-syntax-punctuation: #000000;
  --ds-color-syntax-type: #267f99;
  --ds-color-syntax-comment: #008000;
  --ds-font-family-sans: Inter, ui-sans-serif, system-ui, sans-serif;
  --ds-font-family-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --ds-font-size-ui-xs: 12px;
  --ds-font-size-ui-sm: 13px;
  --ds-font-weight-medium: 500;
  --ds-font-weight-semibold: 600;
  --ds-font-weight-bold: 700;
  --ds-space-2: 8px;
  --ds-radius-base: 2px;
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
    --ds-color-syntax-key: #9cdcfe;
    --ds-color-syntax-string: #ce9178;
    --ds-color-syntax-number: #b5cea8;
    --ds-color-syntax-punctuation: #d4d4d4;
    --ds-color-syntax-type: #4ec9b0;
    --ds-color-syntax-comment: #6a9955;
    --ds-shadow-card: 0 0 0 1px #ffffff14;
  }
}

* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  font-family: var(--ds-font-family-sans);
  color: var(--ds-color-text-ink);
  -webkit-font-smoothing: antialiased;
}

.wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 0;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.switcher {
  display: inline-flex;
  padding: 2px;
  background: var(--ds-color-surface-sunken);
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-default);
  border-radius: var(--ds-radius-base);
  gap: 2px;
}

.switch-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--ds-color-text-muted);
  font-family: var(--ds-font-family-sans);
  font-size: var(--ds-font-size-ui-xs);
  font-weight: var(--ds-font-weight-medium);
  padding: 4px 10px;
  border-radius: var(--ds-radius-base);
  cursor: pointer;
  white-space: nowrap;
}

.switch-btn[aria-pressed="true"] {
  background: var(--ds-color-surface-page);
  color: var(--ds-color-text-ink);
  box-shadow: var(--ds-shadow-card);
}

.bridge {
  display: grid;
  grid-template-columns: minmax(0, 1.04fr) 26px minmax(0, 1fr) 26px minmax(0, 1.04fr);
  align-items: stretch;
  gap: 0;
}

.panel {
  display: flex;
  flex-direction: column;
  background: var(--ds-color-surface-panel);
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-default);
  border-radius: var(--ds-radius-base);
  overflow: hidden;
  min-width: 0;
}

.panel.human { border-top: 2px solid var(--ds-color-blue-solid); }
.panel.state { border-top: 2px solid var(--ds-color-violet-solid); }
.panel.agent { border-top: 2px solid var(--ds-color-green-solid); }

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: var(--ds-space-2) 10px;
  border-bottom: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  background: var(--ds-color-surface-page);
}

.role {
  font-size: 10.5px;
  font-weight: var(--ds-font-weight-bold);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
}

.panel.human .role { color: var(--ds-color-blue-text); }
.panel.state .role { color: var(--ds-color-violet-text); }
.panel.agent .role { color: var(--ds-color-green-text); }

.pill {
  font-family: var(--ds-font-family-mono);
  font-size: 10px;
  font-weight: var(--ds-font-weight-medium);
  padding: 2px 7px;
  border-radius: var(--ds-radius-pill);
  white-space: nowrap;
}

.panel.human .pill { background: var(--ds-color-blue-soft); color: var(--ds-color-blue-text); }
.panel.state .pill { background: var(--ds-color-violet-soft); color: var(--ds-color-violet-text); }
.panel.agent .pill { background: var(--ds-color-green-soft); color: var(--ds-color-green-text); }

.panel-body {
  flex: 1;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.visual-card {
  flex: 1;
  background: var(--ds-color-surface-page);
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-default);
  border-radius: var(--ds-radius-base);
  padding: 10px;
  box-shadow: var(--ds-shadow-card);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  border-bottom: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  padding-bottom: 6px;
}

.vc-name {
  font-size: var(--ds-font-size-ui-sm);
  font-weight: var(--ds-font-weight-semibold);
  color: var(--ds-color-text-ink);
}

.vc-tag {
  font-family: var(--ds-font-family-mono);
  font-size: 10px;
  color: var(--ds-color-blue-text);
  background: var(--ds-color-blue-soft);
  padding: 1px 6px;
  border-radius: var(--ds-radius-base);
  white-space: nowrap;
}

.vc-tag.amber {
  color: var(--ds-color-amber-text);
  background: var(--ds-color-amber-soft);
}

.canvas-stage {
  flex: 1;
  background: var(--ds-color-surface-inset);
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  border-radius: var(--ds-radius-base);
  padding: 10px 6px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.field-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field-row {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px;
  align-items: baseline;
  font-size: 11.5px;
  line-height: 1.35;
}

.field-key {
  font-family: var(--ds-font-family-mono);
  font-weight: var(--ds-font-weight-semibold);
  color: var(--ds-color-text-ink);
}

.field-type {
  font-family: var(--ds-font-family-mono);
  font-size: 10.5px;
  color: var(--ds-color-syntax-type);
  background: var(--ds-color-surface-sunken);
  padding: 0 5px;
  border-radius: var(--ds-radius-base);
  justify-self: start;
}

.field-desc {
  grid-column: 1 / -1;
  font-size: 11px;
  color: var(--ds-color-text-muted);
  padding-left: 8px;
  border-left: 2px solid var(--ds-color-border-subtle);
}

.cad-box {
  flex: 1;
  background: var(--ds-color-surface-inset);
  border: var(--ds-border-width-hairline) solid var(--ds-color-border-subtle);
  border-radius: var(--ds-radius-base);
  padding: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.cad-specs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 8px;
  width: 100%;
  font-size: 11px;
}

.cad-spec {
  display: flex;
  justify-content: space-between;
  padding: 3px 6px;
  background: var(--ds-color-surface-sunken);
  border-radius: var(--ds-radius-base);
}

.cad-spec b {
  font-family: var(--ds-font-family-mono);
  font-weight: var(--ds-font-weight-semibold);
  color: var(--ds-color-text-ink);
}

.cad-spec span {
  color: var(--ds-color-text-muted);
}

.agent-stack {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.agent-thumb {
  background: var(--ds-color-surface-page);
  border: var(--ds-border-width-hairline) solid var(--ds-color-green-line);
  border-radius: var(--ds-radius-base);
  overflow: hidden;
}

.thumb-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 8px;
  background: var(--ds-color-green-soft);
  font-family: var(--ds-font-family-mono);
  font-size: 9.5px;
  color: var(--ds-color-green-text);
  border-bottom: var(--ds-border-width-hairline) solid var(--ds-color-green-line);
}

.thumb-frame {
  padding: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--ds-color-surface-inset);
}

pre.blob {
  margin: 0;
  padding: 8px 10px;
  background: var(--ds-color-code-bg);
  border: var(--ds-border-width-hairline) solid var(--ds-color-code-border);
  border-radius: var(--ds-radius-base);
  font-family: var(--ds-font-family-mono);
  font-size: 10px;
  line-height: 1.44;
  color: var(--ds-color-text-body);
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
  flex: 1;
}

.k { color: var(--ds-color-syntax-key); }
.s { color: var(--ds-color-syntax-string); }
.n { color: var(--ds-color-syntax-number); }
.t { color: var(--ds-color-syntax-type); }
.c { color: var(--ds-color-syntax-comment); }
.p { color: var(--ds-color-syntax-punctuation); opacity: 0.72; }

.connector {
  display: flex;
  align-items: center;
  justify-content: center;
}

.hidden { display: none !important; }

@media (max-width: 700px) {
  .bridge {
    grid-template-columns: 1fr;
    gap: 8px;
  }
  .connector svg {
    transform: rotate(90deg);
  }
}
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div class="switcher" role="group" aria-label="Block example">
      <button class="switch-btn" type="button" data-mode="canvas" aria-pressed="true">Flow Diagram</button>
      <button class="switch-btn" type="button" data-mode="state" aria-pressed="false">State Shape</button>
      <button class="switch-btn" type="button" data-mode="html" aria-pressed="false">3D Layout</button>
    </div>
  </div>

  <div class="bridge">
    <section class="panel human" aria-label="Human surface">
      <div class="panel-head">
        <span class="role">Human Surface</span>
        <span class="pill">visual</span>
      </div>
      <div class="panel-body">
        <div class="visual-card" data-view="canvas">
          <div class="vc-head">
            <span class="vc-name">Write Pipeline</span>
            <span class="vc-tag">canvas</span>
          </div>
          <div class="canvas-stage">
            <svg width="210" height="156" viewBox="0 0 210 156" fill="none" aria-label="Write pipeline diagram">
              <rect x="10" y="10" width="76" height="32" rx="3" fill="var(--ds-color-blue-soft)" stroke="var(--ds-color-blue-solid)" stroke-width="1.3"/>
              <text x="48" y="30" text-anchor="middle" font-family="var(--ds-font-family-sans)" font-size="11" font-weight="600" fill="var(--ds-color-blue-text)">Human UI</text>

              <rect x="124" y="10" width="76" height="32" rx="3" fill="var(--ds-color-green-soft)" stroke="var(--ds-color-green-solid)" stroke-width="1.3"/>
              <text x="162" y="30" text-anchor="middle" font-family="var(--ds-font-family-sans)" font-size="11" font-weight="600" fill="var(--ds-color-green-text)">Agent MCP</text>

              <path d="M48 42V58H105V66" stroke="var(--ds-color-text-muted)" stroke-width="1.3"/>
              <path d="M162 42V58H105V66" stroke="var(--ds-color-text-muted)" stroke-width="1.3"/>
              <polygon points="105,70 101,63 109,63" fill="var(--ds-color-text-muted)"/>

              <rect x="44" y="70" width="122" height="32" rx="3" fill="var(--ds-color-violet-soft)" stroke="var(--ds-color-violet-solid)" stroke-width="1.3"/>
              <text x="105" y="90" text-anchor="middle" font-family="var(--ds-font-family-sans)" font-size="11" font-weight="600" fill="var(--ds-color-violet-text)">Write Authority</text>

              <line x1="105" y1="102" x2="105" y2="116" stroke="var(--ds-color-text-muted)" stroke-width="1.3"/>
              <polygon points="105,120 101,113 109,113" fill="var(--ds-color-text-muted)"/>

              <rect x="58" y="120" width="94" height="28" rx="3" fill="var(--ds-color-surface-page)" stroke="var(--ds-color-border-default)" stroke-width="1.3"/>
              <text x="105" y="138" text-anchor="middle" font-family="var(--ds-font-family-mono)" font-size="11" fill="var(--ds-color-text-ink)">doc.json</text>
            </svg>
          </div>
        </div>

        <div class="visual-card hidden" data-view="state">
          <div class="vc-head">
            <span class="vc-name">SessionDraft</span>
            <span class="vc-tag">state-shape</span>
          </div>
          <div class="field-list">
            <div class="field-row">
              <span class="field-key">id*</span>
              <span class="field-type">string</span>
              <span class="field-desc">Stable block address shared by links and ops.</span>
            </div>
            <div class="field-row">
              <span class="field-key">phase*</span>
              <span class="field-type">"align" | "plan" | "run"</span>
              <span class="field-desc">Current lifecycle gate of the work.</span>
            </div>
            <div class="field-row">
              <span class="field-key">locked</span>
              <span class="field-type">boolean</span>
              <span class="field-desc">Blocks concurrent writes during an edit.</span>
            </div>
          </div>
        </div>

        <div class="visual-card hidden" data-view="html">
          <div class="vc-head">
            <span class="vc-name">Enclosure Cutaway</span>
            <span class="vc-tag amber">html</span>
          </div>
          <div class="cad-box">
            <svg width="168" height="92" viewBox="0 0 168 92" fill="none" aria-label="Isometric enclosure sketch">
              <polygon points="34,30 98,12 146,28 82,46" fill="var(--ds-color-blue-soft)" stroke="var(--ds-color-blue-solid)" stroke-width="1.4"/>
              <polygon points="34,30 82,46 82,76 34,60" fill="var(--ds-color-surface-panel)" stroke="var(--ds-color-blue-solid)" stroke-width="1.4"/>
              <polygon points="82,46 146,28 146,58 82,76" fill="var(--ds-color-surface-sunken)" stroke="var(--ds-color-blue-solid)" stroke-width="1.4"/>
              <circle cx="52" cy="30" r="2.5" fill="var(--ds-color-blue-solid)"/>
              <circle cx="98" cy="18" r="2.5" fill="var(--ds-color-blue-solid)"/>
              <circle cx="128" cy="28" r="2.5" fill="var(--ds-color-blue-solid)"/>
              <circle cx="82" cy="40" r="2.5" fill="var(--ds-color-blue-solid)"/>
              <text x="114" y="84" font-family="var(--ds-font-family-mono)" font-size="9" fill="var(--ds-color-text-muted)">140 mm</text>
              <text x="8" y="54" font-family="var(--ds-font-family-mono)" font-size="9" fill="var(--ds-color-text-muted)">32</text>
              <text x="36" y="16" font-family="var(--ds-font-family-mono)" font-size="9" fill="var(--ds-color-text-muted)">85 mm</text>
            </svg>
            <div class="cad-specs">
              <div class="cad-spec"><span>Wall</span><b>3.0 mm</b></div>
              <div class="cad-spec"><span>Mounts</span><b>4x M3</b></div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <div class="connector" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <path d="M5 9H19M19 9L15.5 5.5M19 9L15.5 12.5" stroke="var(--ds-color-blue-solid)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M19 15H5M5 15L8.5 11.5M5 15L8.5 18.5" stroke="var(--ds-color-violet-solid)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>

    <section class="panel state" aria-label="Canonical block state">
      <div class="panel-head">
        <span class="role">Canonical State</span>
        <span class="pill">doc.json</span>
      </div>
      <div class="panel-body">
        <pre class="blob" data-view="canvas"><span class="p">{</span>
  <span class="k">"id"</span><span class="p">:</span> <span class="s">"blk_9c12"</span><span class="p">,</span>
  <span class="k">"type"</span><span class="p">:</span> <span class="s">"canvas"</span><span class="p">,</span>
  <span class="k">"objects"</span><span class="p">:</span> <span class="p">[</span>
    <span class="p">{</span> <span class="k">"id"</span><span class="p">:</span> <span class="s">"n1"</span><span class="p">,</span> <span class="k">"x"</span><span class="p">:</span> <span class="n">10</span><span class="p">,</span> <span class="k">"y"</span><span class="p">:</span> <span class="n">10</span><span class="p">,</span>
      <span class="k">"w"</span><span class="p">:</span> <span class="n">76</span><span class="p">,</span> <span class="k">"h"</span><span class="p">:</span> <span class="n">32</span><span class="p">,</span> <span class="k">"text"</span><span class="p">:</span> <span class="s">"Human UI"</span> <span class="p">},</span>
    <span class="p">{</span> <span class="k">"id"</span><span class="p">:</span> <span class="s">"n2"</span><span class="p">,</span> <span class="k">"x"</span><span class="p">:</span> <span class="n">124</span><span class="p">,</span> <span class="k">"y"</span><span class="p">:</span> <span class="n">10</span><span class="p">,</span>
      <span class="k">"w"</span><span class="p">:</span> <span class="n">76</span><span class="p">,</span> <span class="k">"h"</span><span class="p">:</span> <span class="n">32</span><span class="p">,</span> <span class="k">"text"</span><span class="p">:</span> <span class="s">"Agent MCP"</span> <span class="p">},</span>
    <span class="p">{</span> <span class="k">"id"</span><span class="p">:</span> <span class="s">"n3"</span><span class="p">,</span> <span class="k">"x"</span><span class="p">:</span> <span class="n">44</span><span class="p">,</span> <span class="k">"y"</span><span class="p">:</span> <span class="n">70</span><span class="p">,</span>
      <span class="k">"w"</span><span class="p">:</span> <span class="n">122</span><span class="p">,</span> <span class="k">"h"</span><span class="p">:</span> <span class="n">32</span><span class="p">,</span> <span class="k">"text"</span><span class="p">:</span> <span class="s">"Write Authority"</span> <span class="p">},</span>
    <span class="p">{</span> <span class="k">"id"</span><span class="p">:</span> <span class="s">"n4"</span><span class="p">,</span> <span class="k">"x"</span><span class="p">:</span> <span class="n">58</span><span class="p">,</span> <span class="k">"y"</span><span class="p">:</span> <span class="n">120</span><span class="p">,</span>
      <span class="k">"w"</span><span class="p">:</span> <span class="n">94</span><span class="p">,</span> <span class="k">"h"</span><span class="p">:</span> <span class="n">28</span><span class="p">,</span> <span class="k">"text"</span><span class="p">:</span> <span class="s">"doc.json"</span> <span class="p">}</span>
  <span class="p">],</span>
  <span class="k">"edges"</span><span class="p">:</span> <span class="p">[</span>
    <span class="p">{</span> <span class="k">"from"</span><span class="p">:</span> <span class="s">"n1"</span><span class="p">,</span> <span class="k">"to"</span><span class="p">:</span> <span class="s">"n3"</span> <span class="p">},</span>
    <span class="p">{</span> <span class="k">"from"</span><span class="p">:</span> <span class="s">"n2"</span><span class="p">,</span> <span class="k">"to"</span><span class="p">:</span> <span class="s">"n3"</span> <span class="p">},</span>
    <span class="p">{</span> <span class="k">"from"</span><span class="p">:</span> <span class="s">"n3"</span><span class="p">,</span> <span class="k">"to"</span><span class="p">:</span> <span class="s">"n4"</span> <span class="p">}</span>
  <span class="p">]</span>
<span class="p">}</span></pre>

        <pre class="blob hidden" data-view="state"><span class="p">{</span>
  <span class="k">"id"</span><span class="p">:</span> <span class="s">"blk_4f9a"</span><span class="p">,</span>
  <span class="k">"type"</span><span class="p">:</span> <span class="s">"state-shape"</span><span class="p">,</span>
  <span class="k">"props"</span><span class="p">:</span> <span class="p">{</span>
    <span class="k">"name"</span><span class="p">:</span> <span class="s">"SessionDraft"</span><span class="p">,</span>
    <span class="k">"fields"</span><span class="p">:</span> <span class="p">[</span>
      <span class="p">{</span> <span class="k">"name"</span><span class="p">:</span> <span class="s">"id"</span><span class="p">,</span>
        <span class="k">"type"</span><span class="p">:</span> <span class="s">"string"</span><span class="p">,</span>
        <span class="k">"required"</span><span class="p">:</span> <span class="n">true</span> <span class="p">},</span>
      <span class="p">{</span> <span class="k">"name"</span><span class="p">:</span> <span class="s">"phase"</span><span class="p">,</span>
        <span class="k">"type"</span><span class="p">:</span> <span class="s">"align|plan|run"</span><span class="p">,</span>
        <span class="k">"required"</span><span class="p">:</span> <span class="n">true</span> <span class="p">},</span>
      <span class="p">{</span> <span class="k">"name"</span><span class="p">:</span> <span class="s">"locked"</span><span class="p">,</span>
        <span class="k">"type"</span><span class="p">:</span> <span class="s">"boolean"</span> <span class="p">}</span>
    <span class="p">]</span>
  <span class="p">}</span>
<span class="p">}</span></pre>

        <pre class="blob hidden" data-view="html"><span class="p">{</span>
  <span class="k">"id"</span><span class="p">:</span> <span class="s">"blk_7e2d"</span><span class="p">,</span>
  <span class="k">"type"</span><span class="p">:</span> <span class="s">"html"</span><span class="p">,</span>
  <span class="k">"props"</span><span class="p">:</span> <span class="p">{</span>
    <span class="k">"title"</span><span class="p">:</span> <span class="s">"Enclosure Cutaway"</span><span class="p">,</span>
    <span class="k">"allowScripts"</span><span class="p">:</span> <span class="n">false</span><span class="p">,</span>
    <span class="k">"html"</span><span class="p">:</span> <span class="s">"&lt;svg viewBox='0 0 168 92'&gt;...&lt;/svg&gt;"</span>
  <span class="p">}</span>
<span class="p">}</span></pre>
      </div>
    </section>

    <div class="connector" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <path d="M5 9H19M19 9L15.5 5.5M19 9L15.5 12.5" stroke="var(--ds-color-violet-solid)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M19 15H5M5 15L8.5 11.5M5 15L8.5 18.5" stroke="var(--ds-color-green-solid)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>

    <section class="panel agent" aria-label="Agent surface">
      <div class="panel-head">
        <span class="role">Agent Surface</span>
        <span class="pill" data-view="canvas">vision + text</span>
        <span class="pill hidden" data-view="state">markdown</span>
        <span class="pill hidden" data-view="html">vision + code</span>
      </div>
      <div class="panel-body">
        <div class="agent-stack" data-view="canvas">
          <div class="agent-thumb">
            <div class="thumb-bar">
              <span>render.png</span>
              <span>vision</span>
            </div>
            <div class="thumb-frame">
              <svg width="136" height="86" viewBox="0 0 210 156" fill="none" aria-label="Agent thumbnail of write pipeline">
                <rect x="10" y="10" width="76" height="32" rx="3" fill="var(--ds-color-blue-soft)" stroke="var(--ds-color-blue-solid)" stroke-width="1.5"/>
                <text x="48" y="30" text-anchor="middle" font-family="var(--ds-font-family-sans)" font-size="11" font-weight="600" fill="var(--ds-color-blue-text)">Human UI</text>
                <rect x="124" y="10" width="76" height="32" rx="3" fill="var(--ds-color-green-soft)" stroke="var(--ds-color-green-solid)" stroke-width="1.5"/>
                <text x="162" y="30" text-anchor="middle" font-family="var(--ds-font-family-sans)" font-size="11" font-weight="600" fill="var(--ds-color-green-text)">Agent MCP</text>
                <path d="M48 42V58H105V66" stroke="var(--ds-color-text-muted)" stroke-width="1.5"/>
                <path d="M162 42V58H105V66" stroke="var(--ds-color-text-muted)" stroke-width="1.5"/>
                <polygon points="105,70 101,63 109,63" fill="var(--ds-color-text-muted)"/>
                <rect x="44" y="70" width="122" height="32" rx="3" fill="var(--ds-color-violet-soft)" stroke="var(--ds-color-violet-solid)" stroke-width="1.5"/>
                <text x="105" y="90" text-anchor="middle" font-family="var(--ds-font-family-sans)" font-size="11" font-weight="600" fill="var(--ds-color-violet-text)">Write Authority</text>
                <line x1="105" y1="102" x2="105" y2="116" stroke="var(--ds-color-text-muted)" stroke-width="1.5"/>
                <polygon points="105,120 101,113 109,113" fill="var(--ds-color-text-muted)"/>
                <rect x="58" y="120" width="94" height="28" rx="3" fill="var(--ds-color-surface-page)" stroke="var(--ds-color-border-default)" stroke-width="1.5"/>
                <text x="105" y="138" text-anchor="middle" font-family="var(--ds-font-family-mono)" font-size="11" fill="var(--ds-color-text-ink)">doc.json</text>
              </svg>
            </div>
          </div>
          <pre class="blob"><span class="c"># blk_9c12 (canvas)</span>
<span class="t">n1</span>: Human UI
<span class="t">n2</span>: Agent MCP
<span class="t">n3</span>: Write Authority
<span class="t">n4</span>: doc.json
n1 -&gt; n3, n2 -&gt; n3, n3 -&gt; n4</pre>
        </div>

        <pre class="blob hidden" data-view="state"><span class="c"># blk_4f9a (state-shape)</span>
<span class="k">**SessionDraft**</span>

<span class="p">```</span>
<span class="t">id</span>: string (required)
  <span class="c"># Stable block address</span>
<span class="t">phase</span>: align | plan | run
  <span class="c"># Current lifecycle gate</span>
<span class="t">locked</span>?: boolean
  <span class="c"># Blocks concurrent writes</span>
<span class="p">```</span></pre>

        <div class="agent-stack hidden" data-view="html">
          <div class="agent-thumb">
            <div class="thumb-bar">
              <span>preview.png</span>
              <span>vision</span>
            </div>
            <div class="thumb-frame">
              <svg width="136" height="74" viewBox="0 0 168 92" fill="none" aria-label="Agent thumbnail of enclosure cutaway">
                <polygon points="34,30 98,12 146,28 82,46" fill="var(--ds-color-blue-soft)" stroke="var(--ds-color-blue-solid)" stroke-width="1.5"/>
                <polygon points="34,30 82,46 82,76 34,60" fill="var(--ds-color-surface-panel)" stroke="var(--ds-color-blue-solid)" stroke-width="1.5"/>
                <polygon points="82,46 146,28 146,58 82,76" fill="var(--ds-color-surface-sunken)" stroke="var(--ds-color-blue-solid)" stroke-width="1.5"/>
                <circle cx="52" cy="30" r="2.5" fill="var(--ds-color-blue-solid)"/>
                <circle cx="98" cy="18" r="2.5" fill="var(--ds-color-blue-solid)"/>
                <circle cx="128" cy="28" r="2.5" fill="var(--ds-color-blue-solid)"/>
                <circle cx="82" cy="40" r="2.5" fill="var(--ds-color-blue-solid)"/>
                <text x="114" y="84" font-family="var(--ds-font-family-mono)" font-size="9" fill="var(--ds-color-text-muted)">140 mm</text>
                <text x="36" y="16" font-family="var(--ds-font-family-mono)" font-size="9" fill="var(--ds-color-text-muted)">85 mm</text>
              </svg>
            </div>
          </div>
          <pre class="blob"><span class="c"># blk_7e2d (html)</span>
<span class="p">```html</span>
&lt;svg viewBox="0 0 168 92"&gt;...&lt;/svg&gt;
<span class="p">```</span></pre>
        </div>
      </div>
    </section>
  </div>
</div>

<script>
const buttons = document.querySelectorAll('.switch-btn');
const views = document.querySelectorAll('[data-view]');
for (const btn of buttons) {
  btn.addEventListener('click', () => {
    const mode = btn.getAttribute('data-mode');
    for (const b of buttons) {
      b.setAttribute('aria-pressed', String(b === btn));
    }
    for (const v of views) {
      v.classList.toggle('hidden', v.getAttribute('data-view') !== mode);
    }
  });
}
</script>
</body>
</html>
````

- Every block carries a stable ID, schema-checked props, a human visual renderer, an agent text renderer, and typed operations.

- Every write passes through one validated authority that enforces schema checks, optimistic hash checks, draft locks, and the prose style gate.

- Built-in typed blocks handle recurring shapes natively across software and hardware, while sandboxed `html` blocks step in only when bespoke geometry or interactivity is required.

## How a Corpus Is Organized

Every corpus declares one top-level organizing axis on its root page, in numbered reading order, using Layout Patterns. A corpus records each contract, decision, and code map once on its narrowest owning page, following Code Mapping and Decisions. Docs System itself uses the Layered pattern because one protocol spans multiple packages, mapped in the Reading Ladder below.

## Reading Ladder

Start at the page that matches your question and follow references down when you need deeper contracts.

- **Core Intent**

  - Manifesto explains why compounding understanding and human-AI alignment require a dedicated protocol.

  - Design Principles defines the non-negotiable protocol and experience rules that govern every surface and block type.

- **Architecture and Contracts**

  - System Design maps the architecture across standards, the translation layer, the data model, and hosting.

  - Translation Layer specifies how the human workbench, MCP tools, and CLI render and mutate the same canonical block tree.

  - Block Vocabulary documents the closed catalog of 23 typed blocks and their dual-surface contracts.

- **Implementation, Guides, and Reference**

  - Implementation Overview maps the system design to current packages, workbench wiring, and key implementation choices.

  - Guides holds authoring workflows, component recipes, and operator walkthroughs.

  - Specs holds working proposals and active design specifications before adoption.

  - Appendix holds the prose style guide and shared reference pages.
