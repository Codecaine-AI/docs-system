import { expect, test } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocEditProposal } from "@codecaine-ai/docs-viewer/lab";
import { buildDocLabStagedRegions } from "./doc-lab-regions";

const doc: DocDocument = {
	schemaVersion: 1, id: "page", root: "root",
	blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
};

function preview(blockType: "html" | "video", props: Record<string, unknown>) {
	const proposal: DocEditProposal = {
		transactionId: "saved", alias: "change", summary: "Move the visual", baseHash: "base",
		changedBlockIds: ["visual"],
		ops: [{ type: "insertBlock", parentId: "root", index: 0, blockId: "visual", blockType, props }],
	};
	return buildDocLabStagedRegions(doc, [proposal]);
}

test("saved proposals with older visual fields still have a review region", () => {
	for (const [type, props] of [
		["html", { html: "<p>Map</p>", title: "Route", caption: "Saved note" }],
		["video", { src: "./assets/videos/demo.mp4", title: "Demo" }],
	] as const) {
		const regions = preview(type, props);
		expect(regions).toHaveLength(1);
		expect(regions[0]?.afterIds).toEqual(["visual"]);
		expect(regions[0]?.afterDoc.blocks.visual?.props).toEqual(props);
		expect(preview(type, { ...props, unknown: "invalid" })).toEqual([]);
	}
});
