import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { buildRequestQueue, type DocChangeSetView, type DocEditProposal, type DocEditRequest, type RequestQueueModel } from "@codecaine-ai/docs-viewer/lab";
import { selectChangesetsForDoc } from "./doc-lab-changesets";
import { deriveDocEditRequests, deriveStagedProposals, staleStagedProposals, type ProposalRow } from "./doc-lab-projection";
import { blocksInStagedRegions, buildDocLabStagedRegions, narrowDocToRootChildren, topLevelAncestor, type DocLabStagedRegion } from "./doc-lab-regions";

/**
 * What the lab shows for the open page, derived from the page's annotations,
 * its proposals and its document: the request queue, the staged proposals in
 * staging order, and the stale ones.
 */
export type DocLabSession = {
  readonly requests: DocEditRequest[];
  readonly staged: DocEditProposal[];
  readonly stale: ProposalRow[];
};

type SessionInput = {
  readonly annotations: AnnotationsDocument | null;
  readonly proposals: ReadonlyArray<ProposalRow>;
  readonly doc: DocDocument | null;
};

/** One entry per input: the last result, while its inputs are the same objects. */
const lastOf = <I extends object, O>(same: (a: I, b: I) => boolean, derive: (input: I) => O) => {
  let last: { input: I; output: O } | null = null;
  return (input: I): O => {
    if (last !== null && same(last.input, input)) return last.output;
    const output = derive(input);
    last = { input, output };
    return output;
  };
};

/** The lab session of a page. The page renders on every message, so the result is kept while its inputs stay. */
export const docLabSession = lastOf<SessionInput, DocLabSession>(
  (a, b) => a.annotations === b.annotations && a.proposals === b.proposals && a.doc === b.doc,
  ({ annotations, proposals, doc }) => {
    const requests = deriveDocEditRequests({ annotations, proposals, doc });
    return {
      requests,
      staged: deriveStagedProposals({ proposals, requests }),
      stale: staleStagedProposals({ proposals }),
    };
  },
);

/** The change-sets the lab lists for the open page: newest first, one applied record at most. */
export const changesetsForDoc = lastOf<{ readonly changesets: ReadonlyArray<DocChangeSetView>; readonly path: string }, DocChangeSetView[]>(
  (a, b) => a.changesets === b.changesets && a.path === b.path,
  ({ changesets, path }) => selectChangesetsForDoc([...changesets], path),
);

/** The staged review regions of the annotate flow, and the blocks they cover (never targetable). */
export const stagedRegionsFor = lastOf<
  { readonly doc: DocDocument; readonly staged: ReadonlyArray<DocEditProposal> },
  { readonly regions: DocLabStagedRegion[]; readonly blockIds: ReadonlySet<string> }
>(
  (a, b) => a.doc === b.doc && a.staged === b.staged,
  ({ doc, staged }) => {
    const regions = buildDocLabStagedRegions(doc, staged);
    return { regions, blockIds: blocksInStagedRegions(doc, regions) };
  },
);

/** The waiting requests of the annotate flow, by the top-level block their thread bar sits above. */
export const waitingRequestsFor = lastOf<
  { readonly doc: DocDocument; readonly requests: ReadonlyArray<DocEditRequest> },
  ReadonlyMap<string, DocEditRequest[]>
>(
  (a, b) => a.doc === b.doc && a.requests === b.requests,
  ({ doc, requests }) => {
    const byTopLevel = new Map<string, DocEditRequest[]>();
    for (const request of requests) {
      if (request.status !== "waiting") continue;
      if (request.target.kind === "doc") continue;
      const topLevel = topLevelAncestor(doc, request.target.blockId);
      if (!topLevel) continue;
      const rows = byTopLevel.get(topLevel) ?? [];
      rows.push(request);
      byTopLevel.set(topLevel, rows);
    }
    return byTopLevel;
  },
);

// One narrowed document per source document and run, so a run that did not
// change keeps its renderer's `document` prop and does not render again.
const narrowed = new WeakMap<DocDocument, Map<string, DocDocument>>();

/** The renderer-only document of one top-level run, kept while its source document stays. */
export const docRunDocument = (doc: DocDocument, ids: ReadonlyArray<string>): DocDocument => {
  let runs = narrowed.get(doc);
  if (runs === undefined) narrowed.set(doc, (runs = new Map()));
  const key = ids.join("\u0000");
  let run = runs.get(key);
  if (run === undefined) runs.set(key, (run = narrowDocToRootChildren(doc, ids)));
  return run;
};

/** The lab panel's queue model, kept while the session's requests and proposals stay. */
export const requestQueueFor = lastOf<
  { readonly requests: ReadonlyArray<DocEditRequest>; readonly staged: ReadonlyArray<DocEditProposal> },
  RequestQueueModel
>(
  (a, b) => a.requests === b.requests && a.staged === b.staged,
  ({ requests, staged }) =>
    buildRequestQueue({
      requests,
      proposals: staged,
      conflictedAliases: new Set(requests.filter((request) => request.targetChanged).map((request) => request.alias)),
    }),
);
