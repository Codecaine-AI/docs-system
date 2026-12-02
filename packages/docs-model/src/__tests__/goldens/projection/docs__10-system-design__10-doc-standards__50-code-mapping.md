Code mapping connects a system's behavioral contract to its source files and records why the current code is built that way. These rules apply to every software corpus regardless of which Layout Patterns axis its root uses. An agent whose change conflicts with a recorded decision entry must file a proposal instead of silently deviating.

## Structure

Every software corpus keeps stable behavior separate from volatile build choices while placing code maps on the narrowest owning page along its L1 axis.

**Where code maps and decision entries live by layout**

| Layout Axis | Owning Page | How Code Maps Connect |
| --- | --- | --- |
| Pipeline (Stage-First) | Owning stage bundle | Stage body holds the contract, while code pointers and decision entries sit on the same stage page |
| Concept Reading-Arc | Owning concept bundle or optional trailing `90-implementation` | Concept body holds the model, while code maps and decision entries sit on the concept page or in `90-implementation` |
| Layered | `30-implementation` area page | Area page mirrors one top-level source subdivision and links up to `10-system-design` |

Whether placed on a stage page, a concept page, or a `30-implementation` area page, code-bound documentation uses four parts.

- **Behavior Contract (Page Body)**

  - The page body states the stable behavior and interface contract that survives refactors.

  - On Layered corpora, that contract lives on the linked `10-system-design` page instead of repeating in `30-implementation`.

- **Code Pointers (Source References)**

  - Typed `source` references from Cross-doc linking map the contract to the real directories, files, or symbols that implement it.

  - On Layered area pages, a one-sentence role line names the source path and upward `governed-by` links point to constraining design pages.

- **Decision Entries**

  - Volatile current build choices and structural conventions live in Decision / Why / Applies to entries so code churn does not erode the contract.

- **Orientation Roster (Optional)**

  - List one line per instance when an area holds a set, such as a module roster or connector list.

Code pointers use typed `SpectreRef` spans with `kind: "source"` so documents link directly to repo-relative files, exported symbols, and lines.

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

Source-area mapping operates within the universal L3 bundle limit in Structure, stopping at top-level source subdivisions rather than mirroring nested code folders.

```
30-connectors/  # Owning page pointing into src/connectors/, holding HTTP rules as decision entries and source refs instead of a child bundle
40-storage/  # Owning page pointing into src/storage/, keeping file-local internals in source code
```

## The Rule

Five rules keep code maps shallow, accurate, and enforceable across every layout pattern.

- **Stop at the L3-to-Source Boundary**

  - Operate within the universal L3 bundle limit in Structure, never mirroring source files one-to-one in documentation bundles.

  - Point from owning pages into code with typed `source` references, while file-local detail stays in source comments and docstrings.

- **Separate Contracts From Decision Entries**

  - Keep the stable behavior contract in the page body and put volatile current build choices in decision entries so refactors do not erode contracts.

  - Include an entry only when it locates how code realizes a contract, explains a build choice, or governs future additions under a path.

  - For example, if thirty data connectors extend a base class, record that rule so connector 31 follows it because comments cannot govern unwritten files.

- **Use the Decision / Why / Applies to Format**

  - **Decision**

    - State the build choice or structural rule in one sentence.

  - **Why**

    - State the reasoning behind the choice, including any rejected alternative when known.

  - **Applies to**

    - List the source paths the rule covers, including future code added under them.

- **Conform or Propose**

  - Follow every recorded decision entry that covers the source paths your change touches.

  - File a proposal when a change conflicts with an entry, because silent deviation is never allowed.

- **Accrete Lazily**

  - Add a code map or decision entry only when a mapping, build choice, or structural rule needs explanation, never as filler per directory.

  - A concise owning page that carries only its contract and top-level source pointers is complete until a real decision arises.

### What Stays Out

Code mapping stays bounded by keeping contracts, file-local detail, and dated artifacts in their proper homes.

**Layout-neutral code mapping boundaries**

| Content | Boundary Rule | Proper Home |
| --- | --- | --- |
| Stable contracts and schemas | Keep out of decision entries so refactors do not rewrite contracts | Owning concept, stage, or design page body |
| File-local implementation detail | Keep out of docs bundles so comments stay beside the lines they explain | Source comments and docstrings |
| One-to-one source file mirrors | Stay within the universal L3 bundle limit and stop at top-level source subdivisions | Typed source references from owning pages |
| Point-in-time reports and run logs | Keep out of evergreen pages because evergreen docs state present truth | Temporal logs or session artifacts |
| Unexplained directory filler | Never add empty pages for directories that carry no structural rule | Lazy accretion only when a rule exists |

### Salvage Before Delete

Remove a point-in-time report or run log from an evergreen tree only after extracting any live rules buried inside it.

- Extract live behavioral contracts from a parity analysis and real structural choices from a findings log into their owning evergreen pages.

- Delete the dated report only after the salvage pass finishes, never instead of salvaging.

## Why

Clear boundaries between contracts, decisions, and source code keep documentation useful through refactors.

- **Contracts Survive Code Churn**

  - Separating stable behavior in the page body from volatile build choices in decision entries stops routine refactors from rewriting system contracts.

- **Unwritten Code Needs a Home**

  - Inline comments reach only files that already exist, so a shared decision entry is the only place that can govern future files under a path.

- **Proposals Keep Architecture Deliberate**

  - A structural convention survives only while every change to it is an explicit decision, because one silent deviation makes the next one invisible.

- **Shallow, Lazy Maps Survive Churn**

  - File-by-file mirrors and proactive directory filler go stale on every move, whereas entries added when a real rule is needed stay accurate.
