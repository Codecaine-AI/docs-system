import type { Html } from "@effect/ui/html";
import type { TableCell } from "@codecaine-ai/docs-model";
import type { DocView } from "../../effect-ui/view";
import { DeltaSpans } from "../../render/delta-spans";
import { liftBacktickCode } from "./cell-code";
import { WHOLE_CHIP_MAX_CHARS } from "./column-layout";

/**
 * Static (read-surface) cell rendering: a plain-string cell renders exactly
 * as it always has (raw text, `whitespace-pre-wrap` shows its newlines); a
 * span cell reuses the rich-text read surface's shared inline renderer, so
 * bold/italic/strike/code-chip/link styling matches prose blocks one-for-one.
 * A string written with backtick code renders its chips (cell-code.ts).
 * A chip of up to WHOLE_CHIP_MAX_CHARS characters stays on one line, so a
 * flag and its value (`--root <path>`) or a short path never splits.
 */
export const TableCellContent = <M>(h: Html.H<M>, cell: TableCell): DocView<M> => {
  const value = liftBacktickCode(cell);
  return typeof value === "string" ? value : DeltaSpans(h, value, { wholeChipMaxChars: WHOLE_CHIP_MAX_CHARS });
};
