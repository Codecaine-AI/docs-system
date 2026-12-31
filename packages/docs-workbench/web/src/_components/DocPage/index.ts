import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type { AnnotationTarget } from "@codecaine-ai/docs-model/annotations-schema";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { DocEditTarget, DOCK_DEFAULT_WIDTH } from "@codecaine-ai/docs-viewer/lab";
import { PageTransition } from "@codecaine-ai/docs-viewer/page-transition";
import {
  emptyHighlights,
  flashHighlights,
  HIGHLIGHT_MILLIS,
  releaseHighlights,
  TransientHighlights,
  WaitBeforeHighlightRelease,
} from "@codecaine-ai/docs-viewer/use-transient-highlights";
import { cn } from "@codecaine-ai/docs-viewer/ui/cn";
import { Context, Data, Duration, Effect, Layer, Queue, Schema, Stream } from "effect";
import { Fragment } from "../../../../../docs-viewer/src/effect-ui/view";
import { DocEditor, DocEditorSaveStateData } from "../../../../../docs-viewer/src/editor/DocEditor";
import type { DocEditorHost } from "../../../../../docs-viewer/src/editor/doc-editor-session";
import { DocBlockRenderer, DOC_SURFACE_TYPOGRAPHY_CLASSES } from "../../../../../docs-viewer/src/render/DocBlockRenderer";
import {
  acceptChangeset,
  acceptProposal,
  addAnnotation,
  addAnnotationReply,
  ApiError,
  getBacklinks,
  getBundle,
  listChangesets,
  listProposals,
  rejectChangeset,
  rejectProposal,
  resolveAnnotation,
  setDocTitle,
  subscribeDocsEvents,
  undoChangeset,
  undoPatch,
  type DocProposal,
  type DocsChangeEventFrame,
} from "../../data/api";
import { BacklinkRow, UndoResult } from "../../data/api/docs";
import { createStandaloneDocsClient } from "../../data/client";
import { getSessionId } from "../../data/session";
import { projectStorage } from "../../data/project-storage";
import { docPageTitle } from "../../shared/doc-title";
import { AiDocumentFlow, StaleProposals, type FlowMessages } from "./_components/AiDocumentFlow";
import { AnnotateSurface } from "./_components/AnnotateSurface";
import { DocLab } from "./_components/DocLab";
import { DocPageContent } from "./_components/DocPageContent";
import { PageActionsPortal } from "./_components/PageActions";
import { ANNOTATION_AUTHOR } from "./constants";
import { cssEscape, viewerOwnsEscape } from "./dom";
import { consumeAiModeHandoff, navigateToDoc } from "./lab/doc-lab-changesets";
import { ChangesetAction, changesetFailureMessage } from "./lab/doc-lab-changeset-messages";
import type { ProposalRow } from "./lab/doc-lab-projection";
import { topLevelAncestor } from "./lab/doc-lab-regions";
import { errorMessage } from "./lab/error-message";
import { changesetsForDoc, docLabSession, stagedRegionsFor, waitingRequestsFor } from "./lab/lab-session";
import { DocPageVisit, type SavedOps } from "./page-visit";
import { annotateRendererHost, editorContext, staticRendererHost } from "./renderer-hosts";
import { AnnotationsData, BundleState, byIdentity, DocDocumentData, DocSelection, type WorkbenchMode } from "./types";
import { canvasBlockIdsForSrc, selectionToDocEditTarget, selectionToTarget } from "./utils";

