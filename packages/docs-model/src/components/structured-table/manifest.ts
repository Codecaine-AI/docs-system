"use client";

import type { ComponentManifest } from "../types";
import { TABLE_RULE } from "../../block-choice";

export const manifest: ComponentManifest = {
  name: "structured-table",
  ownedTypes: ["structured-table"],
  description: "Structured table: a columns × rows grid.",
  authoring: {
    "whenToUse": `${TABLE_RULE} A table ranks last among the typed blocks: use File Tree for files, Process Outline for steps, and State Shape for the fields of one record.`,
    "example": "Compare supported clients by installation path and connection method.",
    "docsPath": "10-system-design/40-block-vocabulary/10-text/60-structured-table"
}
};
