import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";
import { readTableColumns, readTableRows, tableCellToPlainText } from "./lib";

/** Calibrated from 129 real corpus tables: p50=3, p90=5, max=6 (0 tables > 6). */
export const MAX_TABLE_COLUMNS = 6;
/** Calibrated from 129 real corpus tables: p50=11, p90=18, p95=21 words. */
export const MAX_TABLE_CELL_WORDS = 40;

function extractColumns(block: DocBlock): string[] {
  return readTableColumns(block).map(tableCellToPlainText);
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function tableBlocks(blocks: readonly DocBlock[]): DocBlock[] {
  return blocks.filter((b) => b.type === "structured-table");
}

export const structuredTableEmptyRowsRule: LintRule = {
  id: "structured-table.empty-rows",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/30-structured-table",
  severity: "warning",
  enforcement: [],
  applicability: "Structured Table blocks with zero data rows.",
  exclusions: [],
  suggestion: "Add at least one data row or remove the empty table.",
  check: ({ blocks }) => {
    const matches: RuleMatch[] = [];
    for (const block of tableBlocks(blocks)) {
      const rows = readTableRows(block);
      if (rows.length === 0) {
        matches.push({
          blockId: block.id,
          field: "props.rows",
          evidence: "empty",
          message: "Structured table has no data rows. Add at least one row or remove the table.",
        });
      }
    }
    return matches;
  },
};

export const structuredTableHeaderNamesRule: LintRule = {
  id: "structured-table.header-names",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/30-structured-table",
  severity: "warning",
  enforcement: [],
  applicability: "Structured Table column headers.",
  exclusions: [],
  suggestion: "Give every column a unique, non-empty header label.",
  check: ({ blocks }) => {
    const matches: RuleMatch[] = [];
    for (const block of tableBlocks(blocks)) {
      const headers = extractColumns(block);
      const seen = new Set<string>();
      for (let i = 0; i < headers.length; i++) {
        const trimmed = headers[i]!.trim();
        if (!trimmed) {
          matches.push({
            blockId: block.id,
            field: `props.columns[${i}]`,
            evidence: "empty header",
            message: `Column ${i + 1} has an empty header. Give every column a short header.`,
          });
          continue;
        }
        const key = trimmed.toLowerCase();
        if (seen.has(key)) {
          matches.push({
            blockId: block.id,
            field: `props.columns[${i}]`,
            evidence: `duplicate header "${key}"`,
            message: `Column header "${trimmed}" repeats an earlier column. Make every column header unique.`,
          });
        }
        seen.add(key);
      }
    }
    return matches;
  },
};

export const structuredTableColumnCapRule: LintRule = {
  id: "structured-table.column-cap",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/30-structured-table",
  severity: "warning",
  enforcement: [],
  applicability: "Structured Table column count.",
  exclusions: [],
  suggestion: `Keep structured tables to at most ${MAX_TABLE_COLUMNS} columns so rows stay scannable.`,
  check: ({ blocks }) => {
    const matches: RuleMatch[] = [];
    for (const block of tableBlocks(blocks)) {
      const headers = extractColumns(block);
      if (headers.length > MAX_TABLE_COLUMNS) {
        matches.push({
          blockId: block.id,
          field: "props.columns",
          evidence: "over cap",
          message: `Structured table has ${headers.length} columns (max ${MAX_TABLE_COLUMNS}). Split or drop secondary columns.`,
        });
      }
    }
    return matches;
  },
};

export const structuredTableCellDensityRule: LintRule = {
  id: "structured-table.cell-density",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/30-structured-table",
  severity: "warning",
  enforcement: [],
  applicability: "Structured Table cell word count.",
  exclusions: [],
  suggestion: `Keep each cell concise (max ${MAX_TABLE_CELL_WORDS} words). Move multi-sentence detail out of the cell.`,
  check: ({ blocks }) => {
    const matches: RuleMatch[] = [];
    for (const block of tableBlocks(blocks)) {
      const rows = readTableRows(block);
      for (let r = 0; r < rows.length; r++) {
        const cells = rows[r]!.map(tableCellToPlainText);
        for (let c = 0; c < cells.length; c++) {
          const words = wordCount(cells[c]!);
          if (words > MAX_TABLE_CELL_WORDS) {
            matches.push({
              blockId: block.id,
              field: `props.rows[${r}][${c}]`,
              evidence: cells[c]!.trim(),
              message: `Table cell at row ${r + 1}, column ${c + 1} has ${words} words (max ${MAX_TABLE_CELL_WORDS}). Shorten the cell.`,
            });
          }
        }
      }
    }
    return matches;
  },
};

export const structuredTableSingleRowRule: LintRule = {
  id: "structured-table.single-row",
  docsPath: "10-system-design/40-block-vocabulary/40-structured-reference/30-structured-table",
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for single-row tables.",
  exclusions: [],
  suggestion: "Use a sentence, callout, or State Shape for one item unless comparing multiple items.",
  check: ({ blocks }) => {
    const matches: RuleMatch[] = [];
    for (const block of tableBlocks(blocks)) {
      const rows = readTableRows(block);
      if (rows.length === 1) {
        matches.push({
          blockId: block.id,
          field: "props.rows",
          evidence: "single row",
          message: "Structured table has only 1 row. Use a sentence, callout, or State Shape for one item unless comparing multiple items.",
        });
      }
    }
    return matches;
  },
};

export const structuredTableLintRules: readonly LintRule[] = [
  structuredTableEmptyRowsRule,
  structuredTableHeaderNamesRule,
  structuredTableColumnCapRule,
  structuredTableCellDensityRule,
  structuredTableSingleRowRule,
];
