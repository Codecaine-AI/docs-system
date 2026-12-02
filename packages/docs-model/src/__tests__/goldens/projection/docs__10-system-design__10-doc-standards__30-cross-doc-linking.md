Pages link to other docs and to repository files through typed reference spans instead of plain paths in prose. One shared contract covers both internal `doc` references and external `source` references. This page defines the reference shape, compares link kinds and enforcement limits, and states the universal linking rules.

## Structure

Every typed reference uses `SpectreRef` inside a delta span's `attributes.reference` object. The span's `insert` text supplies the visible prose label unless `label` overrides it.

**SpectreRef** — packages/docs-model/src/spectre-ref.ts#SpectreRef

```
kind: "doc" | "source"  # Selects lookup mode. `doc` targets a corpus bundle and `source` targets a repo file or folder.
path: string  # Non-empty corpus-relative bundle path for `doc`, or repo-relative path for `source`.
section?: string  # Heading anchor inside a target `doc` bundle.
symbol?: string  # Exported symbol or identifier inside a `source` file.
line?: number  # Finite 1-based line number inside a `source` target.
label?: string  # Display text override. When omitted, the viewer renders the span's insert text.
```

```json
{
  "kind": "source",
  "path": "src/spectre-ref.ts",
  "symbol": "SpectreRef",
  "line": 10
}
```

```json
{
  "insert": "structure",
  "attributes": {
    "reference": {
      "kind": "doc",
      "path": "10-system-design/10-doc-standards/10-structure"
    }
  }
}
```
> **L2 (Prose label):** The span text renders inline as prose on both reading and agent surfaces.
> **L6 (Tracked doc path):** The backlinks index tracks this path and rewrites it when the target bundle moves.

## Link Kinds and Enforcement

This table compares the three link forms in order from tracked doc references to external web links.

**Comparison of doc references, source references, and external URLs**

| Kind | Target | Backlinks | Auto-rewrite on move | Verified by | UI action |
| --- | --- | --- | --- | --- | --- |
| `doc` | Corpus bundle | Indexed | Yes | Local CLI | Side peek or open |
| `source` | Repo file or folder | Indexed | No | Local CLI only | Tooltip only |
| `link` | External URL | Not indexed | No | Not checked | New tab |

Running `docs links check` in `docs-cli` rescans `.index/backlinks.db` and verifies both `doc` bundle paths and `source` paths against the repository root. Neither CI nor MCP `docs_check` runs `source` path verification yet. In the workbench, `source` references display a path tooltip and have no click target yet.

## The Rule

Five universal rules keep references accurate, sparse, and easy to follow.

- **Typed Reference Spans, Never Raw Paths**

  - Use `reference` spans for doc and source targets because a plain path in prose is invisible to the index.

  - Write full repo-relative paths for `source` targets, never bare filenames or vague pointers.

- **One Canonical Home**

  - Link to a concept's owning bundle, never into another section's internal details.

  - Reference what crosses a boundary at that boundary.

- **No Ancestor Links**

  - Avoid mechanical upward navigation links because the sidebar already shows parent pages. Link to an ancestor only when referring substantively to a concept or contract defined on that page.

  - Cross-doc and `source` links work across every organizing axis. Upward `governed-by` links are a Layered layout convention in Layout Patterns, paired with the mapping rules in Code Mapping and Decisions.

- **A Link Is a Claim**

  - Link the first mention of a target where the reader needs it, inline with context explaining why it matters.

  - Cut decorative links, and add a related files list at the end only when a page cites four or more source files.

- **No Mutual Deferral**

  - One page owns the substance of a topic, and every other page references it.

  - Two pages pointing at each other for the full explanation mean neither page owns it.

## Why

Typed spans turn references from fragile text into data the tooling can inspect and maintain.

- **Tracked Links Stay Auditable**

  - Moving a bundle through the move pipeline rewrites every inbound `doc` reference automatically.

  - Running `docs links check` locally reports both broken bundle targets and moved source paths.

- **Restraint and Inline Context Keep Links Useful**

  - A reference renders as prose mid-sentence so the reader arrives at the target with the question already framed.

  - When every link signals genuine need, a reader can afford to follow them.

- **A Tree for Navigation, a Web for Substance**

  - Parent abstracts stay the one place hierarchy navigation happens, while typed references connect related concepts across branches.
