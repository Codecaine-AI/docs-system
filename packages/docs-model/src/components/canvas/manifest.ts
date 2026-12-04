"use client";

import type { ComponentManifest } from "../types";

export const manifest: ComponentManifest = {
  name: "canvas",
  ownedTypes: ["canvas"],
  description:
    "Canvas answers \"What connects to what?\" on a board of boxes and wires. Set the board's family to the kind of diagram it draws: system-map for subsystems, ownership boundaries, and dependencies, flow for ordered steps and decisions, hierarchy for a single-parent tree, state-machine for states and transitions, and data-model for two or more related records drawn as entity cards with a cardinality on each wire end. Group related parts and label a connection only with what crosses it. For a decomp harness, show the orchestrator, workers, tool service, sandboxes, and evidence store as a system-map, with their responsibilities and connections. Keep individual tool calls, waits, and shutdown ordering for a Sequence diagram, and one record with its fields for a State Shape block. The block references a canvas sidecar managed through typed canvas tools.",
  authoring: {
    "whenToUse": "Use Canvas for a system map, a flow, a hierarchy, a state machine, or a data model of two or more related records. Use Sequence for individual calls and waits, and State Shape for one record.",
    "example": "Map the external client, shared docs service, and project corpora, labeling the read and write connections.",
    "docsPath": "10-system-design/40-block-vocabulary/50-flow-and-diagrams/50-canvas"
}
};
