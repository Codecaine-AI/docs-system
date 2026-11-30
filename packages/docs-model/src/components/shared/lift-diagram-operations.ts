"use client";

import { Type, type TObject } from "@sinclair/typebox";
import type { ComponentAction } from "../types";

type DiagramOperation = {
  type: string;
  description: string;
  params: { type: "object"; properties: object };
};

export function liftDiagramOperations(
  authority: "canvas" | "sequence",
  operations: readonly DiagramOperation[],
): readonly ComponentAction[] {
  return operations.map(({ type, description, params }) => ({
    action: `${authority}.${type}`,
    blockType: authority,
    description,
    // External TypeBox copies have distinct type identities. Preserve their
    // schemas and remove only the discriminator supplied by the forwarder.
    params: Type.Omit(params as TObject, ["type"]),
    forward: { authority },
  }));
}
