import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ALL_BLOCK_CHOICE_TYPES,
  BLOCK_CHOICE_GROUPS,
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
