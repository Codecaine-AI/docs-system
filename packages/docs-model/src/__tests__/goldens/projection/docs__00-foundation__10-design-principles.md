These nine principles govern how Docs System transfers intent between humans and AI. Six protocol principles define the shared artifact, its block contracts, and its write authority. Three experience principles define how humans inspect, shape, and trust that artifact. Operational contracts live in System Design.

## Protocol Principles

### One Artifact, Two Equal Readers

One canonical document serves humans and agents through separate, equally important reading and editing surfaces. Translation Layer owns how canonical state projects to each surface.

- Humans and agents process information differently, so each needs a surface tuned to how it reads and acts.

- Neither reader is primary, so canonical state carries the structure both renderers need without degrading either view.

### Stable Identity Is a Contract

Every block carries a stable ID that outlives edits and reordering. Annotations, patches, proposals, and cross-doc links anchor directly to those IDs.

- Stable addresses let humans and agents target the exact same block without positional guesswork or fragile text matching.

### Blocks Are Closed Contracts

Each block type in `DOC_BLOCK_TYPES` owns its closed state schema, typed actions, human renderer, agent renderer, and theme knobs. Block Design owns this bundle contract.

- Closed schemas protect the shared tree by rejecting undeclared state before it reaches disk.

- The `html` block is the one sanctioned exception, closed at its sandboxed envelope while remaining opaque inside.

- Co-located state, actions, renderers, and theme controls keep extension explicit and bounded enough to add a type cleanly.

### The Vocabulary Stays Small

The canonical block catalog stays deliberately curated for intent transfer across building and alignment work, spanning software, physical builds, plans, and research. General-purpose app features such as databases or Kanban boards stay out, and there is no arbitrary React plugin escape hatch.

- A small vocabulary keeps rendering predictable, the editor learnable, and the agent edit surface enumerable.

- One-off visual shapes prove themselves in sandboxed `html` before recurring patterns earn promotion into a first-class block type.

### One Validated Write Authority

Every write from the browser editor, MCP tools, or CLI flows through one shared server authority. Every mutation checks block schemas, optimistic content hashes, and active draft locks before touching disk.

- Shared write guards prevent concurrent human and agent edits from silently overwriting each other.

- Atomic validation guarantees that neither surface can leave a corrupt document or broken sidecar behind.

### Style Is Enforced at the Gate

Clarity and structural rules run as automated gates during editing and before completion rather than living as passive advice. Style Guide owns the rules enforced at the gate.

- Automated lints and judgment gates catch walls of prose, packed bullets, and mismatched counts before drift settles in.

- Every agent receives the same feedback immediately after each edit, turning writing quality into a verifiable invariant.

## Experience Principles

### Show the Shape, Support With Prose

Visualizations and structured blocks are the first line of defense when explaining how a system, physical build, or plan works. Prose plays the supporting role by stating why, constraints, and transitions rather than repeating what the block already shows. Style Guide (Structure) owns the shape-to-block routing table and escalation razor.

- An AI absorbs hundreds of thousands of tokens in an instant, while a human cannot read a thousand words a second.

- Visual and spatial blocks match human reading bandwidth so one diagram conveys what ten paragraphs of prose hide.

- Pick the most constrained block that carries the shape so built-in typed blocks stay the default and sandboxed `html` remains an earned exception paired with a prose claim.

### Make It Your Own

Every typed block exposes its visual capabilities through bounded theme knobs that auto-save to one shared Global theme. System UI chrome remains fixed so every customized theme still feels like the same tool.

- Visual controls let authors tune typography, spacing, and contrast live without writing CSS by hand.

- Closed token vocabularies make documents feel personal without letting theme data break layout or hijack application chrome.

### Restraint Is the Aesthetic

Each surface uses one ink and one accent, revealing extra controls on interaction and adding boxes only when clarity demands them. Restraint removes competing encodings such as decorative icons, rainbow badges, and heavy framing rather than merely muting them.

- The reading surface aims for the quiet clarity of pen-and-paper thinking so structure and intent stand out immediately.
