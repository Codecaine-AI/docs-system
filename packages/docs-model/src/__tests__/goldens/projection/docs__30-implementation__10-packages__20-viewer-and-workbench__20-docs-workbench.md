The runnable Bun server, Vite SPA, and Electron wrapper for a docs tree. It is the only package where docs-server and docs-viewer meet. Source: `packages/docs-workbench`.

## Governed By

Editor design: the surfaces and system UI the host composes.

The mutation model: the write contract the host's transport policy carries.

## Decisions

### The app is a deliverable cut, not a library

- docs-workbench owns deliverable concerns: server startup, browser routing, transport policy, host embeds, theme settings, and desktop lifecycle. The Bun host mounts docs-server routes and the Effect UI host composes docs-viewer surfaces, with no lower package importing docs-workbench.

- Why: None of these concerns changes the document format, write authority, or viewer contract, so they stay replaceable glue. Another host can embed either side without inheriting this shell, and the shell can change without moving the contracts below it. Rejected: a load-bearing app that reimplements either side.

- Applies to: `packages/docs-workbench`. Every future host feature stays composition glue.

### Host policy lives in web/src/data

- Transport, hash, and session policy live in `packages/docs-workbench/web/src/data`. The `data/api/` folder splits live HTTP and static-export requests across per-area modules (docs, annotations, proposals, changesets, themes, and events).

- Why: One transport boundary and one actor identity keep lock ownership, writes, and self-echo filtering naming the same session. Scattering fetch calls through pages was rejected because policy then diverges per surface.

- Applies to: `packages/docs-workbench/web/src/data`. Every future data source, mutation helper, and event consumer routes through this layer.

### The shell owns the theme frame and its persistence

- Decision: The workbench shell applies and persists the active theme. When `GET /api/serve-config` reports `globalTheme: true`, the shell loads the shared Global theme and auto-saves style-rail edits to it, including component token files. A host without a Global theme falls back to the repository's Living Default at `themes/default/theme.json`. `packages/docs-workbench/web/src/shell/App.tsx` selects, loads, and saves the theme. `packages/docs-workbench/web/src/shell/StyleRail.tsx` exposes theme frame values as CSS variables consumed by the document page and anchors the rail's panel widths, and `packages/docs-workbench/web/src/theme/style-rail.css` anchors the two-pane grid. Persistence flows through the server theme routes under shell authority, and Global Theme Wiring lists the files involved.

- Why: Style state combines invocation flags, browser storage, DOM state, and server persistence, which are host concerns by definition. Viewer-owned theme persistence was rejected, so the viewer stays presentation-only.

- Covers the Global theme folder, `themes/`, `web/src/App.ts`, `StyleRailPanel`, `theme-boot.ts`, and `web/src/theme`. Future style surfaces keep persistence in the shell.
