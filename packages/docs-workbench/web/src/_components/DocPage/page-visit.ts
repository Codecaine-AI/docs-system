import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import type { DocBlockSaveResult } from "../../../../../docs-viewer/src/render/doc-block-view";
import type { DocEditorHost } from "../../../../../docs-viewer/src/editor/doc-editor-session";
import { commitPendingText } from "../../../../../docs-viewer/src/editor/views/effect-ui-node-view";
import { ApiError, applyDocOps, uploadVideoAsset } from "../../data/api";
import { docSaveApiErrorMessage } from "./utils";

/** How long a save waits for the first page load to set the page hash. */
const HASH_WAIT_MS = 10_000;

/** A save the server accepted while its page was still the open one. */
export type SavedOps = {
  readonly path: string;
  readonly doc: DocDocument;
  readonly hash: string;
  readonly patchId: string;
  readonly changedIds: ReadonlyArray<string>;
};

/**
 * One visit of a page: from the moment DocPage opens a path until it opens
 * another or unmounts. It holds the save precondition hash and is the
 * editor's save route (`DocEditorHost.applyOps`).
 *
 * The hash is deliberately per visit and outside the page's Model: when the
 * user navigates away with pending edits, the outgoing editor's flush runs
 * after the next path has opened, and its `/api/ops` call must still carry
 * the old page's hash. An unconditioned save could silently clobber remote
 * changes. A save that lands after the visit closed changes nothing on the
 * page: the save itself still landed on the server.
 */
export class DocPageVisit {
  /** The hash every page write carries. Undefined until the first load sets it. */
  expectedHash: string | undefined = undefined;
  private open = true;
  /** The live editor's flush: null once the editor is gone. */
  private readonly flushRef: { current: (() => Promise<void>) | null } = { current: null };
  /** The newest body save: it settles after every save sent before it. */
  private bodySaves: Promise<unknown> = Promise.resolve();
  private editor: Parameters<NonNullable<DocEditorHost["onEditorReady"]>>[0] | null = null;
  private host: { readonly onEditorReady: DocEditorHost["onEditorReady"]; readonly host: DocEditorHost } | null = null;

  constructor(
    readonly path: string,
    private readonly report: (saved: SavedOps) => void,
  ) {}

  /** The visit is over: later save results no longer reach the page. */
  close(): void {
    this.open = false;
  }

  // Stays async: awaits the editor's Promise flush and the saves it sent.
  /** Resolves once the editor's pending edits have saved, also when the editor is already gone. */
  async bodySettled(): Promise<void> {
    // A flush that throws sent no save; the write that waits here must still go on and report.
    await this.flushRef.current?.().catch(() => {});
    // An editor that ended during a save sends its last batch once that save returns.
    for (let settled; settled !== this.bodySaves;) {
      settled = this.bodySaves;
      await settled;
      await new Promise((resolve) => setTimeout(resolve));
    }
  }

  // Stays async: it waits one turn, in which the editor's report reaches the page.
  /** Moves text that a table cell or an outline line still holds back into the page, so the page hears of it as unsaved. */
  async commitPendingText(): Promise<void> {
    if (!this.editor || this.editor.isDestroyed) return;
    commitPendingText(this.editor);
    await new Promise((resolve) => setTimeout(resolve));
  }

  /** The editor's save route. */
  readonly applyOps = (ops: DocOp[]): Promise<DocBlockSaveResult> => {
    const save = this.saveOps(ops);
    // Only the timing is kept: a chain of results would hold every saved doc for the whole visit.
    this.bodySaves = Promise.all([this.bodySaves, save]).then(() => undefined);
    return save;
  };

  // Stays async: the DocEditorHost contract is a Promise, which the editor's save session awaits.
  /** Saves an op batch through `/api/ops` with the visit's hash as precondition. */
  private readonly saveOps = async (ops: DocOp[]): Promise<DocBlockSaveResult> => {
    try {
      // Every page write carries the hash it read. A save never goes out without one.
      const expectedHash = await this.waitForHash();
      if (expectedHash === undefined) {
        return { ok: false, stale: false, message: "The page has not loaded yet. Your edits are kept." };
      }
      const response = await applyDocOps(this.path, ops, expectedHash);
      // The visit's own save moved the page to this hash. A closed visit needs
      // it too: the outgoing editor can still flush edits typed during the save.
      this.expectedHash = response.hash;
      // A late response from an unmount flush must not clobber the state
      // (bundle, undo ledger) of a doc the page has since navigated to.
      if (this.open) {
        this.report({
          path: this.path,
          doc: response.doc,
          hash: response.hash,
          patchId: response.patch_id,
          changedIds: ops.map((op) => ("blockId" in op ? op.blockId : undefined)).filter((id): id is string => !!id),
        });
      }
      // Returning the server doc lets DocEditor advance its diff baseline to
      // exactly the backend state AND (the same object the page passes back
      // as the `document` prop) skip the cursor-resetting reseed.
      return response.normalization
        ? { ok: true, doc: response.doc, normalization: response.normalization }
        : { ok: true, doc: response.doc };
    } catch (saveError) {
      // 409: the page changed after the read. 428: the server needs a hash.
      // Both keep the draft and pause auto-save until the user reloads.
      if (saveError instanceof ApiError && (saveError.status === 409 || saveError.status === 428)) {
        return { ok: false, stale: true, message: "Document changed elsewhere." };
      }
      if (saveError instanceof ApiError && saveError.status === 423) {
        return { ok: false, stale: false, message: "Another session holds the draft lock for this document." };
      }
      return {
        ok: false,
        stale: false,
        message:
          saveError instanceof ApiError
            ? docSaveApiErrorMessage(saveError)
            : saveError instanceof Error
              ? saveError.message
              : "Failed to save document.",
      };
    }
  };

  // Stays async: the editor's upload seam is a Promise.
  /** Uploads a video dropped onto the editor into this bundle's assets/videos/, and returns the bundle-relative src. */
  readonly uploadAsset = async (file: File): Promise<{ src: string }> => {
    const response = await uploadVideoAsset(this.path, file);
    return { src: response.src };
  };

  /**
   * The editor's host for this visit: one object while `onEditorReady` stays,
   * because the editor compares its host by identity.
   */
  editorHost(onEditorReady: DocEditorHost["onEditorReady"]): DocEditorHost {
    if (this.host === null || this.host.onEditorReady !== onEditorReady) {
      this.host = {
        onEditorReady,
        host: {
          applyOps: this.applyOps,
          uploadAsset: this.uploadAsset,
          flushRef: this.flushRef,
          onEditorReady: (editor) => {
            this.editor = editor;
            onEditorReady?.(editor);
          },
        },
      };
    }
    return this.host.host;
  }

  /** Resolves the hash once the first page load has set it, or undefined after the wait. */
  private async waitForHash(): Promise<string | undefined> {
    const deadline = Date.now() + HASH_WAIT_MS;
    while (this.expectedHash === undefined && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return this.expectedHash;
  }
}
