"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { formatStepPath, resolveStep, stepsPatch } from "../lib";
import { stepDestination } from "./destination";
import { readProcessOutlineStepTree } from "../state";

export const moveStep = defineComponentAction({
  action: "process-outline.moveStep",
  blockType: "process-outline",
  description:
    "Move the step at `from` (with its subtree) to the insert position `to` — `to` is interpreted against the tree AFTER the step is removed.",
  params: Type.Object({
    from: Type.Array(Type.Integer(), {
      minItems: 1,
      description: "Index path of the step to move.",
    }),
    to: Type.Array(Type.Integer(), {
      minItems: 1,
      description:
        "Insertion index path (last element = insert position), resolved after the step is detached.",
    }),
  }),
  apply(block, params) {
    const steps = readProcessOutlineStepTree(block);
    const origin = resolveStep(steps, params.from);
    if (!origin) {
      return {
        ok: false,
        issues: [
          {
            path: "$.params.from",
            message: `Step path ${formatStepPath(params.from)} does not resolve.`,
          },
        ],
      };
    }
    const [moved] = origin.siblings.splice(origin.index, 1);

    const destination = stepDestination(steps, params.to, "move");
    if (!destination.ok) return destination;

    destination.siblings.splice(destination.index, 0, moved);
    return { ok: true, props: stepsPatch(steps) };
  },
});
