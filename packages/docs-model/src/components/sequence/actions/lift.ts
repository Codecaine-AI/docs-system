"use client";

import { SEQUENCE_AGENT_PATCH_OPERATIONS } from "@codecaine-ai/sequence/agent-schema";

import { liftDiagramOperations } from "../../shared/lift-diagram-operations";
import type { ComponentAction } from "../../types";

export function liftSequenceOperations(): readonly ComponentAction[] {
  return liftDiagramOperations("sequence", SEQUENCE_AGENT_PATCH_OPERATIONS);
}
