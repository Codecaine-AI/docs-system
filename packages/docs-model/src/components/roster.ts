"use client";

import { canvasComponent } from "./canvas";
import { codeComponent } from "./code";
import { fileTreeComponent } from "./file-tree";
import { interactionSurfaceComponent } from "./interaction-surface";
import { richTextComponent } from "./rich-text";
import { sequenceComponent } from "./sequence";
import { stateShapeComponent } from "./state-shape";
import { structuredTableComponent } from "./structured-table";
import { processOutlineComponent } from "./process-outline";
import { stackComponent } from "./stack";
import { callStackComponent } from "./call-stack";
import { componentTreeComponent } from "./component-tree";
import { pseudocodeComponent } from "./pseudocode";
import { fileExplorerComponent } from "./file-explorer";
import type { ComponentBundle } from "./types";

export const ALL_COMPONENTS: readonly ComponentBundle[] = [
  richTextComponent,
  codeComponent,
  fileTreeComponent,
  structuredTableComponent,
  interactionSurfaceComponent,
  stateShapeComponent,
  canvasComponent,
  sequenceComponent,
  processOutlineComponent,
  stackComponent,
  callStackComponent,
  componentTreeComponent,
  pseudocodeComponent,
  fileExplorerComponent,
];
