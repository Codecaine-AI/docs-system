Code mapping is an optional standard for corpora tied to a codebase. Typed source references connect any doc page directly to real directories, files, exported symbols, and lines, while automated link checks verify that each target exists.

> **INFO: Optional Capability** — Non-code corpora skip this standard. Software corpora add source references wherever direct links into live code help readers trace a contract, without building mirror pages for every directory.

## Direct Code Linking

Code pointers use typed `SpectreRef` spans with `kind: "source"` so prose, tables, and state shapes link straight to repo-relative files, exported symbols, and lines. Both `docs links check` and MCP `docs_check` (`code_links`) verify that each referenced path exists.

**SourceReference (SpectreRef)**

```
kind: "source"  # Must be "source" for a code pointer ("doc" targets another bundle).
path: string  # Repo-relative directory or file path with no leading slash or registry prefix.
symbol?: string  # Optional exported function, type, or constant name inside the target file.
line?: number  # Optional 1-based line number when a pointer targets a specific block of code.
label?: string  # Optional display label rendered in prose and Markdown projection instead of the raw path.
```

```json
{
  "kind": "source",
  "path": "packages/docs-server/src/tree-health.ts",
  "symbol": "checkTreeHealth",
  "line": 90,
  "label": "checkTreeHealth()"
}
```

## The Rule

Three rules keep code links accurate without turning documentation into a file mirror.

- **Link Directly Instead of Mirroring Files**

  - Point from owning pages into real source paths with typed `source` references.

  - Stay inside the L3 bundle limit in Structure and keep file-local detail in source comments.

- **Keep Stable Contracts Separate from Code Churn**

  - Describe behavior, data shapes, and invariants in the owning page body.

  - Record short implementation choices only when a convention governs future code under a path.

- **Use Verified Repo-Relative Paths**

  - Write paths relative to the repository root with no leading slash.

  - Rely on `docs links check` and MCP `docs_check` to catch moved or deleted files.

## Why

Direct typed links keep documentation grounded in live code without forcing every directory into a parallel folder tree or heavyweight decision log. Readers jump straight from a behavioral contract to the file or symbol that implements it, and automated checks catch stale paths as code moves.
