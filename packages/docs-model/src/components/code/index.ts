"use client";

import type { ComponentBundle } from "../types";
import { codeAgentView } from "./agent-view";
import { removeAnnotation } from "./actions/remove-annotation";
import { setAnnotation } from "./actions/set-annotation";
import { manifest } from "./manifest";
import { codeState } from "./state";

export const codeComponent: ComponentBundle = {
  manifest,
  states: { code: codeState },
  actions: [setAnnotation, removeAnnotation],
  agentView: codeAgentView,
};

;
;
;
;
;
;
