import type { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import {
  acceptDisabledReason,
  AliasChip,
  InlineComposer,
  InlineThreadBar,
  ProposalActionBar,
  rejectDisabledReason,
  type DocEditRequest,
} from "@codecaine-ai/docs-viewer/lab";
import { flatView, type DocNode } from "../../../../../../../docs-viewer/src/effect-ui/view";
import { DocBlockRenderer, type DocBlockRendererHost } from "../../../../../../../docs-viewer/src/render/DocBlockRenderer";
import { docRunDocument, type DocLabSession } from "../../lab/lab-session";
import type { DocLabStagedRegion } from "../../lab/doc-lab-regions";
import type { ProposalRow } from "../../lab/doc-lab-projection";
import type { DocSelection } from "../../types";

/** The page's messages for what the annotate flow asks. */
export type FlowMessages<M> = {
  readonly selectCanvasObject: (selected: { readonly canvasSrc: string; readonly objectId: string }) => M;
  readonly submitComposer: (body: string) => M;
  readonly cancelComposer: M;
  readonly accept: (alias: string, transactionId: string) => M;
  readonly reject: (alias: string, transactionId: string) => M;
  readonly rejectWithFeedback: (alias: string, note: string, transactionId: string) => M;
  readonly reply: (alias: string, body: string) => M;
  readonly rejectStale: (alias: string, proposalId: string) => M;
};

type FlowRenderer = {
  readonly path: string;
  readonly host: DocBlockRendererHost;
};

export type AiDocumentFlowOptions<M> = FlowRenderer & {
  readonly doc: DocDocument;
  readonly regions: ReadonlyArray<DocLabStagedRegion>;
  /** The top-level block the inline composer sits above, or null for the top of the flow. */
  readonly composerTopLevelId: string | null;
  readonly selection: DocSelection | null;
  readonly waiting: ReadonlyMap<string, DocEditRequest[]>;
  readonly session: DocLabSession;
  readonly requestErrors: Readonly<Record<string, string>>;
  readonly on: FlowMessages<M>;
};

/**
 * One top-level run of the document, read-only: a renderer over a document
 * whose root holds exactly that run.
 */
const DocRun = <M>(h: Html.H<M>, key: string, sourceDoc: DocDocument, ids: ReadonlyArray<string>, renderer: FlowRenderer, on: FlowMessages<M>) =>
  ids.length === 0
    ? null
    : DocBlockRenderer(h, {
      key,
      props: {
        document: docRunDocument(sourceDoc, ids),
        projectId: "local",
        documentPath: `docs/${renderer.path}`,
        bundlePath: renderer.path,
        host: renderer.host,
      },
      onEmit: { SelectedCanvasObject: (selected) => on.selectCanvasObject(selected) },
    });

/**
 * The composer as a FLOW INSERTION (prompt-lab style): it sits in the annotate
 * flow directly ABOVE its target group (Cursor Cmd+K style) and pushes the
 * target and everything after it down, never an overlay. The wrapper is the
 * composer's LANE: the text lane's `ch` cap, at the body font-size.
 */
const InlineComposerSlot = <M>(h: Html.H<M>, on: FlowMessages<M>) =>
  h.div
    .key("inline-composer")
    .attr("data-docs-inline-composer-anchor", "")
    .class("my-3 w-full max-w-[var(--style-content-width,var(--ds-layout-lane-text))] text-[length:var(--style-font-size,var(--ds-font-size-reading))]")
    .children(
      InlineComposer(h, {
        props: { documentTarget: false },
        onEmit: {
          RequestedSubmit: ({ body }) => on.submitComposer(body),
          RequestedCancel: () => on.cancelComposer,
        },
      }),
    );

/** A waiting request's amber thread bar, with the latest agent question. */
const ThreadBar = <M>(h: Html.H<M>, request: DocEditRequest, on: FlowMessages<M>) => {
  const latestAgent = [...request.thread].reverse().find((message) => message.author === "agent");
  return h.div.class("mb-2").children(
    InlineThreadBar(h, {
      key: request.alias,
      props: { alias: request.alias, message: latestAgent?.body ?? request.body },
      onEmit: { RequestedReply: ({ body }) => on.reply(request.alias, body) },
    }),
  );
};

const DEL_STYLE = { color: "var(--docs-annotation-del)", background: "var(--docs-annotation-del-bg)", borderColor: "var(--docs-annotation-del)" };
const ADD_STYLE = { color: "var(--docs-annotation-add)", background: "var(--docs-annotation-add-bg)", borderColor: "var(--docs-annotation-add)" };

/** A staged proposal's inline review: its action bar, its error, and the before and after runs. */
const StagedRegion = <M>(h: Html.H<M>, region: DocLabStagedRegion, options: AiDocumentFlowOptions<M>) => {
  const { proposal } = region;
  const { session, on } = options;
  const error = options.requestErrors[proposal.alias];
  return h.section.key(region.key).attr("data-docs-staged-region", proposal.alias).class("my-3 space-y-2").children(
    ProposalActionBar(h, {
      key: region.key,
      props: {
        alias: proposal.alias,
        summary: proposal.summary,
        acceptDisabledReason: acceptDisabledReason(session.staged, proposal.alias, proposal.transactionId),
        rejectDisabledReason: rejectDisabledReason(session.staged, proposal.alias, proposal.transactionId),
        withFeedback: true,
      },
      onEmit: {
        RequestedAccept: () => on.accept(proposal.alias, proposal.transactionId),
        RequestedReject: () => on.reject(proposal.alias, proposal.transactionId),
        RequestedRejectWithFeedback: ({ note }) => on.rejectWithFeedback(proposal.alias, note, proposal.transactionId),
      },
    }),
    error ? h.p.attr("data-docs-staged-error", proposal.alias).class("text-ui-xs text-destructive").children(error) : null,
    h.div.attr("data-docs-staged-before", proposal.alias).class("rounded border-l-2 px-3 py-1").style(DEL_STYLE).children(
      DocRun(h, `${region.key}:before`, options.doc, region.beforeIds, options, on),
    ),
    h.div.attr("data-docs-staged-after", proposal.alias).class("rounded border-l-2 px-3 py-1").style(ADD_STYLE).children(
      DocRun(h, `${region.key}:after`, region.afterDoc, region.afterIds, options, on),
    ),
  );
};

/** Stale proposals: conflict rows with a Reject, instead of inline regions. */
export const StaleProposals = <M>(h: Html.H<M>, stale: ReadonlyArray<ProposalRow>, requests: ReadonlyArray<DocEditRequest>, on: FlowMessages<M>) =>
  stale.length === 0
    ? null
    : h.div.key("stale-proposals").attr("data-docs-stale-proposals", "").class("mb-3 space-y-1 rounded border p-2").children(
      stale.map((proposal) => {
        const alias = proposal.alias ??
          requests.find((request) => request.annotationId === proposal.annotationId)?.alias ??
          proposal.id.slice(0, 8);
        return h.div.key(proposal.id).attr("data-docs-stale-proposal", alias).class("flex items-center gap-2 text-ui-xs").children(
          AliasChip(h, { alias }),
          h.span.class("min-w-0 flex-1 truncate").children(proposal.summary),
          h.span.class("rounded border px-1 py-0.5 text-micro").style(DEL_STYLE).children("stale"),
          h.button
            .attrs({ type: "button", "aria-label": `Reject ${alias}` })
            .class("rounded border px-2 py-0.5")
            .on("click", on.rejectStale(alias, proposal.id))
            .children("Reject"),
        );
      }),
    );

/**
 * The annotate flow: the document's top-level blocks in order, as read-only
 * runs, with the staged review regions in place of the blocks they change,
 * the waiting threads above their groups, and the inline composer above the
 * pinned target's group.
 */
export const AiDocumentFlow = <M>(h: Html.H<M>, options: AiDocumentFlowOptions<M>): Array<DocNode<M>> => {
  const { doc, regions, composerTopLevelId, selection, waiting, on } = options;
  const rootIds = doc.blocks[doc.root]?.children ?? [];
  const regionsAt = new Map<number, DocLabStagedRegion[]>();
  for (const region of regions) {
    const rows = regionsAt.get(region.startIndex) ?? [];
    rows.push(region);
    regionsAt.set(region.startIndex, rows);
  }
  // A target that doesn't resolve to a root child (doc-level, or a stale id) puts the composer at the top of the flow.
  const composerAnchorId = composerTopLevelId && rootIds.includes(composerTopLevelId) ? composerTopLevelId : null;
  let composerPending = selection !== null;
  const nodes: Array<DocNode<M>> = [];
  const threadsFor = (id: string) => (waiting.get(id) ?? []).map((request) => ThreadBar(h, request, on).key(`thread:${request.alias}`));
  if (composerPending && !composerAnchorId) {
    nodes.push(InlineComposerSlot(h, on));
    composerPending = false;
  }
  let cursor = 0;
  while (cursor < rootIds.length) {
    const starting = regionsAt.get(cursor) ?? [];
    const consuming = starting.filter((region) => region.endIndex >= cursor);
    const insertions = starting.filter((region) => region.endIndex < cursor);
    for (const region of insertions) nodes.push(StagedRegion(h, region, options));
    if (consuming.length > 0) {
      let end = Math.max(...consuming.map((region) => region.endIndex));
      const overlapping = [...consuming];
      // A region that starts within this run may extend it. Visit every start before advancing past the covered blocks.
      for (let index = cursor + 1; index <= end; index += 1) {
        for (const region of regionsAt.get(index) ?? []) {
          overlapping.push(region);
          end = Math.max(end, region.endIndex);
        }
      }
      const targetIds = rootIds.slice(cursor, end + 1);
      for (const id of targetIds) nodes.push(...threadsFor(id));
      if (composerPending && composerAnchorId && targetIds.includes(composerAnchorId)) {
        nodes.push(InlineComposerSlot(h, on));
        composerPending = false;
      }
      for (const region of overlapping) nodes.push(StagedRegion(h, region, options));
      cursor = end + 1;
      continue;
    }

    const id = rootIds[cursor]!;
    nodes.push(...threadsFor(id));
    if (composerPending && id === composerAnchorId) {
      nodes.push(InlineComposerSlot(h, on));
      composerPending = false;
    }
    let runEnd = cursor + 1;
    while (
      runEnd < rootIds.length &&
      !regionsAt.has(runEnd) &&
      !waiting.has(rootIds[runEnd]!) &&
      // Break the run just before the composer's anchor, so the composer lands directly ABOVE its target block.
      !(composerPending && rootIds[runEnd] === composerAnchorId)
    ) {
      runEnd += 1;
    }
    const run = rootIds.slice(cursor, runEnd);
    nodes.push(DocRun(h, `untouched:${run.join(":")}`, doc, run, options, on));
    cursor = runEnd;
  }
  for (const region of regionsAt.get(rootIds.length) ?? []) nodes.push(StagedRegion(h, region, options));
  return flatView(nodes);
};
