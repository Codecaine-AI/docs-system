"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { DOCS_COLOR_LIST, docsColorSchema } from "../../shared/colors";
import { addFileEntry } from "../../file-tree/entry-reducers";

export const addEntry = defineComponentAction({
  action: "file-explorer.addEntry",
  blockType: "file-explorer",
  description: "Append a path entry (optional note, change marker and color) to the file explorer.",
  params: Type.Object({
    path: Type.String({
      minLength: 1,
      description: '/-separated path, no leading "./"; a trailing "/" marks an explicit directory.',
    }),
    note: Type.Optional(Type.String({ description: "One fact about what the file does, in about 10 words. Put identifiers in backticks. Never point to another row. Never restate the name, path or change, and never open with +." })),
    change: Type.Optional(
      Type.Union(
        [
          Type.Literal("added"),
          Type.Literal("removed"),
          Type.Literal("modified"),
          Type.Literal("renamed"),
        ],
        { description: 'A real change in the change the page shows: "added" | "removed" | "modified" | "renamed". Never a stage, an owner or a key file.' },
      ),
    ),
    color: Type.Optional(
      docsColorSchema({
        description: `Group color: ${DOCS_COLOR_LIST}. A directory's color carries to its whole subtree; a file's colors just its row.`,
      }),
    ),
  }),
  apply(block, params) {
    return addFileEntry(block, params, "File-explorer");
  },
});
