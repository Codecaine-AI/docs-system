"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { cloneField } from "../../shared/field";
import type { Field } from "../../shared/field";
import { operationsPatch } from "../lib";
import {
  InteractionSurfaceReturnShapeSchema,
  storedInteractionSurfaceOperations,
  type InteractionSurfaceParam,
  type InteractionSurfaceOperation,
} from "../state";
import { ActionOperationParamSchema } from "./add-operation";
import { invariant } from "../../../lib/invariant";

export const updateOperation = defineComponentAction({
  action: "interaction-surface.updateOperation",
  blockType: "interaction-surface",
  description:
    "Patch an operation (rename via patch.name; null clears description/params/returns/returnShape/exampleCall/kind).",
  params: Type.Object(
    {
      name: Type.String({ minLength: 1, description: "Current operation name." }),
      patch: Type.Object(
        {
          name: Type.Optional(Type.String({ minLength: 1 })),
          description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          params: Type.Optional(
            Type.Union([Type.Array(ActionOperationParamSchema), Type.Null()]),
          ),
          returns: Type.Optional(Type.Union([Type.String(), Type.Null()])),
          returnShape: Type.Optional(Type.Union([InteractionSurfaceReturnShapeSchema, Type.Null()])),
          exampleCall: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
          kind: Type.Optional(
            Type.Union([
              Type.Literal("action"),
              Type.Literal("query"),
              Type.Literal("event"),
              Type.Null(),
            ]),
          ),
        },
        {
          description: "Partial operation; patch.name renames, null clears.",
        },
      ),
    },
  ),
  apply(block, params) {
    const { name, patch } = params;
    const newName = patch.name;
    const description = patch.description;
    const operationParams: InteractionSurfaceParam[] | null | undefined =
      patch.params === undefined || patch.params === null
        ? patch.params
        : (patch.params as Field[]).map(cloneField);
    const returns = patch.returns;
    const kind = patch.kind;

    const operations = storedInteractionSurfaceOperations(block);
    const index = operations.findIndex((operation) => operation.name === name);
    if (index === -1) {
      return {
        ok: false,
        issues: [
          {
            path: "$.params.name",
            message: `Operation "${name}" does not exist.`,
          },
        ],
      };
    }
    if (
      newName !== undefined &&
      newName !== name &&
      operations.some((operation, i) => i !== index && operation.name === newName)
    ) {
      return {
        ok: false,
        issues: [
          {
            path: "$.params.patch.name",
            message: `Operation "${newName}" already exists.`,
          },
        ],
      };
    }

    const current = operations[index];
    invariant(current, `Operation index ${index} was checked to be in range.`);
    const updated: InteractionSurfaceOperation = { ...current };
    if (newName !== undefined) updated.name = newName;
    if (description !== undefined) {
      if (description === null) delete updated.description;
      else updated.description = description;
    }
    if (operationParams !== undefined) {
      if (operationParams === null) delete updated.params;
      else updated.params = operationParams;
    }
    if (returns !== undefined) {
      if (returns === null) delete updated.returns;
      else updated.returns = returns;
    }
    if (patch.returnShape !== undefined) {
      if (patch.returnShape === null) delete updated.returnShape;
      else updated.returnShape = patch.returnShape;
    }
    if (patch.exampleCall !== undefined) {
      if (patch.exampleCall === null) delete updated.exampleCall;
      else updated.exampleCall = patch.exampleCall;
    }
    if (kind !== undefined) {
      if (kind === null) delete updated.kind;
      else updated.kind = kind;
    }

    const next = [...operations];
    next[index] = updated;
    return { ok: true, props: operationsPatch(next) };
  },
});
