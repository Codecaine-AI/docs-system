"use client";

import { atomBlockNode } from "../../editor/core/node-helpers";

/** In edit mode a chart is a read-only atom: prose edits around it keep its props. */
export const DocChart = atomBlockNode("docChart");
