// Primitives
export { withPathLock } from "./path-mutex";
export { atomicWriteFile } from "./atomic-write";
export { createContentHash } from "./content-hash";
export {
  DraftLockStore,
  canonicalDraftLockPath,
  draftLockStore,
  type AcquireDraftLockResult,
  type DraftLockInfo,
  type DraftLockKey,
} from "./draft-locks";
export {
  publishDocsChangeEvent,
  subscribeToDocsChangeEvents,
  type DocsChangeEvent,
} from "./docs-events";
export {
  FS_WATCH_ACTOR,
  changeTargetForRelPath,
  watchDocsRoot,
  type DocsFsWatchHandle,
  type WatchDocsRootOptions,
} from "./fs-watch";

// Confinement + tree
export {
  ALLOWED_DOC_EXT,
  ALLOWED_VIDEO_ASSET_EXT,
  MAX_ASSET_BYTES,
  MAX_CANVAS_FILE_BYTES,
  MAX_DOC_FILE_BYTES,
  MAX_VIDEO_ASSET_BYTES,
  inferAssetContentType,
  inferDocsFormat,
  isAllowedAssetRelativePath,
  MAX_SEQUENCE_FILE_BYTES,
  isAllowedCanvasSidecarPath,
  isAllowedDocsFilePath,
  isAllowedSequenceSidecarPath,
  isSafeCanvasMdxId,
  resolveAssetRootRelativePath,
  resolveCanvasSidecarRelativePath,
  resolveCanvasSidecarRootRelativePath,
  resolveSequenceSidecarRelativePath,
  resolveSequenceSidecarRootRelativePath,
  resolveStaticFilePath,
  type DocsFormat,
} from "./confine";
export { collectBundlePaths, walkDocsDir, type DocsTreeNode } from "./docs-tree";
export {
  TREE_MAX_DEPTH,
  TREE_SIBLING_CAP,
  checkTreeHealth,
  parentBundlePath,
  treeHealthForPaths,
  type TreeHealthFinding,
  type TreeHealthReport,
  type TreeHealthRuleId,
} from "./tree-health";

// Theme folders (docs/20-implementation/40-theming)
export {
  GLOBAL_THEME_ID,
  GLOBAL_THEME_NAME,
  docsStateDirectory,
  globalThemesRootFor,
  isValidThemeId,
  listRepoThemes,
  listThemes,
  readRepoTheme,
  resolveGlobalThemesRoot,
  themesRootFor,
  themesRootForId,
  writeRepoTheme,
  type ThemeFilePayload,
  type ThemeListEntry,
} from "./themes";

// Code themes — the central code style (docs-model code-theme)
export {
  DEFAULT_ACTIVE_CODE_THEME_ID,
  codeThemePath,
  codeThemesRootFor,
  isReservedCodeThemeId,
  readActiveCodeTheme,
  writeActiveCodeTheme,
  type ActiveCodeTheme,
  importCodeTheme,
  listCodeThemes,
  parseCodeThemeImportSource,
  readCodeTheme,
  readStoredCodeTheme,
  resolveCodeThemesRoot,
  writeCodeTheme,
  type CodeThemeImportSource,
  type ImportCodeThemeOptions,
  type ImportCodeThemeResult,
} from "./code-themes";
export {
  EDITOR_LABELS,
  editorSettingsPath,
  editorStateDbPath,
  editorUserDir,
  installedEditors,
  loadThemeFile,
  parseJsonc,
  readActiveEditorTheme,
  readEditorColorThemeSetting,
  readStateDbColorTheme,
  type EditorEnvironment,
  type EditorId,
  type EditorThemeSnapshot,
} from "./editor-themes";

// Bundle + annotations primitives
export {
  ANNOTATIONS_SIDECAR_FILENAME,
  EMPTY_ANNOTATIONS_DOCUMENT,
  bundleResponse,
  isValidAnnotationTarget,
  loadDocBundle,
  loadDocProjection,
  normalizeBundlePath,
  readAnnotationsSidecar,
  writeAnnotationsSidecar,
  type DocBundleLoadError,
  type DocBundleLoadResult,
  type DocProjectionResult,
} from "./bundle";

// Doc ops + annotations mutations
export {
  addBundleAnnotation,
  addBundleAnnotationReply,
  applyDocOpsToBundle,
  attachAgentRunToAnnotation,
  getBundleAnnotations,
  resolveBundleAnnotation,
  setBundleAnnotationThread,
  type AddBundleAnnotationInput,
  type AddBundleAnnotationResult,
  type AddBundleAnnotationReplyInput,
  type AddBundleAnnotationReplyResult,
  type ApplyDocOpsResult,
  type AttachAgentRunInput,
  type AttachAgentRunResult,
  type BundleAnnotationsReadResult,
  type ResolveBundleAnnotationResult,
  type SetBundleAnnotationThreadInput,
  type SetBundleAnnotationThreadResult,
} from "./doc-ops";

