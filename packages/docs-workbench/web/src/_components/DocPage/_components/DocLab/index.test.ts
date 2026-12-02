import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/dom";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocChangeSetView, DocEditProposal, DocEditRequest } from "@codecaine-ai/docs-viewer/lab";
import { mountComponent, type Mounted } from "../../../../../../../docs-viewer/src/effect-ui/testing/mount";

import { DocLab, type DocLabOptions } from ".";
import type { DocLabSession } from "../../lab/lab-session";
import { labelForTarget } from "./target-label";
import { consumeAiModeHandoff } from "../../lab/doc-lab-changesets";
import { OpenChangesetDoc } from "../..";

let mounted: Mounted<unknown, unknown> | undefined;
afterEach(async () => {
	await mounted?.unmount();
	mounted = undefined;
});

const DOC: DocDocument = {
	schemaVersion: 1,
	id: "doc-lab",
	title: "Lab",
	root: "root",
	blocks: {
		root: {
			id: "root",
			type: "paragraph",
			props: {},
			children: ["intro", "heading-1", "heading-2"],
		},
		intro: {
			id: "intro",
			type: "paragraph",
			props: {},
			text: [
				{
					insert:
						"1234567890123456789012345678901234567890123",
				},
			],
			children: [],
		},
		"heading-1": {
			id: "heading-1",
			type: "heading",
			props: { level: 1 },
			text: [{ insert: "Overview" }],
			children: ["body-1"],
		},
		"body-1": {
			id: "body-1",
			type: "paragraph",
			props: {},
			text: [{ insert: "Overview body" }],
			children: [],
		},
		"heading-2": {
			id: "heading-2",
			type: "heading",
			props: { level: 2 },
			text: [{ insert: "Details" }],
			children: ["body-2"],
		},
		"body-2": {
			id: "body-2",
			type: "paragraph",
			props: {},
			text: [{ insert: "Detail body" }],
			children: [],
		},
	},
};

function request(
	alias: string,
	status: DocEditRequest["status"] = "open",
): DocEditRequest {
	return {
		id: `request-${alias}`,
		annotationId: `annotation-${alias}`,
		alias,
		target: { kind: "block", blockId: "body-1" },
		body: `Change ${alias}`,
		status,
		disposition: "batch",
		thread: [],
	};
}

type LabFixture = Omit<DocLabOptions<never>, "on" | "session" | "doc"> & {
	readonly requests: DocEditRequest[];
	readonly proposals: DocEditProposal[];
};

// A host for the lab as the page draws it: its messages for the lab's asks.
// A changed doc's row opens that doc with the page's own Command.
const LabHostMessage = UiSchema.TaggedEnum({ ClickedChangesetDoc: { docPath: Schema.String }, Asked: {} });
const LabHostProps = Schema.Struct({ fixture: Schema.declare((value: unknown): value is LabFixture => typeof value === "object") });
const LabHost = Html.component({ name: "LabHost", props: LabHostProps, model: Schema.Null, message: LabHostMessage }).make({
	init: () => null,
	update: {
		ClickedChangesetDoc: ($, { docPath }) => $.run(OpenChangesetDoc.make({ docPath })),
		Asked: ($) => $.model,
	},
	view: (h) => {
		const { requests, proposals, ...fixture } = h.props.fixture;
		const session: DocLabSession = { requests, staged: proposals, stale: [] };
		const asked = () => LabHostMessage.Asked();
		return h.div.class("relative h-[800px]").children(
			DocLab(h, {
				...fixture,
				doc: DOC,
				session,
				on: {
					focusTarget: asked,
					fileGlobal: asked,
					reply: asked,
					dismiss: asked,
					undo: asked,
					panelWidth: asked,
					acceptChangeset: asked,
					rejectChangeset: asked,
					undoChangeset: asked,
					openDoc: (docPath) => LabHostMessage.ClickedChangesetDoc({ docPath }),
				},
			}),
		);
	},
});

