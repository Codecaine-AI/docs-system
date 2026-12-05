The HTML block renders a self-contained HTML/CSS artifact inside an isolated iframe. Use it for a freeform diagram or an interactive explanation that does not fit a typed diagram component.

## When to Use

Use HTML blocks for bespoke geometry, physical layouts, screen mockups, or spatial animations that no typed block can draw.

## Good vs Bad HTML

Good HTML shows physical geometry or bespoke spatial layout that a table or box chart cannot express. This 4U elevation shows exact unit heights, port faces, and airflow direction:

> **HTML: Good HTML: 4U Rack Elevation with Physical Slot Geometry**

```html-embed
<!doctype html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #10131a; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 16px 20px; }
  .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .badge { font-size: 11px; font-weight: 700; letter-spacing: .06em; padding: 3px 9px; border-radius: 999px; color: #34d399; border: 1px solid rgba(52,211,153,.4); background: rgba(52,211,153,.1); }
  .rack { border: 2px solid #334155; border-radius: 8px; padding: 8px; background: #0b0e14; display: grid; gap: 6px; }
  .u { display: grid; grid-template-columns: 36px 1fr 140px; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 5px; background: #161c28; border: 1px solid #263145; font-size: 12.5px; }
  .u-num { font-family: ui-monospace, monospace; color: #64748b; font-weight: 700; }
  .ports { display: flex; gap: 4px; align-items: center; }
  .p { width: 10px; height: 10px; border-radius: 2px; background: #1e293b; border: 1px solid #475569; }
  .p.on { background: #22c55e; border-color: #86efac; }
  .p.sfp { width: 14px; background: #2563eb; border-color: #93c5fd; }
  .air { font-family: ui-monospace, monospace; font-size: 11px; color: #38bdf8; text-align: right; }
</style>
</head>
<body>
  <div class="head">
    <strong style="font-size:13.5px">4U Lab Rack Front Elevation (1U Pitch and Port Layout)</strong>
    <span class="badge">GOOD HTML · BESPOKE LAYOUT</span>
  </div>
  <div class="rack">
    <div class="u"><span class="u-num">U4</span><div class="ports"><strong style="margin-right:8px">Edge Router 10G</strong><span class="p on"></span><span class="p on"></span><span class="p sfp"></span><span class="p sfp"></span></div><span class="air">18 W · front intake</span></div>
    <div class="u"><span class="u-num">U3</span><div class="ports"><strong style="margin-right:8px">Core Switch 24P</strong><span class="p on"></span><span class="p on"></span><span class="p on"></span><span class="p on"></span><span class="p on"></span><span class="p"></span><span class="p sfp"></span><span class="p sfp"></span></div><span class="air">42 W · front intake</span></div>
    <div class="u"><span class="u-num">U2</span><div class="ports"><strong style="margin-right:8px">Compute Shelf 01</strong><span class="p on"></span><span class="p sfp"></span></div><span class="air">24 W · rear exhaust</span></div>
    <div class="u"><span class="u-num">U1</span><div class="ports"><strong style="margin-right:8px">UPS Battery 1500VA</strong><span class="p on"></span></div><span class="air">98% · passive vent</span></div>
  </div>
</body>
</html>
```

Bad HTML builds generic metric cards or arrow-connected boxes that hide structured data from lints and agents. Replace patterns like the one below with a `structured-table`, `chart`, or `canvas` block:

> **HTML: Bad HTML: Generic KPI Cards Connected by Arrows**

```html-embed
<!doctype html>
<html>
<head>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #10131a; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 16px 20px; }
  .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .badge { font-size: 11px; font-weight: 700; letter-spacing: .06em; padding: 3px 9px; border-radius: 999px; color: #f87171; border: 1px solid rgba(248,113,113,.45); background: rgba(248,113,113,.12); }
  .row { display: flex; align-items: center; gap: 10px; }
  .kpi { flex: 1; background: #161c28; border: 1px dashed #ef4444; border-radius: 8px; padding: 12px; }
  .lbl { font-size: 11px; color: #94a3b8; text-transform: uppercase; }
  .val { font-size: 22px; font-weight: 700; margin-top: 4px; color: #fca5a5; }
  .arr { color: #64748b; font-size: 18px; font-weight: 700; }
</style>
</head>
<body>
  <div class="head">
    <strong style="font-size:13.5px">Pipeline Summary (Anti-Pattern)</strong>
    <span class="badge">BAD HTML · USE TABLE OR CHART</span>
  </div>
  <div class="row">
    <div class="kpi"><div class="lbl">Pages</div><div class="val">84</div></div>
    <div class="arr">→</div>
    <div class="kpi"><div class="lbl">Checks</div><div class="val">14</div></div>
    <div class="arr">→</div>
    <div class="kpi"><div class="lbl">Pass Rate</div><div class="val">100%</div></div>
  </div>
</body>
</html>
```