/**
 * One doc bundle as a full workbench (standalone), two modes:
 *
 *  - EDIT (default): Notion-style always-editable DocEditor over the whole
 *    page: no read mode, no Save button. Edits auto-save on a debounce
 *    (Cmd/Ctrl+S = manual flush) as a minimal op batch through `/api/ops`
 *    with the current hash as precondition (page-visit.ts); a 409 keeps the
 *    draft, shows the stale banner with a reload option, and pauses
 *    auto-save; the draft-lock lifecycle (acquire-on-dirty / 75s heartbeat /
 *    release) runs through the standalone DocsClient. The topbar shows a
 *    subtle Saving…/Saved/Not saved indicator, and the "Referenced by"
 *    backlinks footer renders below the editor.
 *  - ANNOTATE/AI: opened from the AI toggle. The shared targeting UX covers
 *    blocks, text ranges and canvas objects; clicking pins a target and opens
 *    the inline composer above it. Block and range filings enter the docs
 *    edit session, while canvas objects stay plain annotations. The glass
 *    panel holds the request queue and the page's change-sets.
 *
 * Live changes: an `/api/events` SSE subscription refreshes the open bundle
 * when ANOTHER actor changes it (self-echoes are filtered by session id in
 * api.ts) and flashes the changed block and canvas-object ids. While the
 * editor is CLEAN the refresh applies silently (the editor reseeds from the
 * new doc); while dirty or saving it keeps the draft: the save-time 409 owns
 * conflict handling there, so an in-progress draft is never clobbered.
 *
 * Undo: a successful save records its `patch_id`; the topbar offers a
 * single-use "Undo last save" (a reused patch id 404s server-side and shows
 * as "Already undone").
 *
 * Static exports have no write routes: `isStatic` pins the page to a
 * read-only DocBlockRenderer (plus the backlinks footer) and drops the lab,
 * undo, save indicator and the SSE subscription.
 */

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const ElementData = byIdentity((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);

/** The editor's `onEditorReady` test seam: it receives the tiptap Editor. */
const EditorReadyData = byIdentity((value: unknown): value is NonNullable<DocEditorHost["onEditorReady"]> => typeof value === "function");

/** The open page's visit: its save route and save precondition hash. */
const VisitData = byIdentity((value: unknown): value is DocPageVisit => value instanceof DocPageVisit);

export const DocPageProps = Schema.Struct({
  path: Schema.String,
  /**
   * Static-export degradation: a read-only render with no mode switcher, no
   * undo, no SSE subscription and no canvas-index fetching.
   */
  isStatic: Schema.Boolean,
  /** Hides the floating lab panel while a side preview uses the adjacent column. */
  sidePeekOpen: Schema.Boolean,
  /**
   * The style rail's layout.alignment. "centered" centers the page column only
   * while no right-side panel (lab panel, side peek) is open; otherwise the page
   * renders left-anchored exactly as "left" does.
   */
  alignment: Schema.Literals(["left", "centered"]),
  /** The shell topbar's action slot (App renders it). Null renders no actions. */
  topbarActionsTarget: Schema.NullOr(ElementData),
  /** The page's color scheme (App's dark flag), for the HTML block frames. Left out: light. */
  colorScheme: Schema.optionalKey(Schema.Literals(["light", "dark"])),
  /**
   * Test seam, forwarded to DocEditor: a large value keeps the auto-save
   * debounce from firing mid-test, so conflict flows can be staged before an
   * explicit Cmd+S flush.
   */
  autoSaveDelayMs: Schema.optionalKey(Schema.Number),
  /** Test seam, forwarded to DocEditor's `onEditorReady`: tests drive the editor through `editor.commands`. */
  onEditorReady: Schema.optionalKey(EditorReadyData),
});
export type DocPageProps = typeof DocPageProps.Type;

const ProposalRows = byIdentity((value: unknown): value is ReadonlyArray<ProposalRow> => Array.isArray(value));
/** Proposals as a write returns them: their staleness is the page's to judge. */
const RawProposals = byIdentity((value: unknown): value is ReadonlyArray<DocProposal> => Array.isArray(value));
const ChangesetsData = byIdentity((value: unknown): value is ReadonlyArray<import("@codecaine-ai/docs-viewer/lab").DocChangeSetView> => Array.isArray(value));
const AnnotationTargetData = byIdentity((value: unknown): value is AnnotationTarget => typeof value === "object" && value !== null);
const ChangesetBusy = Schema.Literals(["accepting", "rejecting", "undoing"]);
const LastPatch = Schema.Struct({ patchId: Schema.String, changedIds: Schema.Array(Schema.String) });

/** What a bundle load is for: the first load of a page, a refresh, a refresh that keeps a draft, or the stale banner's reload. */
const LoadIntent = Schema.Literals(["show", "refresh", "keepDraft", "reload"]);
type LoadIntent = typeof LoadIntent.Type;

/** Where a filed request came from: the inline composer or the panel's document dock. */
const FilingSource = Schema.Literals(["composer", "dock"]);

export const DocPageModel = Schema.Struct({
  /** The open path's visit, from the moment the page opened it. */
  visit: Schema.NullOr(VisitData),
  openPath: Schema.NullOr(Schema.String),
  bundle: Schema.NullOr(BundleState),
  annotations: Schema.NullOr(AnnotationsData),
  annotationsHash: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  isLoading: Schema.Boolean,
  loadedPath: Schema.NullOr(Schema.String),
  backlinks: Schema.Array(BacklinkRow),
  /** The lab panel's visibility: hidden is EDIT mode, shown is ANNOTATE mode. */
  labPanelHidden: Schema.Boolean,
  /** The lab panel's width: the content reserves it as right padding. */
  labPanelWidth: Schema.Number,
  saveState: DocEditorSaveStateData,
  /** The pinned annotate target. */
  selection: Schema.NullOr(DocSelection),
  paneError: Schema.NullOr(Schema.String),
  lastPatch: Schema.NullOr(LastPatch),
  undoing: Schema.Boolean,
  undoNotice: Schema.NullOr(Schema.String),
  /** Remount key of the content: bumped when another actor changes an embedded canvas, so the embeds refetch. */
  canvasEpoch: Schema.Number,
  highlights: TransientHighlights,
  /** The server title a skipped or failed keepDraft refresh left out of the bundle. */
  pendingTitle: Schema.NullOr(Schema.String),
  retryingTitle: Schema.Boolean,
  /** An edited title waiting for the page body to save. */
  titleCommit: Schema.NullOr(Schema.String),
  /** Bumped when a failed title save puts the shown title back. */
  titleEpoch: Schema.Number,
  proposals: ProposalRows,
  proposalsHash: Schema.NullOr(Schema.String),
  proposalsError: Schema.NullOr(Schema.String),
  changesets: ChangesetsData,
  changesetBusy: Schema.Record(Schema.String, ChangesetBusy),
  /** Change-sets whose action landed: their busy state ends with the next change-set list. */
  changesetSettling: Schema.Array(Schema.String),
  changesetErrors: Schema.Record(Schema.String, Schema.String),
  requestErrors: Schema.Record(Schema.String, Schema.String),
  /** The most recently accepted proposal: the only undoable one. */
  undoable: Schema.NullOr(Schema.Struct({ alias: Schema.String, patchId: Schema.String })),
});
export type DocPageModel = typeof DocPageModel.Type;

const BundleFields = {
  path: Schema.String,
  intent: LoadIntent,
  submittedTitle: Schema.NullOr(Schema.String),
};

const ProposalsFields = { path: Schema.String, alias: Schema.String, proposals: RawProposals, proposalsHash: Schema.String };

export const DocPageMessage = UiSchema.TaggedEnum({
  // The page's own sources.
  OpenedPage: { path: Schema.String, visit: VisitData },
  SavedOps: { path: Schema.String, doc: DocDocumentData, hash: Schema.String, patchId: Schema.String, changedIds: Schema.Array(Schema.String) },
  ReceivedDocsEvent: { path: Schema.String, changedIds: Schema.Array(Schema.String) },
  PressedEscape: {},
  CompletedReadLabPanelPreference: { hidden: Schema.Boolean },
  CompletedConsumeAiModeHandoff: { handedOff: Schema.Boolean },
  // Loads.
  SucceededLoadBundle: { ...BundleFields, doc: DocDocumentData, hash: Schema.String, annotations: AnnotationsData, annotationsHash: Schema.NullOr(Schema.String) },
  FailedLoadBundle: { ...BundleFields, message: Schema.String },
  CompletedLoadBacklinks: { path: Schema.String, rows: Schema.Array(BacklinkRow) },
  SucceededListProposals: { path: Schema.String, proposals: ProposalRows, hash: Schema.String },
  FailedListProposals: { path: Schema.String, message: Schema.String },
  SucceededListChangesets: { path: Schema.String, changesets: ChangesetsData },
  FailedListChangesets: { path: Schema.String, message: Schema.String },
  // Saves of the page.
  ChangedEditorSaveState: { state: DocEditorSaveStateData },
  RequestedReloadEditor: {},
  CommittedTitle: { title: Schema.String },
  SucceededSaveTitle: { path: Schema.String, title: Schema.String },
  FailedSaveTitle: { path: Schema.String, message: Schema.NullOr(Schema.String) },
  CompletedWaitBeforeTitleGiveUp: {},
  // The topbar.
  RequestedUndoLastSave: {},
  RequestedLabMode: { mode: Schema.Literals(["edit", "annotate"]) },
  SucceededUndoSave: { path: Schema.String, result: UndoResult, changedIds: Schema.Array(Schema.String) },
  FailedUndoSave: { path: Schema.String },
  CompletedWaitBeforeUndoNoticeClear: {},
  ReleasedHighlights: { ids: Schema.Array(Schema.String) },
  // The annotate surface.
  RequestedSurfaceSelection: { selection: DocSelection },
  RequestedClearSurfaceSelection: {},
  SelectedRunCanvasObject: { canvasSrc: Schema.String, objectId: Schema.String },
  RequestedSubmitComposer: { body: Schema.String },
  RequestedCancelComposer: {},
  SucceededAddCanvasAnnotation: { path: Schema.String, annotations: AnnotationsData, hash: Schema.String },
  FailedAddCanvasAnnotation: { path: Schema.String, message: Schema.String },
  SucceededFileRequest: { path: Schema.String, source: FilingSource },
  FailedFileRequest: { path: Schema.String, source: FilingSource, message: Schema.String },
  // Proposals and requests.
  RequestedAcceptProposal: { alias: Schema.String, transactionId: Schema.String },
  RequestedRejectProposal: { alias: Schema.String, transactionId: Schema.NullOr(Schema.String) },
  RequestedRejectProposalWithFeedback: { alias: Schema.String, note: Schema.String, transactionId: Schema.String },
  SucceededAcceptProposal: { ...ProposalsFields, proposals: ProposalRows, doc: DocDocumentData, docHash: Schema.String, patchId: Schema.String },
  FailedAcceptProposal: { path: Schema.String, alias: Schema.String, message: Schema.String, stale: Schema.Boolean },
  SucceededRejectProposal: ProposalsFields,
  FailedRejectProposal: { path: Schema.String, alias: Schema.String, message: Schema.String },
  SucceededRejectWithFeedback: ProposalsFields,
  FailedRejectWithFeedback: { path: Schema.String, alias: Schema.String, message: Schema.String },
  RequestedReply: { alias: Schema.String, body: Schema.String },
  SucceededReplyToRequest: { path: Schema.String, alias: Schema.String },
  FailedReplyToRequest: { path: Schema.String, alias: Schema.String, message: Schema.String },
  RequestedDismissRequest: { requestId: Schema.String },
  SucceededDismissRequest: { path: Schema.String, alias: Schema.String },
  FailedDismissRequest: { path: Schema.String, alias: Schema.String, message: Schema.String },
  RequestedUndoRequest: { alias: Schema.String },
  CompletedUndoAccept: { path: Schema.String, alias: Schema.String, result: UndoResult },
  FailedUndoAccept: { path: Schema.String, alias: Schema.String, message: Schema.String },
  RequestedFileGlobalNote: { body: Schema.String },
  RequestedFocusLabTarget: { target: DocEditTarget },
  ChangedLabPanelWidth: { width: Schema.Number },
  // Change-sets.
  ClickedAcceptChangeset: { id: Schema.String },
  ClickedRejectChangeset: { id: Schema.String },
  ClickedUndoChangeset: { id: Schema.String },
  ClickedChangesetDoc: { docPath: Schema.String },
  SucceededChangesetAction: { path: Schema.String, id: Schema.String },
  FailedChangesetAction: { path: Schema.String, id: Schema.String, message: Schema.String },
});
export type DocPageMessage = typeof DocPageMessage.Type;

const Msg = DocPageMessage;

// ---------------------------------------------------------------------------
// Services and Commands
// ---------------------------------------------------------------------------

/** A request of the page that rejected. */
class DocPageRequestError extends Data.TaggedError("DocPageRequestError")<{ readonly cause: unknown }> {}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new DocPageRequestError({ cause }) });

/** The `/api/events` change frames of the docs server: one shared connection, serve mode only. */
class DocsChangeEvents extends Context.Service<DocsChangeEvents, {
  readonly changes: Stream.Stream<DocsChangeEventFrame>;
}>()("docs-workbench/DocsChangeEvents") {
  static readonly layer = Layer.succeed(this, {
    changes: Stream.callback<DocsChangeEventFrame>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => subscribeDocsEvents((event) => Queue.offerUnsafe(queue, event))),
        (unsubscribe) => Effect.sync(() => unsubscribe()),
      )
    ),
  });
}

/**
 * Loads the open page's bundle: the doc, its hash and its annotations. A newer
 * load replaces an older one, so only the latest load's result reaches the
 * page. A load that replaces the page sets the visit's save hash; a keepDraft
 * load leaves that to the page, which knows whether a draft is open.
 */