// Staged doc-op proposals
export {
  PROPOSALS_SIDECAR_FILENAME,
  acceptBundleProposal,
  getBundleProposals,
  rejectBundleProposal,
  stageBundleProposal,
  type AcceptBundleProposalInput,
  type AcceptBundleProposalResult,
  type DocProposal,
  type GetBundleProposalsResult,
  type ListedDocProposal,
  type ProposalsDocument,
  type RejectBundleProposalInput,
  type RejectBundleProposalResult,
  type StageBundleProposalInput,
  type StageBundleProposalResult,
} from "./proposal-ops";

// Multi-document change-sets
export * from "./changesets";

// Assets
export {
  readDocAsset,
  sanitizeAssetFilename,
  uniquifyAssetFilename,
  uploadDocAsset,
  uploadDocVideoAsset,
  type ReadDocAssetResult,
  type UploadDocAssetInput,
  type UploadDocAssetResult,
  type UploadDocVideoAssetResult,
} from "./assets";

// Canvas sidecars (doc-relative + src-rooted) + MDX reference helpers
export {
  appendCanvasReferenceToContent,
  canvasMdxReference,
  canvasSidecarResponse,
  createCanvasSidecar,
  deleteCanvasSidecar,
  insertCanvasReferenceIntoContent,
  listCanvasSidecars,
  loadCanvasSidecarByDocPath,
  loadCanvasSidecarBySrc,
  loadDocsSourceFile,
  removeCanvasReferenceFromContent,
  saveCanvasSidecar,
  saveCanvasSidecarBySrc,
  validateCanvasPayload,
  type CanvasReferenceInsertPosition,
  type CanvasSidecarByDocPathError,
  type CanvasSidecarByDocPathLoadResult,
  type CanvasSidecarBySrcError,
  type CanvasSidecarBySrcLoadResult,
  type CanvasSidecarBySrcWireResponse,
  type CanvasSidecarListEntry,
  type CanvasSidecarWireResponse,
  type CreateCanvasSidecarInput,
  type CreateCanvasSidecarResult,
  type DeleteCanvasSidecarInput,
  type DeleteCanvasSidecarResult,
  type DocsSourceFileLoadError,
  type DocsSourceFileLoadResult,
  type SaveCanvasSidecarBySrcInput,
  type SaveCanvasSidecarBySrcResult,
  type SaveCanvasSidecarInput,
  type SaveCanvasSidecarResult,
} from "./canvas-sidecar";

// Sequence sidecars (doc-relative)
export {
  createSequenceSidecar,
  deleteSequenceSidecar,
  loadSequenceSidecarByDocPath,
  saveSequenceSidecar,
  sequenceSidecarResponse,
  validateSequencePayload,
  type CreateSequenceSidecarInput,
  type CreateSequenceSidecarResult,
  type DeleteSequenceSidecarInput,
  type DeleteSequenceSidecarResult,
  type SaveSequenceSidecarInput,
  type SaveSequenceSidecarResult,
  type SequenceSidecarByDocPathError,
  type SequenceSidecarByDocPathLoadResult,
  type SequenceSidecarWireResponse,
} from "./sequence-sidecar";

// Typed agent tools + undo ledger
export {
  annotation_list,
  annotation_resolve,
  canvas_apply_patch,
  canvas_get,
  changeset_list,
  changeset_stage,
  deleteStoredPatch,
  doc_get,
  doc_update_blocks,
  getStoredPatch,
  merge_docs,
  move_blocks,
  proposal_list,
  proposal_stage,
  recordCanvasPatch,
  recordCompoundPatch,
  recordDocPatch,
  recordSidecarPatch,
  recordSequencePatch,
  recordTreePatch,
  sequence_apply_patch,
  sequence_get,
  split_doc,
  undo_patch,
  type AnnotationListResult,
  type AnnotationResolveResult,
  type CanvasAgentPatchOperation,
  type CanvasApplyPatchResult,
  type CanvasGetResult,
  type ChangeSetListResult,
  type ChangeSetStageResult,
  type DocGetResult,
  type DocUpdateBlocksResult,
  type ProposalListResult,
  type ProposalStageMetadata,
  type ProposalStageResult,
  type SequenceAgentPatchOperation,
  type SequenceApplyPatchResult,
  type SequenceGetResult,
  type StoredPatch,
  type UndoPatchResult,
} from "./agent-tools";

// Undo-ledger counts for /health (not re-exported by ./agent-tools)
export { ledgerStats, MAX_PATCHES_PER_ROOT, patchWasDropped, type LedgerStats } from "./patch-ledger";

// Backlinks cache
export {
  getBacklinksDb,
  indexCanvasSourceBestEffort,
  indexDocSourceBestEffort,
  primeBacklinksDb,
  hasBacklinksDb,
} from "./backlinks-cache";

// Store + routes
export { createDocsStore, type DocsStore } from "./store";
export { createDocsRoutes } from "./routes";
export { textMeasureBackend, textMeasureReady } from "./text-measure";
