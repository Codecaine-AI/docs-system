"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { removeFileEntry } from "../../file-tree/entry-reducers";

export const removeEntry = defineComponentAction({
  action: "file-explorer.removeEntry",
  blockType: "file-explorer",
  description: "Remove the entry with the given path from the file explorer.",
  params: Type.Object({
    path: Type.String({ minLength: 1, description: "Exact path of the entry to remove." }),
  }),
  apply(block, params) {
    return removeFileEntry(block, params, "File-explorer");
  },
});