export class LoadBundle extends Command.Service<LoadBundle>()("docs-workbench/DocPage/LoadBundle", {
  args: { ...BundleFields, visit: VisitData, afterUndo: Schema.optionalKey(Schema.Boolean) },
  success: DocPageMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ path, intent, submittedTitle, visit, afterUndo }) =>
    attempt(() => getBundle(path)).pipe(
      // An undo can take away the row that the user types in, so text that the editor still holds back must count as unsaved.
      Effect.tap(() => afterUndo ? Effect.promise(() => visit.commitPendingText()) : Effect.void),
      Effect.match({
        onSuccess: (payload) => {
          if (intent !== "keepDraft") visit.expectedHash = payload.doc_hash;
          return Msg.SucceededLoadBundle({
            path,
            intent,
            submittedTitle,
            doc: payload.doc as DocDocument,
            hash: payload.doc_hash,
            annotations: payload.annotations ?? { schemaVersion: 1, annotations: [] },
            annotationsHash: payload.annotations_hash,
          });
        },
        onFailure: ({ cause }) =>
          Msg.FailedLoadBundle({
            path,
            intent,
            submittedTitle,
            message: cause instanceof Error ? cause.message : intent === "reload" ? "unknown error" : "Failed to load doc",
          }),
      }),
    ));
}

/** The docs that link to the page. A failed read shows no footer. */
export class LoadBacklinks extends Command.Service<LoadBacklinks>()("docs-workbench/DocPage/LoadBacklinks", {
  args: { path: Schema.String },
  success: DocPageMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ path }) =>
    attempt(() => getBacklinks(path)).pipe(
      Effect.match({
        onSuccess: (rows) => Msg.CompletedLoadBacklinks({ path, rows }),
        onFailure: () => Msg.CompletedLoadBacklinks({ path, rows: [] }),
      }),
    ));
}

/** Sets the visit's save hash after the page kept a draft over a refresh. */
export const AdoptPageHash = Command.make("AdoptPageHash", { args: { visit: VisitData, hash: Schema.String } }, ({ visit, hash }) =>
  Effect.sync(() => {
    visit.expectedHash = hash;
  }).pipe(Effect.as(Component.noop)));

/** Reverts the last save's patch. */
export class UndoSave extends Command.Service<UndoSave>()("docs-workbench/DocPage/UndoSave", {
  args: { path: Schema.String, patchId: Schema.String, changedIds: Schema.Array(Schema.String) },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, patchId, changedIds }) =>
    attempt(() => undoPatch(patchId, getSessionId())).pipe(
      Effect.match({
        onSuccess: (result) => Msg.SucceededUndoSave({ path, result, changedIds }),
        onFailure: () => Msg.FailedUndoSave({ path }),
      }),
    ));
}

/**
 * Writes an edited H1 as doc.json's title, with the visit's hash, once the
 * body edits of the visit's editor have saved. The bundle folder, and so the URL, keeps its name. With no hash yet the title goes back.
 */
export class SaveTitle extends Command.Service<SaveTitle>()("docs-workbench/DocPage/SaveTitle", {
  args: { path: Schema.String, title: Schema.String, visit: VisitData },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(Effect.fnUntraced(function*({ path, title, visit }) {
    yield* Effect.promise(() => visit.bodySettled());
    const hash = visit.expectedHash;
    if (!hash) return Msg.FailedSaveTitle({ path, message: null });
    return yield* attempt(() => setDocTitle(path, title, hash)).pipe(
      Effect.match({
        onSuccess: () => Msg.SucceededSaveTitle({ path, title }),
        onFailure: ({ cause }) =>
          Msg.FailedSaveTitle({ path, message: cause instanceof Error ? `Title change failed: ${cause.message}` : "Title change failed" }),
      }),
    );
  }));
}

/** Files a canvas-object request as a plain annotation (DocEditTarget has no canvas kind). */
class AddCanvasAnnotation extends Command.Service<AddCanvasAnnotation>()("docs-workbench/DocPage/AddCanvasAnnotation", {
  args: { path: Schema.String, target: AnnotationTargetData, body: Schema.String, expectedHash: Schema.NullOr(Schema.String) },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, target, body, expectedHash }) =>
    attempt(() => addAnnotation(path, { target, body, intent: "agent-request", author: ANNOTATION_AUTHOR, expectedHash })).pipe(
      Effect.match({
        onSuccess: (response) => Msg.SucceededAddCanvasAnnotation({ path, annotations: response.annotations, hash: response.hash }),
        onFailure: ({ cause }) => Msg.FailedAddCanvasAnnotation({ path, message: cause instanceof Error ? cause.message : "Failed to file request." }),
      }),
    ));
}

/** Files a block, text-range or document request as an agent-request annotation: the edit session's filing. */
class FileRequest extends Command.Service<FileRequest>()("docs-workbench/DocPage/FileRequest", {
  args: { path: Schema.String, target: AnnotationTargetData, body: Schema.String, expectedHash: Schema.NullOr(Schema.String), source: FilingSource },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, target, body, expectedHash, source }) =>
    attempt(() => addAnnotation(path, { target, body, intent: "agent-request", author: ANNOTATION_AUTHOR, expectedHash })).pipe(
      Effect.match({
        onSuccess: () => Msg.SucceededFileRequest({ path, source }),
        onFailure: ({ cause }) => Msg.FailedFileRequest({ path, source, message: cause instanceof Error ? cause.message : "Failed to file request." }),
      }),
    ));
}

/** The page's proposals. A newer list replaces an older one. */
export class ListProposals extends Command.Service<ListProposals>()("docs-workbench/DocPage/ListProposals", {
  args: { path: Schema.String },
  success: DocPageMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ path }) =>
    attempt(() => listProposals(path)).pipe(
      Effect.match({
        onSuccess: (response) => Msg.SucceededListProposals({ path, proposals: response.proposals, hash: response.hash }),
        onFailure: ({ cause }) => Msg.FailedListProposals({ path, message: errorMessage(cause) }),
      }),
    ));
}

/** Every change-set. A newer list replaces an older one. */
export class ListChangesets extends Command.Service<ListChangesets>()("docs-workbench/DocPage/ListChangesets", {
  args: { path: Schema.String },
  success: DocPageMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ path }) =>
    attempt(() => listChangesets()).pipe(
      Effect.match({
        onSuccess: (changesets) => Msg.SucceededListChangesets({ path, changesets }),
        onFailure: ({ cause }) => Msg.FailedListChangesets({ path, message: errorMessage(cause) }),
      }),
    ));
}

/** Proposals with their staleness against the doc hash the page holds. */
const withStale = (proposals: ReadonlyArray<DocProposal>, docHash: string | null | undefined): ReadonlyArray<ProposalRow> =>
  proposals.map((proposal) => ({ ...proposal, stale: proposal.status === "staged" && proposal.baseHash !== docHash }));

/** Accepts one staged proposal. The server's post-accept doc becomes the page's, and its hash the visit's. */
class AcceptProposal extends Command.Service<AcceptProposal>()("docs-workbench/DocPage/AcceptProposal", {
  args: { path: Schema.String, alias: Schema.String, transactionId: Schema.String, expectedHash: Schema.NullOr(Schema.String), visit: VisitData },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, alias, transactionId, expectedHash, visit }) =>
    attempt(() => acceptProposal(path, transactionId, expectedHash ?? undefined)).pipe(
      Effect.match({
        onSuccess: (response) => {
          visit.expectedHash = response.doc_hash;
          return Msg.SucceededAcceptProposal({
            path,
            alias,
            proposals: withStale(response.proposals, response.doc_hash),
            proposalsHash: response.hash,
            doc: response.doc,
            docHash: response.doc_hash,
            patchId: response.patch_id,
          });
        },
        onFailure: ({ cause }) =>
          Msg.FailedAcceptProposal({
            path,
            alias,
            message: errorMessage(cause),
            stale: cause instanceof ApiError && cause.status === 409 && cause.message === "stale-proposal",
          }),
      }),
    ));
}

/** Rejects one proposal. */
class RejectProposal extends Command.Service<RejectProposal>()("docs-workbench/DocPage/RejectProposal", {
  args: { path: Schema.String, alias: Schema.String, proposalId: Schema.String },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, alias, proposalId }) =>
    attempt(() => rejectProposal(path, proposalId)).pipe(
      Effect.match({
        onSuccess: (response) => Msg.SucceededRejectProposal({ path, alias, proposals: response.proposals, proposalsHash: response.hash }),
        onFailure: ({ cause }) => Msg.FailedRejectProposal({ path, alias, message: errorMessage(cause) }),
      }),
    ));
}

/**
 * Rejects a proposal without resolving its annotation, then files the note as
 * revision feedback on the request's thread: in a live session the agent reruns.
 */
class RejectWithFeedback extends Command.Service<RejectWithFeedback>()("docs-workbench/DocPage/RejectWithFeedback", {
  args: {
    path: Schema.String,
    alias: Schema.String,
    proposalId: Schema.String,
    annotationId: Schema.String,
    note: Schema.String,
    annotationsHash: Schema.NullOr(Schema.String),
  },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, alias, proposalId, annotationId, note, annotationsHash }) =>
    attempt(async () => {
      const response = await rejectProposal(path, proposalId, { resolveAnnotation: false });
      await addAnnotationReply(path, annotationId, note, annotationsHash);
      return response;
    }).pipe(
      Effect.match({
        onSuccess: (response) =>
          Msg.SucceededRejectWithFeedback({ path, alias, proposals: response.proposals, proposalsHash: response.hash }),
        onFailure: ({ cause }) => Msg.FailedRejectWithFeedback({ path, alias, message: errorMessage(cause) }),
      }),
    ));
}

