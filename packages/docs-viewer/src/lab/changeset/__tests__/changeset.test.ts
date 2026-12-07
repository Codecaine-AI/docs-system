import { describe, expect, it } from "bun:test";
import { checkPlaceIds } from "@codecaine-ai/design-system/place";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { mountComponent } from "../../../effect-ui/testing/mount";
import { one } from "../../__tests__/events";
import { ChangeSetCard, type ChangeSetCardProps } from "../ChangeSetCard";
import {
	acceptDisabledReason,
	changesetDocRows,
	changesetEntryChip,
	changesetProgressLabel,
	changesetTreeOpRows,
	rejectDisabledReason,
	undoAvailable,
	type DocChangeSetView,
} from "../changeset-model";

// A host for the view function: the card's action messages come back as the host's events.
const HostMessage = UiSchema.TaggedEnum({
	ClickedAccept: {},
	ClickedReject: {},
	ClickedUndo: {},
	ClickedDoc: { docPath: Schema.String },
});
type HostMessage = typeof HostMessage.Type;
type CardProps = Omit<ChangeSetCardProps<HostMessage>, "onAccept" | "onReject" | "onUndo" | "onOpenDoc">;
const HostProps = Schema.Struct({ card: Schema.declare((value: unknown): value is CardProps => typeof value === "object" && value !== null) });
const Host = Html.component({ name: "Host", props: HostProps, model: Schema.Null, message: HostMessage, events: HostMessage }).make({
	init: () => null,
	update: ($, message) => $.emit(message),
	view: (h) =>
		h.div.children(
			ChangeSetCard(h, {
				...h.props.card,
				onAccept: HostMessage.ClickedAccept(),
				onReject: HostMessage.ClickedReject(),
				onUndo: HostMessage.ClickedUndo(),
				onOpenDoc: (docPath) => HostMessage.ClickedDoc({ docPath }),
			}),
		),
});

const mountCard = (card: CardProps) => mountComponent(Host, { card });
const button = (root: ParentNode, label: string) => one<HTMLButtonElement>(root, `button[aria-label="${label}"]`);

function fixture(overrides: Partial<DocChangeSetView> = {}): DocChangeSetView {
	return {
		id: "changeset-1",
		summary: "Move architecture notes",
		status: "open",
		entries: [
			{
				docPath: "docs/10-architecture/20-north-star",
				proposalId: "proposal-north-star",
				status: "staged",
				stale: false,
				summary: "Add the north star",
				addCount: 4,
				delCount: 1,
			},
			{
				docPath: "docs/30-guides/10-quick-start",
				proposalId: "proposal-quick-start",
				status: "accepted",
				stale: false,
				summary: "Remove duplicate setup",
				addCount: 0,
				delCount: 2,
			},
		],
		treeOps: [
			{ kind: "create-doc", docPath: "docs/40-reference/10-api-guide", title: "API guide", position: 0 },
			{ kind: "move-doc", from: "docs/50-old/10-legacy", to: "docs/50-old/20-archive", position: 1 },
		],
		createdAt: "2026-08-16T12:00:00.000Z",
		progress: { accepted: 1, total: 2 },
		...overrides,
	};
}

describe("change-set model", () => {
	it("derives ordered document and tree-operation rows with readable labels", () => {
		const changeset = fixture();

		expect(changesetDocRows(changeset)).toEqual([
			{
				docPath: "docs/10-architecture/20-north-star",
				displayName: "north star",
				addCount: 4,
				delCount: 1,
				stale: false,
				status: "staged",
				proposalId: "proposal-north-star",
			},
			{
				docPath: "docs/30-guides/10-quick-start",
				displayName: "quick start",
				addCount: 0,
				delCount: 2,
				stale: false,
				status: "accepted",
				proposalId: "proposal-quick-start",
			},
		]);
		expect(changesetTreeOpRows(changeset).map((row) => row.label)).toEqual([
			"create api guide",
			"move legacy → archive",
		]);
	});

	it("shows partial application progress only while open", () => {
		expect(changesetProgressLabel(fixture())).toBe("1 of 2 applied");
		expect(changesetProgressLabel(fixture({ progress: { accepted: 0, total: 2 } }))).toBeNull();
		expect(changesetProgressLabel(fixture({ status: "applied" }))).toBeNull();
	});

	it("gates accept for stale or fully resolved entries and reject when nothing remains staged", () => {
		const stale = fixture({
			entries: [{ ...fixture().entries[0]!, stale: true }],
			progress: { accepted: 0, total: 1 },
		});
		const resolved = fixture({
			entries: [{ ...fixture().entries[1]!, status: "accepted" }],
			progress: { accepted: 1, total: 1 },
		});

		expect(acceptDisabledReason(fixture())).toBeNull();
		expect(rejectDisabledReason(fixture())).toBeNull();
		expect(acceptDisabledReason(stale)).toBe("One document changed since staging — refresh to restage.");
		expect(rejectDisabledReason(stale)).toBeNull();
		expect(acceptDisabledReason(resolved)).toBe("There are no staged documents to accept.");
		expect(rejectDisabledReason(resolved)).toBe("There are no staged documents to reject.");
		expect(acceptDisabledReason(fixture({ status: "declined" }))).toBe("This change-set has already been resolved.");
		expect(rejectDisabledReason(fixture({ status: "applied" }))).toBe("This change-set has already been resolved.");
	});

	it("defines the label and plain-language title for every entry chip", () => {
		expect(changesetEntryChip({ stale: true, status: "staged" })).toEqual({ state: "stale", label: "stale", title: "This document changed since staging and needs to be refreshed." });
		expect(changesetEntryChip({ stale: false, status: "missing" })).toEqual({ state: "missing", label: "missing", title: "This staged document is no longer available." });
		expect(changesetEntryChip({ stale: false, status: "rejected" })).toEqual({ state: "rejected", label: "rejected", title: "This document change was rejected." });
		expect(changesetEntryChip({ stale: false, status: "accepted" })).toEqual({ state: "accepted", label: "done", title: "This document change was applied." });
		expect(changesetEntryChip({ stale: false, status: "staged" })).toBeNull();
	});

	it("offers undo only for an applied change-set with a compound patch", () => {
		expect(undoAvailable(fixture({ status: "applied", compoundPatchId: "compound-1" }))).toBe(true);
		expect(undoAvailable(fixture({ status: "applied" }))).toBe(false);
		expect(undoAvailable(fixture({ compoundPatchId: "compound-1" }))).toBe(false);
	});
});

