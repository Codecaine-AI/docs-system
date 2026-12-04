The HTML block renders a self-contained HTML/CSS artifact inside an isolated iframe. Use it for a freeform diagram or an interactive explanation that does not fit a typed diagram component.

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
