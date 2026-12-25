import { relative, sep } from "node:path";

import { serializeDocDocument, validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { docsFs, isDocsPathRefusal } from "@codecaine-ai/docs-index/safe-path";

import { indexDocSourceBestEffort } from "./backlinks-cache";
import { loadDocBundle } from "./bundle";
import { createContentHash } from "./content-hash";
import {
  listDocVersionsEffect,
  readDocVersionBytesEffect,
  recordDocVersionEffect,
  sha256Hex,
  type DocVersion,
} from "./doc-history";
import { PAGE_HASH_REQUIRED, pageHashRequired } from "./doc-ops";
import { draftLockStore } from "./draft-locks";
import { withPathLock } from "./path-mutex";
import { Effect } from "effect";

import { Unanswered, attempt, parseJson, runFacade } from "./changesets/promise-boundary";

// Port note (S-STRUCT): DocVersionView stays a TypeScript type: it intersects `Omit<DocVersion, "ops">`, which is not a struct of this file.
/** One version as the history tools list it: its number (1 is the oldest), and whether the live page has its bytes. */
type DocVersionView = Omit<DocVersion, "ops"> & { version: number; opCount: number | null; live: boolean };

// Port note (S-ALIAS): ListDocHistoryResult stays a TypeScript type: it uses DocVersionView, which stays a TypeScript type.
export type ListDocHistoryResult =
  | { ok: true; path: string; liveHash: string | null; versions: DocVersionView[] }
  | { ok: false; status: number; detail: string };

/** The versions of one page, newest first. A page with no history yet answers an empty list. */
const listDocHistoryEffect = Effect.fn("listDocHistory")(function* (docsRoot: string, path: string) {
  const loaded = yield* attempt(() => loadDocBundle(docsRoot, path));
  if ("error" in loaded) return { ok: false, status: loaded.error.status, detail: loaded.error.detail } satisfies ListDocHistoryResult;
  const liveHash = sha256Hex(loaded.rawBytes);
  const read = yield* listDocVersionsEffect(docsRoot, loaded.bundlePath).pipe(
    Effect.map((versions) => ({ ok: true as const, versions })),
    Effect.catch((error) => Effect.succeed({ ok: false as const, detail: error.message })),
  );
  if (!read.ok) return { ok: false, status: 500, detail: `The page history cannot be read: ${read.detail}` } satisfies ListDocHistoryResult;
  const views = read.versions.map(({ ops, ...version }, index): DocVersionView => ({
    ...version,
    version: index + 1,
    opCount: ops === null ? null : ops.length,
    live: false,
  }));
  // Only the newest version with the live bytes is the live one.
  for (let index = views.length - 1; index >= 0; index -= 1) {
    const view = views[index];
    if (view === undefined || view.hash !== liveHash) continue;
    view.live = true;
    break;
  }
  return { ok: true, path: loaded.bundlePath, liveHash, versions: views.reverse() } satisfies ListDocHistoryResult;
});

/** The versions of one page, newest first. A page with no history yet answers an empty list. */
export async function listDocHistory(docsRoot: string, path: string): Promise<ListDocHistoryResult> {
  return runFacade(listDocHistoryEffect(docsRoot, path));
}

// Port note (S-ALIAS): RestoreDocVersionResult stays a TypeScript type: it uses the imported type DocVersion.
export type RestoreDocVersionResult =
  | { ok: true; path: string; hash: string; version: DocVersion; restoredFrom: string }
  | { ok: false; status: number; detail: string; current_hash?: string; expected_hash?: string };

/** The locked part of restoreDocVersion: every check and both writes run inside the page lock. */
const restoreDocVersionLocked = Effect.fn("restoreDocVersion")(function* (
  docsRoot: string,
  path: string,
  versionHash: string,
  expectedHash: string | undefined,
  sessionId: string | undefined,
) {
  const loaded = yield* attempt(() => loadDocBundle(docsRoot, path));
  if ("error" in loaded) return { ok: false, status: loaded.error.status, detail: loaded.error.detail } satisfies RestoreDocVersionResult;
  if (!expectedHash && pageHashRequired()) return { ok: false, status: 428, detail: PAGE_HASH_REQUIRED, current_hash: loaded.docHash } satisfies RestoreDocVersionResult;
  if (expectedHash && expectedHash !== loaded.docHash) {
    return { ok: false, status: 409, detail: "Doc bundle is stale; reload before restoring a version.", current_hash: loaded.docHash, expected_hash: expectedHash } satisfies RestoreDocVersionResult;
  }
  const locked = draftLockStore.forRoot(docsRoot).checkForMutation({ kind: "doc", path: loaded.bundlePath }, sessionId);
  if (locked.blocked) return { ok: false, status: 423, detail: "Draft in progress — another session is editing this file." } satisfies RestoreDocVersionResult;
  const versions = yield* listDocVersionsEffect(docsRoot, loaded.bundlePath).pipe(Effect.orElseSucceed((): DocVersion[] => []));
  if (!versions.some((version) => version.hash === versionHash)) {
    return { ok: false, status: 404, detail: `No version ${versionHash} in the history of ${loaded.bundlePath || "the root page"}.` } satisfies RestoreDocVersionResult;
  }
  const bytes = yield* readDocVersionBytesEffect(docsRoot, versionHash).pipe(Effect.mapError((error) => new Unanswered({ cause: error.cause })));
  if (!bytes) return { ok: false, status: 404, detail: `The stored bytes of version ${versionHash} are missing.` } satisfies RestoreDocVersionResult;
  const parsed = parseJson(bytes.toString("utf8"));
  if (!parsed) return { ok: false, status: 422, detail: `Version ${versionHash} is not valid JSON; it cannot be restored.` } satisfies RestoreDocVersionResult;
  const validated = validateDocDocument(parsed.value);
  if (!validated.ok) return { ok: false, status: 422, detail: `Version ${versionHash} is not a valid document; it cannot be restored.` } satisfies RestoreDocVersionResult;

  const recorded = yield* recordDocVersionEffect(docsRoot, loaded.bundlePath, bytes, { writer: "restore", ops: null, previous: loaded.rawBytes }).pipe(
    Effect.map((version) => ({ ok: true as const, version })),
    Effect.catchTag("DocHistoryWriteError", (error) => Effect.succeed({ ok: false as const, status: error.status, detail: error.message })),
  );
  if (!recorded.ok) return recorded satisfies RestoreDocVersionResult;
  const written = yield* attempt(() => docsFs(docsRoot).atomicWrite(loaded.jsonAbs, bytes)).pipe(
    Effect.map(() => null),
    Effect.catchTag("Unanswered", (error) =>
      isDocsPathRefusal(error.cause)
        ? Effect.succeed({ ok: false as const, status: error.cause.status, detail: error.cause.message })
        : Effect.fail(error)),
  );
  if (written) return written satisfies RestoreDocVersionResult;
  yield* Effect.sync(() => void indexDocSourceBestEffort(docsRoot, relative(docsRoot, loaded.jsonAbs).split(sep).join("/"), validated.document));
  return {
    ok: true,
    path: loaded.bundlePath,
    hash: createContentHash(serializeDocDocument(validated.document)),
    version: recorded.version,
    restoredFrom: versionHash,
  } satisfies RestoreDocVersionResult;
});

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
  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  return withPathLock(jsonAbs, (): Promise<RestoreDocVersionResult> =>
    runFacade(restoreDocVersionLocked(docsRoot, path, versionHash, expectedHash, sessionId)));
}
