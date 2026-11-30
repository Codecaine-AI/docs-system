"use client";

import { Type } from "@sinclair/typebox";

export const columnSelectorFields = {
  column: Type.Optional(
    Type.String({
      description: "Column name — exactly one of column/columnIndex.",
    }),
  ),
  columnIndex: Type.Optional(
    Type.Integer({
      description: "Column position — exactly one of column/columnIndex.",
    }),
  ),
};
