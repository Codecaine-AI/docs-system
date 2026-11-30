"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { DOCS_COLOR_LIST, DOCS_COLORS } from "../../shared/colors";
import { updateFileEntry } from "../../file-tree/entry-reducers";

export const updateEntry = defineComponentAction({
  action: "file-explorer.updateEntry",
  blockType: "file-explorer",
  description: "Patch an entry's note/change/from/color, or rename it via newPath (in place).",
  params: Type.Object({
    path: Type.String({ minLength: 1, description: "Exact path of the entry to patch." }),
    note: Type.Optional(
      Type.Union([Type.String(), Type.Null()], { description: "New note: one fact about the file's role, in about 10 words. Pass null to clear." }),
    ),
    change: Type.Optional(
      Type.Union(
        [
          Type.Literal("added"),
          Type.Literal("removed"),
          Type.Literal("modified"),
          Type.Literal("renamed"),
          Type.Null(),
        ],
        { description: "New change marker; pass null to clear." },
      ),
    ),
    from: Type.Optional(
      Type.Union([Type.String(), Type.Null()], {
        description: "Previous path (for renamed); pass null to clear.",
      }),
    ),
    color: Type.Optional(
      Type.Union([...DOCS_COLORS.map((name) => Type.Literal(name)), Type.Null()], {
        description: `New group color (${DOCS_COLOR_LIST}); pass null to clear.`,
      }),
    ),
    newPath: Type.Optional(
      Type.String({ description: "Rename the entry to this path (kept in place)." }),
    ),
  }),
  apply(block, params) {
    return updateFileEntry(block, params, "File-explorer");
  },
});