> **WARNING** — Do not use HTML for system maps, flows, state machines, ER diagrams, tables, or standard charts. Use the matching typed block so docs_check and downstream agents can inspect the structure.

## State Schema

HTML source lives in props rather than delta text. The block carries no sidecar and travels with its document.

**HtmlState**

```
html: string  # HTML fragment or document; up to 1,048,576 characters.
title: string  # Accessible frame label. Blank inserts use a fallback label until authored.
caption?: string  # Legacy metadata retained for compatibility. The renderer ignores it. Put visible captions inside html.
height?: integer  # Initial layout height and no-JavaScript fallback, 120 to 2000 pixels; defaults to 400. Measured content determines the fitted preview height.
allowScripts?: boolean  # Defaults to false. Explicit true permits inline scripts in the isolated frame.
```

```json
{
  "html": "<p>Local HTML diagram</p>",
  "title": "Local HTML diagram",
  "height": 200
}
```

## Typed Actions

Insert and update the block through the generic typed block operations. The editor slash menu includes HTML. Both the editor and read view fit the artifact to the document width and provide a separate Expand button. Put visible labels and captions inside the HTML source. Edit the title, HTML source, initial height, and script setting through the block props.

## Doc Renderer

The read view, editor preview, static Docs export, and article publisher use the shared HTML renderer. It emits srcdoc at render time, so markup and inline styles appear without the host JavaScript bundle. Automatic fitting and viewer controls require the host JavaScript bundle. Without it, the frame uses the authored height and native scrolling.

- The sandbox grants allow-scripts but never same-origin access. With allowScripts false, Content Security Policy permits only the exact measurement script by its SHA-256 hash. Author scripts and event handlers remain blocked. Setting allowScripts true permits author inline scripts. The frame cannot read the parent page or its cookies.

- A Content Security Policy precedes author markup.

  - The Content Security Policy blocks fetch, external scripts, external stylesheets, remote images, nested frames, objects, forms, and base URL changes.

  - Inline CSS and data images, fonts, and media are permitted.

- Embed CSS, JavaScript, and data assets directly. Relative files, CDN libraries, and external API calls do not work. The sandbox is not a complete network isolation boundary because frame self-navigation can still request another URL. Do not include secrets in HTML.

- The inline preview fits the artifact to the document width and stops at a height cap.

  - A wide artifact scales down to the column width, and an artifact never scales up past its natural size.

  - The preview area is at most 600 pixels tall, or 70% of the window height when that is less. Taller content scrolls inside the area at its readable size.

  - Content changes and window resizing update the fit.

- Expand opens the same iframe in a full-screen viewer and keeps its interaction state.

  - The viewer opens at Fit. The 100% control shows the artifact at full size, and the zoom controls scale it.

  - The viewer scrolls when zoomed content is larger than its area. Close or Escape returns focus to Expand.

  - Expansion animates from the inline block over 260 milliseconds, and closing returns over 240 milliseconds. Reduced-motion preferences turn off both animations.

> **HTML: Interactive HTML example**

```html-embed
<style>button{font:inherit;padding:12px;border-radius:8px;border:1px solid #777}p{font-size:14px}</style><button onclick="this.textContent=Number(this.textContent)+1" aria-label="Increase counter">0</button><p>This button runs entirely inside the HTML frame.</p>
```

## Agent Renderer

The agent projection labels the artifact with its title and includes the raw source in an html-embed fenced listing. Projection is for inspection. It is not a lossless interchange format for every prop. Canonical doc.json keeps all props.

The migration importer recognizes an explicit Html component with title, optional height, optional caption, and allowScripts="true" attributes. Ordinary fenced html listings remain code examples and are never run implicitly.

```mdx
<Html title="Diagram" height="240">
<style>p { color: teal; }</style>
<p>Self-contained diagram</p>
</Html>
```

## Theme

The iframe adds no visible border, caption, or body padding. A separate control row keeps Expand outside the artifact's interactive content. The iframe body advertises light and dark color schemes. Author CSS owns the artifact palette and spacing, isolated from the host page.

## Agent Adapter

The rich-text family owns this block. Its closed state schema drives discovery, blank insertion, and scalar prop edits. Existing connections must refresh their tool schema after installing a version that adds the html type.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `html.empty` | Rules | Gate | Provide both a non-empty props.title and non-empty self-contained props.html |
| `html.external-resource` | Rules | Gate | Inline all styles, scripts, SVGs, and images or use data URIs. Never reference remote |
| `html.script-flag` | Rules | Gate | Set allowScripts: true whenever props.html contains an executable script tag or inline event handler |
| `html.text-heavy` | Rules | Advise | Keep HTML blocks focused on visual structure (advisory max 350 visible words) and put |
| `judge.html-visual-quality` | Judge | Advise | Inspect the returned Chromium PNG for clipped or overlapping text, unreadable contrast, or broken |
