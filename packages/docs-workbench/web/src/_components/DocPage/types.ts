import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Schema } from "effect"
export const WorkbenchMode = Schema.Literals(["edit", "annotate"])
export type WorkbenchMode = typeof WorkbenchMode.Type
// Port note (S-STRUCT): BundleState stays a TypeScript type: it uses the imported type DocDocument.
export type BundleState = { doc: DocDocument; hash: string };