/** Reverts the most recently accepted proposal's patch. */
class UndoAccept extends Command.Service<UndoAccept>()("docs-workbench/DocPage/UndoAccept", {
  args: { path: Schema.String, alias: Schema.String, patchId: Schema.String },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, alias, patchId }) =>
    attempt(() => undoPatch(patchId)).pipe(
      Effect.match({
        onSuccess: (result) => Msg.CompletedUndoAccept({ path, alias, result }),
        onFailure: ({ cause }) => Msg.FailedUndoAccept({ path, alias, message: errorMessage(cause) }),
      }),
    ));
}

/** Replies on a request's thread. */
class ReplyToRequest extends Command.Service<ReplyToRequest>()("docs-workbench/DocPage/ReplyToRequest", {
  args: { path: Schema.String, alias: Schema.String, annotationId: Schema.String, body: Schema.String, annotationsHash: Schema.NullOr(Schema.String) },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, alias, annotationId, body, annotationsHash }) =>
    attempt(() => addAnnotationReply(path, annotationId, body, annotationsHash)).pipe(
      Effect.match({
        onSuccess: () => Msg.SucceededReplyToRequest({ path, alias }),
        onFailure: ({ cause }) => Msg.FailedReplyToRequest({ path, alias, message: errorMessage(cause) }),
      }),
    ));
}

/** Dismisses a queued request by resolving its annotation. */
class DismissRequest extends Command.Service<DismissRequest>()("docs-workbench/DocPage/DismissRequest", {
  args: { path: Schema.String, alias: Schema.String, annotationId: Schema.String },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, alias, annotationId }) =>
    attempt(() => resolveAnnotation(path, annotationId, undefined, "Dismissed from the queue.")).pipe(
      Effect.match({
        onSuccess: () => Msg.SucceededDismissRequest({ path, alias }),
        onFailure: ({ cause }) => Msg.FailedDismissRequest({ path, alias, message: errorMessage(cause) }),
      }),
    ));
}

const CHANGESET_ACTIONS = { accept: acceptChangeset, reject: rejectChangeset, undo: undoChangeset } as const;

/** Accepts, declines or undoes a change-set. */
class RunChangesetAction extends Command.Service<RunChangesetAction>()("docs-workbench/DocPage/RunChangesetAction", {
  args: { path: Schema.String, id: Schema.String, action: ChangesetAction },
  success: DocPageMessage,
}) {
  static readonly layer = this.toLayer(({ path, id, action }) =>
    attempt(() => CHANGESET_ACTIONS[action](id)).pipe(
      Effect.match({
        onSuccess: () => Msg.SucceededChangesetAction({ path, id }),
        onFailure: ({ cause }) => Msg.FailedChangesetAction({ path, id, message: changesetFailureMessage(cause, action) }),
      }),
    ));
}

/** The stored lab panel choice. Hidden unless the user showed it, and when storage is unavailable. */
export const ReadLabPanelPreference = Command.make("ReadLabPanelPreference", { args: {} }, () =>
  Effect.sync(() => {
    try {
      return Msg.CompletedReadLabPanelPreference({ hidden: projectStorage.getItem("docs-lab-panel-hidden") !== "false" });
    } catch {
      return Msg.CompletedReadLabPanelPreference({ hidden: true });
    }
  }));

/** Remembers the lab panel choice across navigation and reload. */
export const StoreLabPanelPreference = Command.make("StoreLabPanelPreference", { args: { hidden: Schema.Boolean } }, ({ hidden }) =>
  Effect.sync(() => {
    try {
      projectStorage.setItem("docs-lab-panel-hidden", String(hidden));
    } catch {
      // Keep the toggle usable when browser storage is unavailable.
    }
  }).pipe(Effect.as(Component.noop)));

/** Whether a change-set row opened this page from AI mode: the page opens in AI mode too. */
export const ConsumeAiModeHandoff = Command.make("ConsumeAiModeHandoff", { args: {} }, () =>
  Effect.sync(() => Msg.CompletedConsumeAiModeHandoff({ handedOff: consumeAiModeHandoff() })));

/** Opens a changed doc of a change-set, keeping AI mode. */
export const OpenChangesetDoc = Command.make("OpenChangesetDoc", { args: { docPath: Schema.String } }, ({ docPath }) =>
  Effect.sync(() => navigateToDoc(docPath)).pipe(Effect.as(Component.noop)));

/** Scrolls a lab target's element into view in the page content. */
const ScrollTargetIntoView = Command.make("ScrollTargetIntoView", { args: { blockId: Schema.String } }, ({ blockId }) =>
  Effect.sync(() => {
    const content = document.querySelector("[data-docs-content]");
    content?.querySelector(`[data-block-id="${cssEscape(blockId)}"]`)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }).pipe(Effect.as(Component.noop)));

/** Scrolls the page back to its top: the focus of a document-level target. */
const ScrollPageToTop = Command.make("ScrollPageToTop", { args: {} }, () =>
  Effect.sync(() => {
    document.querySelector<HTMLElement>("[data-docs-scroller]")?.scrollTo?.({ top: 0, behavior: "smooth" });
  }).pipe(Effect.as(Component.noop)));

/** The undo notice shows for 5s. A new notice starts the wait over. */
export const WaitBeforeUndoNoticeClear = Command.make("WaitBeforeUndoNoticeClear", { args: {}, mode: "switch" }, () =>
  Effect.sleep(Duration.seconds(5)).pipe(Effect.as(Msg.CompletedWaitBeforeUndoNoticeClear())));

/** A title edit waits up to 15s for the page body to save. */
export const WaitBeforeTitleGiveUp = Command.make("WaitBeforeTitleGiveUp", { args: {}, mode: "switch" }, () =>
  Effect.sleep(Duration.seconds(15)).pipe(Effect.as(Msg.CompletedWaitBeforeTitleGiveUp())));

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

/**
 * The visit of one path: it opens with the path and closes when the page
 * opens another or unmounts. It reports each save the server accepted while
 * the visit was open.
 */
const visitOf = (path: string) =>
  Stream.callback<DocPageMessage>(Effect.fnUntraced(function*(queue) {
    const visit = yield* Effect.acquireRelease(
      Effect.sync(() => new DocPageVisit(path, (saved: SavedOps) => Queue.offerUnsafe(queue, Msg.SavedOps(saved)))),
      (visit) => Effect.sync(() => visit.close()),
    );
    Queue.offerUnsafe(queue, Msg.OpenedPage({ path, visit }));
  }));

const docsEvents = Stream.unwrap(DocsChangeEvents.use((events) => Effect.succeed(events.changes))).pipe(
  Stream.map((event) => Msg.ReceivedDocsEvent({ path: event.path, changedIds: event.changedIds })),
);

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

/** The standalone host's DocsClient: the editor's draft locks and `@` picker tree. */
const docsClient = createStandaloneDocsClient();

const DocPageDef = Html.component({
  name: "DocPage",
  props: DocPageProps,
  model: DocPageModel,
  message: DocPageMessage,
});

const modeOf = (model: DocPageModel): WorkbenchMode => (model.labPanelHidden ? "edit" : "annotate");

/** The page body has no unsaved edits: the editor is clean, or not shown. */
const bodySaved = (model: DocPageModel) => modeOf(model) !== "edit" || model.saveState === "saved";

/** The same document apart from its title. */
const sameExceptTitle = (a: unknown, b: unknown): boolean => {
  const strip = (doc: unknown) => JSON.stringify({ ...(doc as Record<string, unknown>), title: undefined });
  return strip(a) === strip(b);
};

const withoutKey = <V>(record: Readonly<Record<string, V>>, key: string): Readonly<Record<string, V>> => {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
};

const highlightSets = new WeakMap<TransientHighlights, ReadonlySet<string>>();
/** The lit ids as a Set the editor compares by identity: one per highlight state. */
const highlightSet = (highlights: TransientHighlights): ReadonlySet<string> => {
  let set = highlightSets.get(highlights);
  if (set === undefined) highlightSets.set(highlights, (set = new Set(Object.keys(highlights))));
  return set;
};

/** The initial state of a page that opened `path`. */
const openedState = (model: DocPageModel, path: string, visit: DocPageVisit): DocPageModel => ({
  ...model,
  visit,
  openPath: path,
  bundle: null,
  annotations: null,
  annotationsHash: null,
  error: null,
  isLoading: true,
  backlinks: [],
  saveState: "saved",
  selection: null,
  paneError: null,
  lastPatch: null,
  undoing: false,
  undoNotice: null,
  pendingTitle: null,
  retryingTitle: false,
  titleCommit: null,
  proposals: [],
  proposalsHash: null,
  proposalsError: null,
  changesets: [],
  changesetBusy: {},
  changesetSettling: [],
  changesetErrors: {},
  requestErrors: {},
  undoable: null,
});

