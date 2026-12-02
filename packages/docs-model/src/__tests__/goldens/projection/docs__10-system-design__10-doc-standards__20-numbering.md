In a curated ordered corpus, every doc and folder carries a two-digit prefix so every listing sorts identically in the sidebar, the terminal, and a render. Host-managed corpora, such as Knowledge Sessions ordered by record type or date, can use host slugs instead of numeric prefixes.

This page defines tens-first numbering, the 9-sibling cap, reserved ranges, host-managed exemptions, and live `tree_health` checks on folder structure.

## Structure

```
00-foundation/  # 00 is the early or foundational prefix, used sparingly
10-system-design/  # top-level sections step by ten: 10-, 30-, 40-
└── 10-doc-standards/
    ├── 10-structure/  # children start at 10
    ├── 20-numbering/  # appends continue by ten: 20-, 30-, 40-
    ├── 25-new-standard/  # insert-only mid-gap prefix (hypothetical, counts toward the 9-sibling cap)
    └── 30-cross-doc-linking/  # existing sibling stays at 30 without URL churn
30-implementation/  # design mapping and implementation choices for the current code
40-guides/  # task-focused guides and runbooks
99-appendix/  # appendix and meta material
```

## The Rule

Curated trees follow tens-first numbering and a 9-sibling cap, checked by `tree_health`, while host-managed folders use host slugs.

- **Prefix Format and Tens-First Appends**

  - Prefix every curated doc and folder with two digits and a hyphen, such as `XX-lowercase-hyphenated-name`.

  - Default to tens (`10-`, `20-`, `30-` through `90-`) when you append new siblings.

- **Nine-Sibling Cap and Mid-Gap Inserts**

  - Cap every curated numbered folder at 9 numbered siblings.

  - Use mid-gap prefixes such as `15-` or `25-` only to insert between existing siblings without changing URLs. Each mid-gap sibling still uses one of the 9 slots.

  - Never pack consecutive numbers such as `10-`, `11-`, and `12-`. Group crowded siblings into sub-bundles instead.

- **Live Tree Health Checks**

  - When a folder crosses 9 numbered siblings or packs consecutive numbers, `docs_create`, `docs_move`, `docs_tree`, and `docs_check` return live `tree_health` findings.

  - The `tree.sibling-cap` and `tree.dense-numbering` findings direct the author to group siblings into sub-bundles before finishing.

- **Host-Managed Corpora**

  - Host-managed corpora ordered by record type, date, or host ID can use unnumbered host slugs instead of numeric prefixes.

  - `tree_health` skips unnumbered and mixed host-managed folders automatically, including Knowledge Base `areas/`, `projects/`, and `sessions/`.

| Range | Reserved for |
| --- | --- |
| 00 to 09 | Early or foundational content, used sparingly. 00 is a plain sort prefix, not a reserved slot. New sections start children at 10. |
| 10 to 89 | Main content |
| 90 to 98 | Late or supplementary content |
| 99 | Appendix and meta |

Violations in curated folders include more than 9 numbered siblings, consecutive dense packing (`10-`, `11-`, `12-`), mixed prefix formats, and `99-` outside appendix pages.

## Why

- **Ordered for human reading**

  - The numbers are for people first.

  - Prefixes put reading order in the filesystem itself, so the sidebar, the terminal, and the render agree without a manifest.

- **Insertion is local**

  - A new doc lands mid-gap without moving siblings, which preserves reference targets while the folder stays within 9 siblings.

- **A clean search path for agents**

  - Second to human reading, and just as real.

  - The same explicit order tells an agent where to search and where to land a change.

- **Exhaustion is a signal**

  - Crossing 9 siblings means the folder needs sub-bundles. Packing consecutive numbers hides that signal and triggers `tree.dense-numbering`.
