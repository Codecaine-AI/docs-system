import { serializeDocDocument, validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { docsFs, isDocsPathRefusal } from "@codecaine-ai/docs-index/safe-path";

import { indexDocSourceBestEffort } from "./backlinks-cache";
import { loadDocBundle } from "./bundle";
import { createContentHash } from "./content-hash";
import {
  isDocHistoryWriteError,
  listDocVersions,
  readDocVersionBytes,
  recordDocVersion,
  sha256Hex,
  type DocVersion,
} from "./doc-history";
import { PAGE_HASH_REQUIRED, pageHashRequired } from "./doc-ops";
import { draftLockStore } from "./draft-locks";
import { withPathLock } from "./path-mutex";

// TODO(port:S-STRUCT) DocVersionView stays a TypeScript type: it intersects `Omit<DocVersion, "ops">`, which is not a struct of this file.
/** One version as the history tools list it: its number (1 is the oldest), and whether the live page has its bytes. */
export type DocVersionView = Omit<DocVersion, "ops"> & { version: number; opCount: number | null; live: boolean };

// TODO(port:S-ALIAS) ListDocHistoryResult stays a TypeScript type: it uses DocVersionView, which stays a TypeScript type.
export type ListDocHistoryResult =
  | { ok: true; path: string; liveHash: string | null; versions: DocVersionView[] }
  | { ok: false; status: number; detail: string };

// TODO(port:A-FN): listDocHistory: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** The versions of one page, newest first. A page with no history yet answers an empty list. */
export async function listDocHistory(docsRoot: string, path: string): Promise<ListDocHistoryResult> {
  const loaded = await loadDocBundle(docsRoot, path);
  if ("error" in loaded) return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
  const liveHash = sha256Hex(loaded.rawBytes);
  let versions: DocVersion[];
  try {
    versions = await listDocVersions(docsRoot, loaded.bundlePath);
  } catch (error) {
    return { ok: false, status: 500, detail: `The page history cannot be read: ${error instanceof Error ? error.message : String(error)}` };
  }
  const views = versions.map(({ ops, ...version }, index): DocVersionView => ({
    ...version,
    version: index + 1,
    opCount: ops === null ? null : ops.length,
    live: false,
  }));
  // Only the newest version with the live bytes is the live one.
  for (let index = views.length - 1; index >= 0; index -= 1) {
    if (views[index]!.hash !== liveHash) continue;
    views[index]!.live = true;
    break;
  }
  return { ok: true, path: loaded.bundlePath, liveHash, versions: views.reverse() };
}

// TODO(port:S-ALIAS) RestoreDocVersionResult stays a TypeScript type: it uses the imported type DocVersion.
export type RestoreDocVersionResult =
  | { ok: true; path: string; hash: string; version: DocVersion; restoredFrom: string }
  | { ok: false; status: number; detail: string; current_hash?: string; expected_hash?: string };

// TODO(port:A-FN): restoreDocVersion: it returns `withPathLock(jsonAbs, async (): Promise<Resto...`, which may be a Promise
/**
 * Restores a page to the bytes of one of its versions, as a NEW version with
 * writer `restore`. Every older version stays. `expectedHash` is the page hash
 * docs_read reports (409 when stale).
 */
export async function restoreDocVersion(
  docsRoot: string,
  path: string,
  versionHash: string,
  expectedHash?: string,
  sessionId?: string,
): Promise<RestoreDocVersionResult> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, path);
  if (!jsonAbs) return { ok: false, status: 400, detail: `Invalid docs path: ${path}` };
  // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return withPathLock(jsonAbs, async (): Promise<RestoreDocVersionResult> => {
    const loaded = await loadDocBundle(docsRoot, path);
    if ("error" in loaded) return { ok: false, status: loaded.error.status, detail: loaded.error.detail };
    if (!expectedHash && pageHashRequired()) return { ok: false, status: 428, detail: PAGE_HASH_REQUIRED, current_hash: loaded.docHash };
    if (expectedHash && expectedHash !== loaded.docHash) {
      return { ok: false, status: 409, detail: "Doc bundle is stale; reload before restoring a version.", current_hash: loaded.docHash, expected_hash: expectedHash };
    }
    const locked = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: loaded.bundlePath }, sessionId);
    if (locked.blocked) return { ok: false, status: 423, detail: "Draft in progress — another session is editing this file." };
    const known = (await listDocVersions(docsRoot, loaded.bundlePath).catch(() => [] as DocVersion[])).some((version) => version.hash === versionHash);
    if (!known) return { ok: false, status: 404, detail: `No version ${versionHash} in the history of ${loaded.bundlePath || "the root page"}.` };
    const bytes = await readDocVersionBytes(docsRoot, versionHash);
    if (!bytes) return { ok: false, status: 404, detail: `The stored bytes of version ${versionHash} are missing.` };
    let parsed: unknown;
    try {
      parsed = JSON.parse(bytes.toString("utf8"));
    } catch {
      return { ok: false, status: 422, detail: `Version ${versionHash} is not valid JSON; it cannot be restored.` };
    }
    const validated = validateDocDocument(parsed);
    if (!validated.ok) return { ok: false, status: 422, detail: `Version ${versionHash} is not a valid document; it cannot be restored.` };

    let version: DocVersion;
    try {
      version = await recordDocVersion(docsRoot, loaded.bundlePath, bytes, { writer: "restore", ops: null, previous: loaded.rawBytes });
    } catch (error) {
      if (isDocHistoryWriteError(error)) return { ok: false, status: error.status, detail: error.message };
      throw error;
    }
    try {
      await docsFs(docsRoot).atomicWrite(loaded.jsonAbs, bytes);
    } catch (error) {
      if (isDocsPathRefusal(error)) return { ok: false, status: error.status, detail: error.message };
      throw error;
    }
    void indexDocSourceBestEffort(docsRoot, `${loaded.bundlePath}/doc.json`, validated.document);
    return {
      ok: true,
      path: loaded.bundlePath,
      hash: createContentHash(serializeDocDocument(validated.document)),
      version,
      restoredFrom: versionHash,
    };
  });
}
