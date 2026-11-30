"use client";

import { CANVAS_AGENT_PATCH_OPERATIONS } from "@codecaine-ai/canvas/agent-schema";

import { liftDiagramOperations } from "../../shared/lift-diagram-operations";
import type { ComponentAction } from "../../types";

export function liftCanvasOperations(): readonly ComponentAction[] {
  return liftDiagramOperations("canvas", CANVAS_AGENT_PATCH_OPERATIONS);
}
