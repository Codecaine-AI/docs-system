import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ALL_BLOCK_CHOICE_ENTRIES,
  ALL_BLOCK_CHOICE_TYPES,
  BLOCK_CHOICE_GROUPS,
  type BlockChoiceGroup,
  renderBlockChoiceBullets,
  renderBlockChoiceTable,
  renderBlockSelectionXml,
} from "../block-choice";
import { ALL_COMPONENTS } from "../components";
import { renderComponentCatalog } from "../authoring-guidance";
import type { DocDocument } from "../doc-schema";

describe("cp17 block-choice catalog", () => {
  it("covers every registered block type in ALL_COMPONENTS with zero duplicates or gaps", () => {
    const registeredTypes = ALL_COMPONENTS.flatMap((c) => c.manifest.ownedTypes).sort();
    const uniqueChoiceTypes = [...new Set(ALL_BLOCK_CHOICE_TYPES)].sort();
    expect(uniqueChoiceTypes.length).toBe(ALL_BLOCK_CHOICE_TYPES.length);
    expect(uniqueChoiceTypes).toEqual(registeredTypes);
  });

  it("renders concise bullet/sub-bullet map, lookup table, XML block_selection, and components catalog with zero semicolons or em dashes", () => {
    const bullets = renderBlockChoiceBullets();
    const table = renderBlockChoiceTable();
    const xml = renderBlockSelectionXml();
    const catalog = renderComponentCatalog();

    for (const rendered of [bullets, table, xml]) {
      expect(rendered).not.toContain(";");
      expect(rendered).not.toContain("—");
    }
    for (const blockType of ALL_BLOCK_CHOICE_TYPES) {
      expect(bullets).toContain(`\`${blockType}\``);
      expect(xml).toContain(blockType);
      expect(catalog).toContain(`\`${blockType}\``);
    }
    expect(catalog).toContain("## Block Choice Map");
    expect(catalog).toContain("### Shape-to-Block Lookup Table");
  });

  it("keeps canvas as one entry whose five families are subtypes chosen by the family field", () => {
    const canvasEntries = ALL_BLOCK_CHOICE_ENTRIES.filter((entry) => entry.block === "canvas");
    expect(canvasEntries).toHaveLength(1);
    expect(canvasEntries[0]!.subtypeField).toBe("family");
    expect(canvasEntries[0]!.subtypes?.map((subtype) => [subtype.id, subtype.guideTopic])).toEqual([
      ["system-map", "system-map"],
      ["flow", "flow"],
      ["hierarchy", "hierarchy"],
      ["state-machine", "state-machine"],
      ["data-model", "data-model"],
    ]);
    // No family becomes a block of its own, so the block list stays 1:1 with the registered types.
    for (const subtype of canvasEntries[0]!.subtypes ?? []) expect(ALL_BLOCK_CHOICE_TYPES).not.toContain(subtype.id);
  });

  it("sends one record to state-shape and two or more related records to a data-model canvas, on every surface", () => {
    const xml = renderBlockSelectionXml();
    expect(xml).toContain(
      `<subtype id="data-model" shape="Two or more related records with fields and cardinality" guide="data-model">Two or more records link to each other. Draw each record as an entity card and put a cardinality on each wire end. Avoid for one record with its fields and an example (use state-shape).</subtype>`,
    );
    expect(xml).toContain(
      "- Use state-shape for persisted or in-memory data schema and example. Document one record: its named typed fields, optionality, nesting, and one real JSON example. Avoid for two or more related records with cardinality (use canvas with family data-model)",
    );
    expect(renderBlockChoiceBullets()).toContain(
      '    - `family: "data-model"` for two or more related records with fields and cardinality. Two or more records link to each other.',
    );
    expect(renderBlockChoiceTable()).toContain(
      '| Two or more related records with fields and cardinality | `canvas` with `family: "data-model"` | One record with its fields and an example (use state-shape). |',
    );
  });

  it("renders any block's subtypes from its entry alone, as a chart block with a chartType field would need", () => {
    const charts: BlockChoiceGroup = {
      id: "charts",
      title: "Charts",
      summary: "Plot numbers.",
      entries: [
        {
          block: "chart",
          shape: "Numbers plotted on axes",
          useWhen: "Show how a measure changes or compares.",
          notFor: "Exact values a reader looks up (use structured-table).",
          subtypeField: "chartType",
          subtypes: [
            { id: "bar", shape: "Amounts by category", useWhen: "Compare a measure across a few named groups." },
            { id: "line", shape: "A measure over time", useWhen: "Show a trend across ordered points.", notFor: "Unordered categories (use chartType bar).", guideTopic: "chart-line" },
          ],
        },
        { block: "sparkline", shape: "One small trend", useWhen: "Show one trend inline." },
      ],
    };

    expect(renderBlockSelectionXml([charts]).split("\n").slice(1, 12)).toEqual([
      `    <charts title="Charts">`,
      `      <block type="chart" shape="Numbers plotted on axes">`,
      `        <use_when>Show how a measure changes or compares.</use_when>`,
      `        <not_for>Exact values a reader looks up (use structured-table).</not_for>`,
      `        <subtypes field="chartType">`,
      `          <subtype id="bar" shape="Amounts by category">Compare a measure across a few named groups.</subtype>`,
      `          <subtype id="line" shape="A measure over time" guide="chart-line">Show a trend across ordered points. Avoid for unordered categories (use chartType bar).</subtype>`,
      `        </subtypes>`,
      `      </block>`,
      `      - Use sparkline for one small trend. Show one trend inline.`,
      `    </charts>`,
    ]);
    expect(renderBlockChoiceBullets("", [charts]).split("\n")).toEqual([
      "- **Charts** (Plot numbers.)",
      "  - `chart` for numbers plotted on axes. Show how a measure changes or compares. Not for exact values a reader looks up (use structured-table).",
      '    - `chartType: "bar"` for amounts by category. Compare a measure across a few named groups.',
      '    - `chartType: "line"` for a measure over time. Show a trend across ordered points. Not for unordered categories (use chartType bar).',
      "  - `sparkline` for one small trend. Show one trend inline.",
    ]);
    expect(renderBlockChoiceTable([charts]).split("\n").slice(2)).toEqual([
      "| Numbers plotted on axes | `chart` | Exact values a reader looks up (use structured-table). |",
      '| Amounts by category | `chart` with `chartType: "bar"` | Exact values a reader looks up (use structured-table). |',
      '| A measure over time | `chart` with `chartType: "line"` | Unordered categories (use chartType bar). |',
      "| One small trend | `sparkline` | Plain prose or short fact lists |",
    ]);
  });

  it("stays in sync with the shape table on docs/99-appendix/10-style-guide/20-structure", () => {
    const structurePath = resolve(import.meta.dir, "../../../../docs/99-appendix/10-style-guide/20-structure/doc.json");
    const doc = JSON.parse(readFileSync(structurePath, "utf8")) as DocDocument;
    const table = doc.blocks["85998fe4-8918-4545-8d1b-db40087ffab5"];
    expect(table?.type).toBe("structured-table");
    const rows = (table?.props.rows ?? []) as Array<[string, Array<{ insert: string }>]>;
    const tableBlocks = rows.map((r) => r[1]?.[0]?.insert).sort();
    const expectedNonNarrative = BLOCK_CHOICE_GROUPS.filter((g) => g.id !== "text_and_narrative")
      .flatMap((g) => g.entries.map((e) => e.block))
      .sort();
    expect(tableBlocks).toEqual(expectedNonNarrative);
  });
});
