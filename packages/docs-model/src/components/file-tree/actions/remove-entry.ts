"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { removeFileEntry } from "../entry-reducers";

export const removeEntry = defineComponentAction({
  action: "file-tree.removeEntry",
  blockType: "file-tree",
  description: "Remove the entry with the given path from the file tree.",
  params: Type.Object({
    path: Type.String({ minLength: 1, description: "Exact path of the entry to remove." }),
  }),
  apply(block, params) {
    return removeFileEntry(block, params, "File-tree");
  },
});