const fixture = (overrides: Partial<LabFixture> = {}): LabFixture => ({
	hidden: false,
	requests: [],
	proposals: [],
	changesets: [],
	changesetBusy: {},
	changesetErrors: {},
	requestErrors: {},
	proposalsError: null,
	...overrides,
});

const renderLab = async (overrides: Partial<LabFixture> = {}) => {
	mounted = (await mountComponent(LabHost, { fixture: fixture(overrides) })) as Mounted<unknown, unknown>;
};

describe("labelForTarget", () => {
	it.each([
   ["labels document targets and inherits the closest outline heading", () => {
		expect(labelForTarget(DOC, { kind: "doc" })).toBe("document");
		expect(
			labelForTarget(DOC, { kind: "block", blockId: "body-1" }),
		).toBe("Overview");
		expect(
			labelForTarget(DOC, {
				kind: "text-range",
				blockId: "body-2",
				start: 0,
				end: 6,
				quote: "Detail",
			}),
		).toBe("Details");
	}],
   ["falls back to the block descriptor and a truncated text preview", () => {
		expect(
			labelForTarget(DOC, { kind: "block", blockId: "intro" }),
		).toBe(
			"Paragraph: 123456789012345678901234567890123456789012...",
		);
	}],
   ["prefixes only cross-document targets without changing legacy labels", () => {
		const target = { kind: "block", blockId: "body-1" } as const;
		const legacyLabel = labelForTarget(DOC, target);

		expect(labelForTarget(DOC, target, "docs/10-architecture/10-overview/")).toBe(
			legacyLabel,
		);
		expect(
			labelForTarget(
				DOC,
				{ ...target, docPath: "10-architecture/20-north-star" },
				"docs/10-architecture/10-overview/",
			),
		).toBe("north star → Paragraph: Overview body");
		expect(
			labelForTarget(
				DOC,
				{
					kind: "block",
					blockId: "other-doc-block",
					docPath: "docs/20-guides/30-api-reference/",
				},
				"10-architecture/10-overview",
			),
		).toBe("api reference → block");
	}],
 ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("DocLab", () => {
	it("mounts change-set cards without a threads list and preserves AI mode on row navigation", async () => {
		consumeAiModeHandoff();
		window.location.hash = "#/guide";
		const changeset: DocChangeSetView = {
			id: "cs-1",
			summary: "Move a section",
			status: "open",
			entries: [{
				docPath: "reference/api",
				proposalId: "proposal-cs-1",
				status: "staged",
				stale: false,
				summary: "Add section",
				addCount: 2,
				delCount: 0,
			}],
			treeOps: [],
			createdAt: "2026-01-01T00:00:00.000Z",
			progress: { accepted: 0, total: 1 },
		};
		await renderLab({ openDocPath: "guide", changesets: [changeset] });
		const card = document.querySelector('[data-docs-lab-changeset="cs-1"]');
		expect(card).toBeTruthy();
		expect(document.querySelector('[data-lab-zone="threads"]')).toBeNull();

		fireEvent.click(document.querySelector('[data-docs-lab-changeset-row="reference/api"]')!);
		await waitFor(() => expect(window.location.hash).toBe("#/reference/api"));
		expect(consumeAiModeHandoff()).toBe(true);
		expect(consumeAiModeHandoff()).toBe(false);
	});

	it("surfaces target conflicts and proposal, annotation and request errors", async () => {
		await renderLab({
			requests: [{ ...request("R1"), targetChanged: true }],
			proposalsError: "Could not load proposals",
			requestErrors: { R1: "Request failed" },
			annotationsError: "Could not load annotations",
		});

		expect(document.querySelector('[data-docs-lab-card-conflict="R1"]')).toBeTruthy();
		expect(screen.getByText("Could not load proposals")).toBeTruthy();
		expect(
			document.querySelector("[data-docs-lab-annotations-error]")?.textContent,
		).toBe("Could not load annotations");
		expect(screen.getByText("R1: Request failed")).toBeTruthy();
	});
});