export const DocPageNoDeps = DocPageDef.make({
  init: ($) =>
    $.set({
      visit: null,
      openPath: null,
      bundle: null,
      annotations: null,
      annotationsHash: null,
      error: null,
      isLoading: true,
      loadedPath: null,
      backlinks: [],
      labPanelHidden: true,
      labPanelWidth: DOCK_DEFAULT_WIDTH,
      saveState: "saved",
      selection: null,
      paneError: null,
      lastPatch: null,
      undoing: false,
      undoNotice: null,
      canvasEpoch: 0,
      highlights: emptyHighlights,
      pendingTitle: null,
      retryingTitle: false,
      titleCommit: null,
      titleEpoch: 0,
      proposals: [],
      proposalsHash: null,
      proposalsError: null,
      changesets: [],
      changesetBusy: {},
      changesetSettling: [],
      changesetErrors: {},
      requestErrors: {},
      undoable: null,
    }).run(ReadLabPanelPreference.make()),
  update: ($, message) => {
    const model = $.model;
    const props = $.props;
    const path = props.path;
    const labEnabled = !props.isStatic;
    const current = (messagePath: string) => messagePath === model.openPath && messagePath === path;
    const session = () => docLabSession({ annotations: model.annotations, proposals: model.proposals, doc: model.bundle?.doc ?? null });

    // The Commands below all report back to this page.
    type PageCommand =
      | ReturnType<typeof LoadBundle.make>
      | ReturnType<typeof LoadBacklinks.make>
      | ReturnType<typeof AdoptPageHash.make>
      | ReturnType<typeof UndoSave.make>
      | ReturnType<typeof SaveTitle.make>
      | ReturnType<typeof AddCanvasAnnotation.make>
      | ReturnType<typeof FileRequest.make>
      | ReturnType<typeof ListProposals.make>
      | ReturnType<typeof ListChangesets.make>
      | ReturnType<typeof AcceptProposal.make>
      | ReturnType<typeof RejectProposal.make>
      | ReturnType<typeof RejectWithFeedback.make>
      | ReturnType<typeof UndoAccept.make>
      | ReturnType<typeof ReplyToRequest.make>
      | ReturnType<typeof DismissRequest.make>
      | ReturnType<typeof RunChangesetAction.make>
      | ReturnType<typeof StoreLabPanelPreference.make>
      | ReturnType<typeof ConsumeAiModeHandoff.make>
      | ReturnType<typeof OpenChangesetDoc.make>
      | ReturnType<typeof ScrollTargetIntoView.make>
      | ReturnType<typeof ScrollPageToTop.make>
      | ReturnType<typeof WaitBeforeUndoNoticeClear.make>
      | ReturnType<typeof WaitBeforeTitleGiveUp.make>
      | ReturnType<typeof releaseAfter>;

    const loadBundle = (intent: LoadIntent, submittedTitle: string | null = null): ReadonlyArray<PageCommand> =>
      model.visit === null || model.openPath === null
        ? []
        // The notice stays a moment after the undo: a live event in that time can replace the undo's own load.
        : [LoadBundle.make({ path: model.openPath, intent, submittedTitle, visit: model.visit, afterUndo: model.undoing || model.undoNotice !== null })];
    const listProposals = (): ReadonlyArray<PageCommand> =>
      labEnabled && model.openPath !== null ? [ListProposals.make({ path: model.openPath })] : [];
    const listChangesets = (): ReadonlyArray<PageCommand> =>
      labEnabled && model.openPath !== null ? [ListChangesets.make({ path: model.openPath })] : [];
    /** The edit session's refresh after a write: the bundle, then the proposals. */
    const refreshLab = (): ReadonlyArray<PageCommand> => [...loadBundle("refresh"), ...listProposals()];

    const flash = (next: DocPageModel, ids: ReadonlyArray<string>): [DocPageModel, ReadonlyArray<PageCommand>] =>
      ids.length === 0 ? [next, []] : [{ ...next, highlights: flashHighlights(next.highlights, ids) }, [releaseAfter(ids)]];

    /**
     * Moves to `next` and runs `commands`, with what follows from the move:
     * a pinned target that no longer exists (or sits in a staged region) is
     * dropped; an edited title that waited for the body saves once the body
     * did; and a title a keepDraft refresh left out is fetched again once the
     * editor is clean.
     */
    const finish = (next: DocPageModel, commands: ReadonlyArray<PageCommand> = []) => {
      let settled = next;
      const extra: Array<PageCommand> = [];

      const doc = settled.bundle?.doc ?? null;
      const selection = settled.selection;
      if (selection !== null && selection.kind !== "canvas-object") {
        const staged = !props.isStatic && modeOf(settled) === "annotate" && doc
          ? stagedRegionsFor({ doc, staged: docLabSession({ annotations: settled.annotations, proposals: settled.proposals, doc }).staged }).blockIds
          : null;
        if (!doc?.blocks[selection.blockId] || staged?.has(selection.blockId)) settled = { ...settled, selection: null };
      }

      if (settled.titleCommit !== null && settled.visit !== null && settled.openPath !== null) {
        if (bodySaved(settled)) {
          extra.push(SaveTitle.make({ path: settled.openPath, title: settled.titleCommit, visit: settled.visit }));
          settled = { ...settled, titleCommit: null };
        } else if (settled.saveState === "error") {
          settled = { ...settled, titleCommit: null, titleEpoch: settled.titleEpoch + 1, paneError: "Title change failed: the page body did not save." };
        }
      }

      const titleDeps = (m: DocPageModel) => [m.pendingTitle, m.labPanelHidden, m.saveState, m.bundle];
      const changed = titleDeps(model).some((value, index) => value !== titleDeps(settled)[index]);
      if (changed && settled.pendingTitle !== null && bodySaved(settled)) {
        if (settled.bundle?.doc.title === settled.pendingTitle) {
          settled = { ...settled, pendingTitle: null };
        } else if (!settled.retryingTitle && settled.visit !== null && settled.openPath !== null) {
          // The retry keeps a draft too: body edits can start again while it runs.
          extra.push(LoadBundle.make({ path: settled.openPath, intent: "keepDraft", submittedTitle: settled.pendingTitle, visit: settled.visit }));
          settled = { ...settled, retryingTitle: true };
        }
      }
      return $.set(settled).run(...commands, ...extra);
    };

    /** Switches between edit and annotate mode, and remembers the choice. */
    const changeMode = (next: WorkbenchMode) => {
      const hidden = next !== "annotate";
      // Leaving edit mode unmounts the editor (its unmount flush saves pending
      // edits); entering it mounts a clean editor that reports again. Either
      // way the stale indicator must not linger.
      return finish(
        { ...model, labPanelHidden: hidden, selection: hidden ? null : model.selection, paneError: null, saveState: "saved" },
        [StoreLabPanelPreference.make({ hidden })],
      );
    };

    const setAliasError = (alias: string, text: string) => ({ ...model, requestErrors: { ...model.requestErrors, [alias]: text } });
    const clearAliasError = (alias: string) => withoutKey(model.requestErrors, alias);

    /** The raw proposal an alias names: by its staged transaction, its own alias, or its request's annotation. */
    const rawProposalFor = (alias: string, stagedTransactionId: string | undefined) =>
      model.proposals.find((proposal) => {
        if (proposal.id === stagedTransactionId || proposal.alias === alias) return true;
        if (!proposal.annotationId) return false;
        return session().requests.some((request) => request.annotationId === proposal.annotationId && request.alias === alias);
      });

    const runChangeset = (id: string, busy: typeof ChangesetBusy.Type, action: ChangesetAction) =>
      model.openPath === null
        ? model
        : $.evolve({
          changesetBusy: (current) => ({ ...current, [id]: busy }),
          changesetErrors: (current) => withoutKey(current, id),
        }).run(RunChangesetAction.make({ path: model.openPath, id, action }));

    /** Files a request target as the edit session does: a document target is a root-block annotation. */
    const fileRequest = (target: AnnotationTarget, body: string, source: typeof FilingSource.Type) =>
      model.openPath === null
        ? model
        : $.run(FileRequest.make({ path: model.openPath, target, body, expectedHash: model.annotationsHash, source }));

    return DocPageMessage.match(message, {
      OpenedPage: ({ path: opened, visit }) => {
        if (opened !== path) return model;
        const next = openedState(model, opened, visit);
        // A title that still waits for the body goes with the page it was typed on.
        const leftTitle = model.titleCommit !== null && model.openPath !== null && model.visit !== null
          ? [SaveTitle.make({ path: model.openPath, title: model.titleCommit, visit: model.visit })]
          : [];
        return finish(next, [
          ...leftTitle,
          LoadBundle.make({ path: opened, intent: "show", submittedTitle: null, visit }),
          LoadBacklinks.make({ path: opened }),
          ConsumeAiModeHandoff.make(),
          ...(labEnabled ? [ListProposals.make({ path: opened }), ListChangesets.make({ path: opened })] : []),
        ]);
      },

      CompletedReadLabPanelPreference: ({ hidden }) => finish({ ...model, labPanelHidden: hidden }),
      CompletedConsumeAiModeHandoff: ({ handedOff }) =>
        handedOff ? finish({ ...model, labPanelHidden: false }, [StoreLabPanelPreference.make({ hidden: false })]) : model,

      SucceededLoadBundle: ({ path: loaded, intent, submittedTitle, doc, hash, annotations, annotationsHash }) => {
        if (!current(loaded)) return model;
        const settledLoad = { ...model, isLoading: false, loadedPath: loaded, retryingTitle: false };
        // When the editor holds unsaved edits as the bundle arrives, the page
        // keeps its doc: a new doc would reseed the editor over the draft. It
        // takes the new hash only when the doc differs from the page's doc by
        // its title alone, and only when that title is the one the page wrote,
        // so an outside edit still meets the save's 409 conflict path.
        if (intent === "keepDraft" && modeOf(model) === "edit" && model.saveState !== "saved") {
          const fetchedTitle = doc.title;
          const ownTitle = submittedTitle === null || fetchedTitle === submittedTitle;
          const adopt = model.bundle !== null && ownTitle && sameExceptTitle(doc, model.bundle.doc);
          return finish(
            { ...settledLoad, pendingTitle: fetchedTitle ?? null },
            adopt && model.visit ? [AdoptPageHash.make({ visit: model.visit, hash })] : [],
          );
        }
        return finish(
          { ...settledLoad, bundle: { doc, hash }, pendingTitle: null, annotations, annotationsHash, error: null },
          intent === "keepDraft" && model.visit ? [AdoptPageHash.make({ visit: model.visit, hash })] : [],
        );
      },
      FailedLoadBundle: ({ path: loaded, intent, submittedTitle, message: text }) => {
        if (!current(loaded)) return model;
        const settledLoad = { ...model, isLoading: false, loadedPath: loaded, retryingTitle: false };
        // A keepDraft refresh follows a write that already landed: the page stays as it is.
        if (intent === "keepDraft") return finish({ ...settledLoad, pendingTitle: submittedTitle });
        // A reload from the stale banner that fails keeps the page and the editor, so the draft survives.
        if (intent === "reload") return finish({ ...settledLoad, paneError: `Reload failed: ${text}. Your edits are kept.` });
        return finish({ ...settledLoad, error: text });
      },
      CompletedLoadBacklinks: ({ path: loaded, rows }) =>
        current(loaded) ? $.evolve({ backlinks: rows.filter((row) => row.targetKind === "doc") }) : model,

      SavedOps: ({ path: saved, doc, hash, patchId, changedIds }) =>
        current(saved)
          ? finish({ ...model, bundle: { doc, hash }, lastPatch: { patchId, changedIds }, undoNotice: null })
          : model,
      ChangedEditorSaveState: ({ state }) => finish({ ...model, saveState: state }),
      RequestedReloadEditor: () => $.run(...loadBundle("reload")),

      CommittedTitle: ({ title }) => {
        if (model.visit === null || model.openPath === null) return model;
        if (modeOf(model) === "edit" && model.saveState === "error") {
          return $.evolve({ titleEpoch: (epoch) => epoch + 1, paneError: "Title change failed: the page body did not save." });
        }
        // A pending body edit saves first: the title write needs the saved hash, and a refresh over a draft would reseed the editor.
        if (bodySaved(model)) return $.run(SaveTitle.make({ path: model.openPath, title, visit: model.visit }));
        return $.evolve({ titleCommit: title }).run(WaitBeforeTitleGiveUp.make());
      },
      CompletedWaitBeforeTitleGiveUp: () =>
        model.titleCommit === null
          ? model
          : $.evolve({ titleCommit: null, titleEpoch: (epoch) => epoch + 1, paneError: "Title change failed: the page body did not save." }),
      SucceededSaveTitle: ({ path: saved, title }) => (current(saved) ? $.run(...loadBundle("keepDraft", title)) : model),
      FailedSaveTitle: ({ path: saved, message: text }) =>
        current(saved)
          ? $.evolve({ titleEpoch: (epoch) => epoch + 1, paneError: (pane) => (text === null ? pane : text) })
          : model,

      RequestedUndoLastSave: () => {
        if (model.lastPatch === null || model.openPath === null || model.undoing) return model;
        // Unsaved text was typed on top of the save: after an undo it could not be saved, and leaving the page would lose it.
        if (!bodySaved(model)) {
          return $.evolve({ undoNotice: "Not undone: the page has unsaved changes. Try again when they are saved." }).run(WaitBeforeUndoNoticeClear.make());
        }
        return $.evolve({ undoing: true, undoNotice: null }).run(
          UndoSave.make({ path: model.openPath, patchId: model.lastPatch.patchId, changedIds: model.lastPatch.changedIds }),
        );
      },
      SucceededUndoSave: ({ path: undone, result, changedIds }) => {
        if (!current(undone)) return model;
        // The answer of an earlier visit of this page: only the page itself can be out of date.
        if (!model.undoing) return finish(model, loadBundle("keepDraft"));
        // Success consumed the patch, and 404 means it was already consumed. Any other refusal leaves it undoable.
        const settledUndo = { ...model, lastPatch: null, undoing: false };
        if (!result.ok) {
          const lastPatch = result.alreadyUndone ? null : model.lastPatch;
          return finish({ ...settledUndo, lastPatch, undoNotice: result.alreadyUndone ? "Already undone." : result.detail }, [WaitBeforeUndoNoticeClear.make()]);
        }
        const notice = bodySaved(model) ? "Undo applied." : "Undo applied. Your unsaved text is kept.";
        const [flashed, release] = flash({ ...settledUndo, undoNotice: notice }, changedIds);
        // keepDraft: the undo must not replace text typed since the save. That draft's next save meets the 409 conflict path, where the user chooses.
        return finish(flashed, [WaitBeforeUndoNoticeClear.make(), ...release, ...loadBundle("keepDraft")]);
      },
      FailedUndoSave: ({ path: undone }) => (current(undone) && model.undoing ? $.evolve({ lastPatch: null, undoing: false }) : model),
      CompletedWaitBeforeUndoNoticeClear: () => $.evolve({ undoNotice: null }),
      ReleasedHighlights: ({ ids }) => $.evolve({ highlights: (state) => releaseHighlights(state, ids) }),

      RequestedLabMode: ({ mode }) => changeMode(mode),
      PressedEscape: () => {
        if (modeOf(model) !== "annotate") return model;
        // A pinned target closes first; the next Escape leaves AI mode.
        if (model.selection !== null) return $.evolve({ selection: null });
        return changeMode("edit");
      },

      ReceivedDocsEvent: ({ path: changed, changedIds }) => {
        const openPath = path;
        // A CLEAN editor applies remote changes silently; while dirty or saving
        // the page never swaps the doc under the draft.
        const canRefresh = modeOf(model) !== "edit" || model.saveState === "saved";
        const lab = labEnabled && (changed === openPath || changed === "") ? [...listProposals(), ...listChangesets()] : [];
        if (changed === openPath || changed === "") {
          // keepDraft: body edits can start between this check and the reply.
          const [flashed, release] = flash(model, changedIds);
          return finish(flashed, [...(canRefresh ? loadBundle("keepDraft") : []), ...release, ...lab]);
        }
        const doc = model.bundle?.doc;
        if (!doc) return model;
        const embeddingIds = canvasBlockIdsForSrc(doc, openPath, changed);
        if (embeddingIds.length === 0) return model;
        // A canvas sidecar embedded in the open doc changed: remount the content
        // so the embeds refetch, and flash the embedding blocks.
        const [flashed, release] = flash(
          canRefresh ? { ...model, canvasEpoch: model.canvasEpoch + 1 } : model,
          [...changedIds, ...embeddingIds],
        );
        return finish(flashed, release);
      },

      RequestedSurfaceSelection: ({ selection }) => finish({ ...model, selection }),
      RequestedClearSurfaceSelection: () => $.evolve({ selection: null }),
      RequestedCancelComposer: () => $.evolve({ selection: null }),
      SelectedRunCanvasObject: ({ canvasSrc, objectId }) =>
        $.evolve({ selection: { kind: "canvas-object", canvasSrc, objectId, label: `Canvas object ${objectId}` } }),

      RequestedSubmitComposer: ({ body }) => {
        const selection = model.selection;
        if (selection === null || model.openPath === null) return model;
        const requestTarget = selectionToDocEditTarget(selection);
        if (requestTarget === null) {
          // Canvas-object requests stay plain annotations: the request projection excludes them.
          return $.run(AddCanvasAnnotation.make({
            path: model.openPath,
            target: selectionToTarget(selection),
            body,
            expectedHash: model.annotationsHash,
          }));
        }
        return fileRequest(
          requestTarget.kind === "text-range"
            ? { kind: "text-range", blockId: requestTarget.blockId, start: requestTarget.start, end: requestTarget.end, quote: requestTarget.quote }
            : { kind: "block", blockId: requestTarget.kind === "block" ? requestTarget.blockId : (model.bundle?.doc.root ?? "") },
          body,
          "composer",
        );
      },
      SucceededAddCanvasAnnotation: ({ path: filed, annotations, hash }) =>
        current(filed) ? finish({ ...model, annotations, annotationsHash: hash, paneError: null, selection: null }) : model,
      // Refresh so a retry runs against the current hash; the composer shows the failure.
      FailedAddCanvasAnnotation: ({ path: filed, message: text }) =>
        current(filed) ? finish({ ...model, paneError: text }, loadBundle("refresh")) : model,
      SucceededFileRequest: ({ path: filed, source }) =>
        current(filed)
          ? finish(source === "composer" ? { ...model, paneError: null, selection: null } : model, refreshLab())
          : model,
      FailedFileRequest: ({ path: filed, message: text }) =>
        current(filed) ? finish({ ...model, paneError: text }, refreshLab()) : model,
      RequestedFileGlobalNote: ({ body }) => {
        const root = model.bundle?.doc.root;
        if (!root) return $.evolve({ paneError: "Cannot file a document-level request without a loaded document." });
        return fileRequest({ kind: "block", blockId: root }, body, "dock");
      },

      RequestedAcceptProposal: ({ alias, transactionId }) => {
        const staged = session().staged.find((proposal) => proposal.transactionId === transactionId);
        if (!staged || model.visit === null || model.openPath === null) return model;
        return $.run(AcceptProposal.make({
          path: model.openPath,
          alias,
          transactionId: staged.transactionId,
          expectedHash: model.proposalsHash,
          visit: model.visit,
        }));
      },
      SucceededAcceptProposal: ({ path: accepted, alias, proposals, proposalsHash, doc, docHash, patchId }) =>
        current(accepted)
          ? finish(
            {
              ...model,
              proposals,
              proposalsHash,
              undoable: { alias, patchId },
              requestErrors: clearAliasError(alias),
              bundle: { doc, hash: docHash },
            },
            refreshLab(),
          )
          : model,
      FailedAcceptProposal: ({ path: accepted, alias, message: text, stale }) => {
        if (!current(accepted)) return model;
        if (stale) return finish(setAliasError(alias, "Proposal is stale — the document changed underneath it."), listProposals());
        return finish(setAliasError(alias, text));
      },
      RequestedRejectProposal: ({ alias, transactionId }) => {
        if (model.openPath === null) return model;
        const staged = transactionId
          ? session().staged.find((proposal) => proposal.transactionId === transactionId)
          : session().staged.find((proposal) => proposal.alias === alias);
        const proposalId = transactionId ?? staged?.transactionId ?? rawProposalFor(alias, staged?.transactionId)?.id;
        if (!proposalId) return model;
        return $.run(RejectProposal.make({ path: model.openPath, alias, proposalId }));
      },
      SucceededRejectProposal: ({ path: rejected, alias, proposals, proposalsHash }) =>
        current(rejected)
          ? finish(
            { ...model, proposals: withStale(proposals, model.bundle?.hash), proposalsHash, requestErrors: clearAliasError(alias) },
            refreshLab(),
          )
          : model,
      FailedRejectProposal: ({ path: rejected, alias, message: text }) => (current(rejected) ? finish(setAliasError(alias, text)) : model),
      RequestedRejectProposalWithFeedback: ({ alias, note, transactionId }) => {
        if (model.openPath === null) return model;
        const request = session().requests.find((row) => row.alias === alias);
        if (!request?.annotationId) return finish(setAliasError(alias, `Request ${alias} has no annotation.`));
        const staged = session().staged.find((proposal) => proposal.alias === alias);
        const proposalId = transactionId || staged?.transactionId || rawProposalFor(alias, staged?.transactionId)?.id;
        if (!proposalId) return model;
        return $.run(RejectWithFeedback.make({
          path: model.openPath,
          alias,
          proposalId,
          annotationId: request.annotationId,
          note,
          annotationsHash: model.annotationsHash,
        }));
      },
      SucceededRejectWithFeedback: ({ path: rejected, alias, proposals, proposalsHash }) =>
        current(rejected)
          ? finish(
            { ...model, proposals: withStale(proposals, model.bundle?.hash), proposalsHash, requestErrors: clearAliasError(alias) },
            refreshLab(),
          )
          : model,
      FailedRejectWithFeedback: ({ path: rejected, alias, message: text }) => (current(rejected) ? finish(setAliasError(alias, text)) : model),

      RequestedUndoRequest: ({ alias }) => {
        if (model.undoable === null || model.undoable.alias !== alias || model.openPath === null) return model;
        return $.run(UndoAccept.make({ path: model.openPath, alias, patchId: model.undoable.patchId }));
      },
      CompletedUndoAccept: ({ path: undone, alias, result }) => {
        if (!current(undone)) return model;
        if (!result.ok) {
          return finish(
            { ...setAliasError(alias, result.detail), undoable: result.alreadyUndone ? null : model.undoable },
            refreshLab(),
          );
        }
        return finish({ ...model, undoable: null, requestErrors: clearAliasError(alias) }, refreshLab());
      },
      FailedUndoAccept: ({ path: undone, alias, message: text }) => (current(undone) ? finish(setAliasError(alias, text)) : model),

      RequestedReply: ({ alias, body }) => {
        const request = session().requests.find((row) => row.alias === alias);
        if (model.openPath === null) return model;
        if (!request?.annotationId) return finish(setAliasError(alias, `Request ${alias} has no annotation.`));
        return $.run(ReplyToRequest.make({
          path: model.openPath,
          alias,
          annotationId: request.annotationId,
          body,
          annotationsHash: model.annotationsHash,
        }));
      },
      SucceededReplyToRequest: ({ path: replied }) => (current(replied) ? finish(model, refreshLab()) : model),
      FailedReplyToRequest: ({ path: replied, alias, message: text }) =>
        current(replied) ? finish(setAliasError(alias, text), refreshLab()) : model,

      RequestedDismissRequest: ({ requestId }) => {
        const request = session().requests.find((row) => row.id === requestId);
        if (!request?.annotationId || model.openPath === null) return model;
        return $.run(DismissRequest.make({ path: model.openPath, alias: request.alias, annotationId: request.annotationId }));
      },
      SucceededDismissRequest: ({ path: dismissed, alias }) =>
        current(dismissed) ? finish({ ...model, requestErrors: clearAliasError(alias) }, refreshLab()) : model,
      FailedDismissRequest: ({ path: dismissed, alias, message: text }) => (current(dismissed) ? finish(setAliasError(alias, text)) : model),

      RequestedFocusLabTarget: ({ target }) => {
        if (target.kind === "doc") return $.run(ScrollPageToTop.make());
        const [flashed, release] = flash(model, [target.blockId]);
        return finish(flashed, [ScrollTargetIntoView.make({ blockId: target.blockId }), ...release]);
      },
      ChangedLabPanelWidth: ({ width }) => $.evolve({ labPanelWidth: width }),

      SucceededListProposals: ({ path: listed, proposals, hash }) =>
        current(listed) ? finish({ ...model, proposals, proposalsHash: hash, proposalsError: null }) : model,
      FailedListProposals: ({ path: listed, message: text }) => (current(listed) ? $.evolve({ proposalsError: text }) : model),
      SucceededListChangesets: ({ path: listed, changesets }) => {
        if (!current(listed)) return model;
        // A change-set action is busy until the list after it lands.
        let busy = model.changesetBusy;
        for (const id of model.changesetSettling) busy = withoutKey(busy, id);
        return $.evolve({ changesets, changesetBusy: busy, changesetSettling: [] });
      },
      FailedListChangesets: ({ path: listed, message: text }) => {
        if (!current(listed)) return model;
        let busy = model.changesetBusy;
        for (const id of model.changesetSettling) busy = withoutKey(busy, id);
        return $.evolve({
          changesetErrors: (errors) => ({ ...errors, _list: text }),
          changesetBusy: busy,
          changesetSettling: [],
        });
      },
      ClickedAcceptChangeset: ({ id }) => runChangeset(id, "accepting", "accept"),
      ClickedRejectChangeset: ({ id }) => runChangeset(id, "rejecting", "reject"),
      ClickedUndoChangeset: ({ id }) => runChangeset(id, "undoing", "undo"),
      ClickedChangesetDoc: ({ docPath }) => $.run(OpenChangesetDoc.make({ docPath })),
      SucceededChangesetAction: ({ path: acted, id }) =>
        current(acted)
          ? finish({ ...model, changesetSettling: [...model.changesetSettling, id] }, [...listProposals(), ...listChangesets(), ...loadBundle("refresh")])
          : model,
      FailedChangesetAction: ({ path: acted, id, message: text }) =>
        current(acted)
          ? $.evolve({ changesetErrors: (errors) => ({ ...errors, [id]: text }), changesetBusy: (busy) => withoutKey(busy, id) })
          : model,
    });
  },
  subscriptions: ({ model, props }) => [
    Subscription.make("page-visit", props.path, visitOf),
    !props.isStatic && Subscription.make("docs-events", docsEvents),
    // The surface owns Escape while a target is pinned and cancels it; an IME composition owns its own,
    // and so does the Style inspector. Escape elsewhere closes the composer, then leaves AI mode.
    modeOf(model) === "annotate" &&
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, composing, defaultPrevented }) => (key === "Escape" && !composing && !defaultPrevented && !viewerOwnsEscape() ? Msg.PressedEscape() : undefined),
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const props = h.props;
    const { path, isStatic, sidePeekOpen } = props;
    const mode = modeOf(model);
    const labPanelVisible = !isStatic && !sidePeekOpen && !model.labPanelHidden;
    // Centered only while the right side is free: an open lab panel or side peek needs the left-anchored layout.
    const centered = props.alignment === "centered" && !labPanelVisible && !sidePeekOpen;
    const doc = model.bundle?.doc ?? null;
    const title = docPageTitle(doc?.title, path);
    const session = docLabSession({ annotations: model.annotations, proposals: model.proposals, doc });
    const annotateActive = !isStatic && mode === "annotate";

    const flowMessages: FlowMessages<DocPageMessage> = {
      selectCanvasObject: ({ canvasSrc, objectId }) => Msg.SelectedRunCanvasObject({ canvasSrc, objectId }),
      submitComposer: (body) => Msg.RequestedSubmitComposer({ body }),
      cancelComposer: Msg.RequestedCancelComposer(),
      accept: (alias, transactionId) => Msg.RequestedAcceptProposal({ alias, transactionId }),
      reject: (alias, transactionId) => Msg.RequestedRejectProposal({ alias, transactionId }),
      rejectWithFeedback: (alias, note, transactionId) => Msg.RequestedRejectProposalWithFeedback({ alias, note, transactionId }),
      reply: (alias, body) => Msg.RequestedReply({ alias, body }),
      rejectStale: (alias, proposalId) => Msg.RequestedRejectProposal({ alias, transactionId: proposalId }),
    };

    const body = (page: DocDocument) => {
      if (isStatic) {
        // Static-export degradation: no write routes, so no editor, only the read-only renderer.
        return h.div.key("static").class(DOC_SURFACE_TYPOGRAPHY_CLASSES).children(
          DocBlockRenderer(h, {
            key: "static-renderer",
            props: { document: page, projectId: "local", documentPath: `docs/${path}`, bundlePath: path, host: staticRendererHost(path, props.colorScheme) },
          }),
        );
      }
      if (mode === "edit") {
        if (model.visit === null) return null;
        return h.div.key("edit").class(DOC_SURFACE_TYPOGRAPHY_CLASSES).children(
          DocEditor(h, {
            // Keyed by path, so navigating away UNMOUNTS this instance while its host still
            // belongs to the old visit: the unmount flush saves the doc it was editing.
            key: path,
            props: {
              document: page,
              projectId: "local",
              documentPath: path,
              autoSave: true,
              autoSaveDelayMs: props.autoSaveDelayMs ?? null,
              changedBlockIds: highlightSet(model.highlights),
              context: editorContext(path, props.colorScheme),
              client: docsClient,
              host: model.visit.editorHost(props.onEditorReady),
              canReload: true,
            },
            onEmit: {
              SaveStateChanged: ({ state }) => Msg.ChangedEditorSaveState({ state }),
              RequestedReload: () => Msg.RequestedReloadEditor(),
            },
          }),
        );
      }
      // The shared targeting surface: the staged review regions, the waiting threads and the inline composer.
      const { regions, blockIds } = stagedRegionsFor({ doc: page, staged: annotateActive ? session.staged : [] });
      const selection = model.selection;
      let composerTopLevelId: string | null = null;
      if (selection !== null) {
        if (selection.kind === "block" || selection.kind === "text-range") {
          composerTopLevelId = topLevelAncestor(page, selection.blockId);
        } else {
          for (const embeddingId of canvasBlockIdsForSrc(page, path, selection.canvasSrc)) {
            composerTopLevelId = topLevelAncestor(page, embeddingId);
            if (composerTopLevelId) break;
          }
        }
      }
      return AnnotateSurface(h, {
        props: {
          doc: page,
          path,
          stagedBlockIds: blockIds,
          selection,
          resolveToken: `${model.bundle?.hash ?? "none"}:${model.canvasEpoch}`,
          className: cn("relative", DOC_SURFACE_TYPOGRAPHY_CLASSES),
        },
        onEmit: {
          RequestedSelection: ({ selection: next }) => Msg.RequestedSurfaceSelection({ selection: next }),
          RequestedClearSelection: () => Msg.RequestedClearSurfaceSelection(),
        },
        slots: {
          children: [
            StaleProposals(h, session.stale, session.requests, flowMessages),
            ...AiDocumentFlow(h, {
              doc: page,
              path,
              host: annotateRendererHost(path, props.colorScheme),
              regions,
              composerTopLevelId,
              selection,
              waiting: waitingRequestsFor({ doc: page, requests: session.requests }),
              session,
              requestErrors: model.requestErrors,
              on: flowMessages,
            }),
          ],
        },
      });
    };

    const content = DocPageContent(h, {
      isLoading: model.isLoading,
      path,
      title,
      titleEpoch: model.titleEpoch,
      error: model.error,
      doc,
      mode,
      canvasEpoch: model.canvasEpoch,
      labPanelVisible,
      labPanelWidth: model.labPanelWidth,
      isStatic,
      sidePeekOpen,
      centered,
      highlightedIds: Object.keys(model.highlights),
      markToken: `${model.bundle?.hash ?? "none"}:${mode}`,
      backlinks: model.backlinks,
      onCommitTitle: (next) => Msg.CommittedTitle({ title: next }),
      body: doc ? body(doc) : null,
      labPanel: doc
        ? DocLab(h, {
          hidden: model.labPanelHidden,
          doc,
          openDocPath: path,
          session,
          undoableAlias: model.undoable?.alias,
          changesets: changesetsForDoc({ changesets: model.changesets, path }),
          changesetBusy: model.changesetBusy,
          changesetErrors: model.changesetErrors,
          requestErrors: model.requestErrors,
          proposalsError: model.proposalsError,
          annotationsError: model.paneError,
          on: {
            focusTarget: (target) => Msg.RequestedFocusLabTarget({ target }),
            fileGlobal: (note) => Msg.RequestedFileGlobalNote({ body: note }),
            reply: (alias, reply) => Msg.RequestedReply({ alias, body: reply }),
            dismiss: (requestId) => Msg.RequestedDismissRequest({ requestId }),
            undo: (alias) => Msg.RequestedUndoRequest({ alias }),
            panelWidth: (width) => Msg.ChangedLabPanelWidth({ width }),
            acceptChangeset: (id) => Msg.ClickedAcceptChangeset({ id }),
            rejectChangeset: (id) => Msg.ClickedRejectChangeset({ id }),
            undoChangeset: (id) => Msg.ClickedUndoChangeset({ id }),
            openDoc: (docPath) => Msg.ClickedChangesetDoc({ docPath }),
          },
        })
        : null,
    });

    return Fragment(h, {
      slots: {
        children: [
          // The page actions live in the shell topbar, outside the page transition.
          !isStatic && props.topbarActionsTarget
            ? PageActionsPortal(h, {
              target: props.topbarActionsTarget,
              actions: {
                mode,
                saveState: model.saveState,
                undoNotice: model.undoNotice,
                canUndo: model.lastPatch !== null,
                isUndoing: model.undoing,
                labPanelHidden: model.labPanelHidden,
                sidePeekOpen,
                labPanelVisible,
              },
              onEvent: (event) =>
                event._tag === "RequestedUndo" ? Msg.RequestedUndoLastSave() : Msg.RequestedLabMode({ mode: event.mode }),
            })
            : null,
          PageTransition(h, {
            props: { pageKey: path, ready: !model.isLoading && model.loadedPath === path, className: "flex h-full min-h-0 flex-col" },
            slots: { children: [content] },
          }),
        ],
      },
    });
  },
});

/** Releases a flash's ids after its window. */
const releaseAfter = (ids: ReadonlyArray<string>) =>
  WaitBeforeHighlightRelease.make({ ids, millis: HIGHLIGHT_MILLIS }).pipe(Command.map((released) => Msg.ReleasedHighlights({ ids: released })));

/** The doc page with its Commands and the docs server's change events. */
export const DocPage = DocPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(
    DocsChangeEvents.layer,
    LoadBundle.layer,
    LoadBacklinks.layer,
    UndoSave.layer,
    SaveTitle.layer,
    AddCanvasAnnotation.layer,
    FileRequest.layer,
    ListProposals.layer,
    ListChangesets.layer,
    AcceptProposal.layer,
    RejectProposal.layer,
    RejectWithFeedback.layer,
    UndoAccept.layer,
    ReplyToRequest.layer,
    DismissRequest.layer,
    RunChangesetAction.layer,
  )),
);
