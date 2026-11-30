"use client";

import { formatStepPath, resolveStepSiblings, type ProcessOutlineStep } from "../lib";

export function stepDestination(
  steps: ProcessOutlineStep[],
  path: readonly number[],
  action: "insert" | "move",
) {
  const target = resolveStepSiblings(steps, path.slice(0, -1));
  const field = action === "insert" ? "path" : "to";
  function invalid(message: string) {
    return { ok: false as const, issues: [{ path: `$.params.${field}`, message }] };
  }
  if (!target) {
    const when = action === "move" ? " after removal" : "";
    return invalid(`Step path ${formatStepPath(path)} does not resolve${when}.`);
  }
  if (target.parent?.kind === "note") {
    return invalid(`Cannot ${action} under a note step — notes are leaves.`);
  }
  const index = path[path.length - 1];
  if (index < 0 || index > target.siblings.length) {
    return invalid(`"${field}" must end with an insert position in [0, ${target.siblings.length}].`);
  }
  return { ok: true as const, siblings: target.siblings, index };
}
