Six principles govern how Docs System transfers intent between humans and AI. Four protocol principles define the shared artifact, its block contracts, its write authority, and its feedback gates. Two experience principles define how humans read and shape that artifact. Operational contracts live in System Design.

**Design principles overview**

| Principle | Layer | Owning Contract |
| --- | --- | --- |
| One Artifact, Two Native Surfaces | Protocol | Translation Layer |
| Stable Identity and Typed Contracts | Protocol | Document Tree & Block Design |
| One Validated Write Authority | Protocol | Mutation Model & Undo and History |
| Feedback and Quality at the Gate | Protocol | Authoring Lints & Agent Feedback Envelope |
| Show the Shape, Support With Prose | Experience | Style Guide (Structure) |
| Restrained, Bounded Surfaces | Experience | Editor Design & Style Rail |

## Protocol Principles

### One Artifact, Two Native Surfaces

One canonical document serves humans and agents through separate, equally important reading and editing surfaces. Translation Layer owns how canonical state projects to each surface.

- Humans and agents process information differently, so each needs a surface tuned to how it reads and acts.

- Neither reader is primary, so canonical state carries the structure both renderers need without degrading either view.

### Stable Identity and Typed Contracts

Every block carries a stable ID that outlives edits and reordering, and every block type registers a closed schema, typed actions, and deterministic agent projection in Block Design. Annotations, patches, proposals, and cross-doc links anchor directly to those IDs.

- Stable block IDs let humans and agents target the exact same block without fragile text matching.

- Closed schemas protect the shared tree while letting the block catalog grow cleanly as new visual types earn their place.

- Generalized blocks stay bounded at their envelope: sandboxed `html` handles one-off visuals, and `app-embed` renders live server views inline.

### One Validated Write Authority

Every write from the browser editor, MCP tools, or CLI flows through one shared server authority. Every mutation checks block schemas, optimistic content hashes, active draft locks, and history-first saves before replacing `doc.json`.

- Shared write guards prevent concurrent human and agent edits from silently overwriting each other.

- Atomic validation guarantees that neither surface can leave a corrupt document or broken sidecar behind.

### Feedback and Quality at the Gate

Structural, style, tree-health, and visual checks run as automated gates during editing and before completion rather than living as passive advice. Authoring Lints and the proposed Agent Mutation Feedback Envelope define how every edit reports what is wrong before work continues.

- Automated lints, tree-health checks, and visual previews catch broken layout, crowded folders, and prose walls immediately.

- Every block mutation returns structured feedback in the same loop so agents fix defects before moving on.

## Experience Principles

### Show the Shape, Support With Prose

Visualizations and structured blocks are the first line of defense when explaining how a system, physical build, or plan works. Prose plays the supporting role by stating why, constraints, and transitions rather than repeating what the block already shows. Style Guide (Structure) owns the shape-to-block routing table and escalation razor.

- An AI absorbs hundreds of thousands of tokens in an instant, while a human cannot read a thousand words a second.

- Visual and spatial blocks match human reading bandwidth so one diagram conveys what ten paragraphs of prose hide.

- Use a native typed block when one fits the shape, and reserve sandboxed `html` or `app-embed` for custom visuals or live inline apps.

### Restrained, Bounded Surfaces

Each reading surface aims for the quiet clarity of pen-and-paper thinking, while bounded theme knobs let authors tune typography, spacing, and contrast live without touching system chrome.

- One ink, one accent, and controls revealed on interaction remove decorative clutter so structure stands out.

- Closed token vocabularies auto-save to one shared Global theme without letting theme data break layout or hijack application chrome.
