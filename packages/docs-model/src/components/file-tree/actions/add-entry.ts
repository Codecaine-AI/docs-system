"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { DOCS_COLOR_LIST, docsColorSchema } from "../../shared/colors";
import { addFileEntry } from "../entry-reducers";

export const addEntry = defineComponentAction({
  action: "file-tree.addEntry",
  blockType: "file-tree",
  description: "Append a path entry (optional note, change marker and color) to the file tree.",
  params: Type.Object({
    path: Type.String({
      minLength: 1,
      description: '/-separated path, no leading "./"; a trailing "/" marks an explicit directory.',
    }),
    note: Type.Optional(Type.String({ description: "Short annotation rendered after the path." })),
    change: Type.Optional(
      Type.Union(
        [
          Type.Literal("added"),
          Type.Literal("removed"),
          Type.Literal("modified"),
          Type.Literal("renamed"),
        ],
        { description: 'Change marker: "added" | "removed" | "modified" | "renamed".' },
      ),
    ),
    color: Type.Optional(
      docsColorSchema({
        description: `Group color: ${DOCS_COLOR_LIST}. A directory's color carries to its whole subtree; a file's colors just its row.`,
      }),
    ),
  }),
  apply(block, params) {
    return addFileEntry(block, params, "File-tree");
  },
});
