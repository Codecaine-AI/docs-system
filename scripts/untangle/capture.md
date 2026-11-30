# Fixture read capture

Run the Linux capture from the repository root through the isolation preflight.
The preflight creates a private home and daemon state under its temporary directory.
Capture stdout outside the checkout, then repeat on the next revision and compare the two files with cmp.

```sh
bun --no-env-file scripts/untangle/preflight.ts "$PWD/scripts/untangle/capture.ts" > "$TMPDIR/read-capture.json"
```

The HTTP inventory comes from the standalone app's registered GET routes.
The MCP inventory comes from the service's tool schemas. Authoring tools
require a task ID, and docs_begin creates that task. Each new read needs a
probe or a named exclusion. The artifact includes the tool catalog, request
arguments, HTTP status, headers and bodies, and both MCP result forms.
The corpus supplies 15 pages, a Canvas, a Sequence, an SVG and a backlink.
The checked-in themes and built-in code themes supply the theme catalogs.

## Coverage limits

- GET /api/events produces an unbounded stream. Static viewer assets require a built SPA. PDF export uses POST and a browser.
- The corpus has no changeset. docs_changeset_read records the missing-ID response. The annotation, proposal and changeset lists have no populated review state.
- The daemon and supervisor own /health, /tools, /rpc, /api/status, /api/projects, /api/discovery, the project proxies, the directory and the viewer assets. These transports require running processes. The capture exercises their local tool catalog and call dispatcher directly.
- Global and imported user themes require user state. The capture uses the repository themes and built-in code themes. It disables the external judgment engine.
- docs_check reports the existing sequence source lint on 40-embeds. The capture keeps the error response.

## Repeatability

The fixture copy has fixed file times because Git stores no mtimes.
The managed service receives a fixed fixture project ID and build ID.
Guidance uses /proc/self/cwd as its repository path so each worktree reads its
own checked-in sources under the same path. Two independent captures showed
three varying fields. The capture replaces the top-level MCP call_id,
docs_capabilities scope.workspace, and updatedAt on each backlinks result row.
It checks both MCP representations before replacing those fields.