describe("ChangeSetCard", () => {
	it("names its change-set as the place a pointer on a document row climbs to", async () => {
		const mounted = await mountCard({ changeset: fixture({ id: "chs_0042" }) });
		const root = mounted.container;
		const row = root.querySelector('[data-docs-lab-changeset-row="docs/10-architecture/20-north-star"]');
		expect(row?.closest("[id]")?.id).toBe("changeset:chs_0042");
		expect(checkPlaceIds(root)).toEqual([]);
		await mounted.unmount();
	});

	it("renders document counts, stale state, and the current document row", async () => {
		const changeset = fixture({
			entries: [
				{ ...fixture().entries[0]!, stale: true },
				fixture().entries[1]!,
			],
		});
		const mounted = await mountCard({ changeset, openDocPath: "docs/10-architecture/20-north-star" });
		const root = mounted.container;

		const openRow = root.querySelector<HTMLButtonElement>('[data-docs-lab-changeset-row="docs/10-architecture/20-north-star"]');
		expect(openRow).toBeTruthy();
		expect(openRow?.getAttribute("aria-current")).toBe("true");
		expect(openRow?.textContent).toContain("north star");
		expect(openRow?.textContent).toContain("+4");
		expect(openRow?.textContent).toContain("−1");
		expect(root.querySelector("[data-docs-lab-changeset-stale]")).toBeTruthy();
		expect(root.querySelector('[data-docs-lab-changeset-entry-state="stale"]')?.className).toContain("--annotation-thread-accent");
		expect(root.querySelector('[data-docs-lab-changeset-entry-state="accepted"]')?.className).toContain("--annotation-accept");
		expect(root.querySelectorAll("[data-docs-lab-changeset-treeop]")).toHaveLength(2);

		openRow?.click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([HostMessage.ClickedDoc({ docPath: "docs/10-architecture/20-north-star" })]);
		await mounted.unmount();
	});

	// regression: ff15f68
	it("renders missing and rejected entry states with muted chips", async () => {
		const mounted = await mountCard({ changeset: fixture({ entries: [
			{ ...fixture().entries[0]!, status: "missing" },
			{ ...fixture().entries[1]!, status: "rejected" },
		] }) });

		const chips = Array.from(mounted.container.querySelectorAll("[data-docs-lab-changeset-entry-state]"));
		expect(chips.map((chip) => chip.getAttribute("data-docs-lab-changeset-entry-state"))).toEqual(["missing", "rejected"]);
		for (const chip of chips) {
			expect(chip.className).toContain("--docs-muted-foreground");
			expect(chip.getAttribute("title")?.endsWith(".")).toBe(true);
		}
		await mounted.unmount();
	});

	it("wires enabled accept and reject actions", async () => {
		const mounted = await mountCard({ changeset: fixture() });

		button(mounted.container, "Accept change-set").click();
		button(mounted.container, "Reject change-set").click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([HostMessage.ClickedAccept(), HostMessage.ClickedReject()]);
		await mounted.unmount();
	});

	it("exposes model disabled reasons and disables every action while busy", async () => {
		const stale = fixture({
			entries: [{ ...fixture().entries[0]!, stale: true }],
			progress: { accepted: 0, total: 1 },
		});
		const mounted = await mountCard({ changeset: stale });

		const accept = button(mounted.container, "Accept change-set");
		expect(accept.disabled).toBe(true);
		expect(accept.getAttribute("title")).toBe(acceptDisabledReason(stale));

		await mounted.setProps({ card: { changeset: fixture(), busy: "accepting" } });
		const busyAccept = button(mounted.container, "Accept change-set");
		expect(busyAccept.textContent).toBe("Accepting…");
		expect(busyAccept.disabled).toBe(true);
		expect(busyAccept.title).toBe("Change-set action in progress");
		expect(button(mounted.container, "Reject change-set").disabled).toBe(true);
		await mounted.unmount();
	});

	it("shows an applied undo action and renders host errors", async () => {
		const mounted = await mountCard({
			changeset: fixture({ status: "applied", compoundPatchId: "compound-1" }),
			error: "The change-set could not be applied",
		});

		expect(mounted.container.querySelector("footer button[aria-label='Accept change-set']")).toBeNull();
		button(mounted.container, "Undo change-set").click();
		await mounted.settle();
		expect(mounted.emitted).toEqual([HostMessage.ClickedUndo()]);
		expect(mounted.container.querySelector("[data-docs-lab-changeset-error]")?.textContent).toBe("The change-set could not be applied");
		await mounted.unmount();
	});
});
