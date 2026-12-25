import { createHash } from "node:crypto";

import { docsRootExclude, docsRootPolicyScopes } from "@codecaine-ai/docs-index/paths";
import { canonicalPathKey, realDocsRootPath } from "@codecaine-ai/docs-index/safe-path";

import { subscribeToDocsChangeEvents } from "./docs-events";
import { sliceDocsTree, walkDocsDir, walkScopedDocsDir, type DocsTreeNode } from "./docs-tree";
import { treeEtag } from "./tree-etag";

// Port note (S-ALIAS): TreeSnapshot stays a TypeScript type: it uses the generic type `Readonly<{ /** The whole tree, deep-frozen. A rebuild publishes a new snapshot; this one never changes. */ tree: DocsTreeNode[]; /** sha256 hex of the serialized tree. `GET /api/tree` answers with the ETag `"<revision>"`. */ revision: string; /** When the build finished (`Date.now()`). */ builtAt: number; }>`.
/**
 * The in-memory docs tree index: one immutable snapshot per registered docs
 * root, so `store.tree()` answers without a walk inside the request.
 *
 * A host that owns a root's filesystem watcher registers the root with
 * `treeIndex.watch(root)`. Only a registered root is indexed; `tree()` on any
 * other root walks per call, as it always did. For a registered root the
 * first `tree()` awaits one shared build (single-flight), and every later
 * call returns the current snapshot at once.
 *
 * The index is dirty after any change event on the root's channel (the one
 * `createDocsStore` publishes on), after the effective exclude policy
 * changes (checked on every `tree()` call and at each build start, so a
 * `setDocsRootExclude` with the same globs changes nothing), and after a
 * failed build. One builder runs at a time, after 200 ms without another
 * change; a change that lands during a build starts one more build when it
 * ends. A build walks the whole root and publishes a new snapshot by
 * reference swap, so a reader never sees a half-built tree. When every change
 * since the last build names a page the snapshot already lists, the build walks
 * only those pages first and keeps the snapshot if none of them changed in the
 * tree, which is the case for a text edit. A full walk still follows such
 * builds, at most every 5 minutes, in case a watcher dropped an event. A failed build
 * keeps the last snapshot and retries after 1 s, doubling to 10 s.
 *
 * A mutation made through this process (a store method that moves, creates
 * or deletes a bundle or folder) calls `invalidate(root)` after its write:
 * the index is dirty and a build starts at once, with no quiet window, after
 * the running build if there is one (that walk may have passed the changed
 * folder already). A `tree()` or `snapshot()` call that follows the
 * invalidate waits for that build instead of answering the old snapshot, so
 * a tree read right after a move shows the move, with the watcher's own
 * event for it still to come. A call with no such build pending answers the
 * snapshot at once, as before.
 */

export type TreeSnapshot = Readonly<{
  /** The whole tree, deep-frozen. A rebuild publishes a new snapshot; this one never changes. */
  tree: DocsTreeNode[];
  /** sha256 hex of the serialized tree. `GET /api/tree` answers with the ETag `"<revision>"`. */
  revision: string;
  /** When the build finished (`Date.now()`). */
  builtAt: number;
}>;

export type TreeQuery = Readonly<{
  /** Normalized relative subtree prefix (no leading/trailing slash), or null/undefined for the full tree. */
  root?: string | null;
  /** When true, omit plain markdown files and empty directories without bundles. */
  docsOnly?: boolean;
}>;

export type TreeIndexOptions = {
  /** The walk a build runs (default `walkDocsDir`). Tests count it or make it fail. */
  walk?: (root: string) => Promise<DocsTreeNode[]>;
  /** Scoped subtree walk used on cold cache misses when `query.root` is set (default `walkScopedDocsDir`). */
  walkScoped?: (root: string, prefix: string, docsOnly: boolean) => Promise<DocsTreeNode[]>;
  /** The effective exclude-policy fingerprint (default `excludePolicyFingerprint`). */
  fingerprint?: (root: string) => string;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Quiet time after the last change before a rebuild starts. */
  quietMs?: number;
  /** The first retry delay after a failed build; it doubles up to `retryMaxMs`. */
  retryMinMs?: number;
  retryMaxMs?: number;
  /** The longest time between a build that kept the snapshot and the full walk that confirms it. */
  confirmMs?: number;
};

// Port note (S-ALIAS): TreeIndexState stays a TypeScript type: it uses the generic type `Readonly<{ dirty: boolean; building: boolean; /** A read waits for the build an `invalidate` started. */ waiting: boolean; builds: number; failures: number; snapshot: TreeSnapshot | undefined; }>`.
/** What the index knows about one registered root (for tests and diagnostics). */
type TreeIndexState = Readonly<{
  dirty: boolean;
  building: boolean;
  /** A read waits for the build an `invalidate` or a policy change started. */
  waiting: boolean;
  builds: number;
  failures: number;
  snapshot: TreeSnapshot | undefined;
}>;

export interface TreeIndex {
  /** Registers `root` for indexing. Idempotent. The returned function removes the index. */
  watch(root: string): () => void;
  isWatched(root: string): boolean;
  /** The current tree: the snapshot of a registered root, else one walk. */
  tree(root: string): Promise<DocsTreeNode[]>;
  /** The current tree with its revision. An unregistered root gets a fresh walk and revision. */
  snapshot(root: string): Promise<TreeSnapshot>;
  /**
   * A scoped or filtered tree snapshot (`?root=<prefix>&docsOnly=1`).
   * - When the root is watched and warm, slices the cached full tree in memory (zero disk I/O).
   * - When the root is cold and `query.root` is set, starts a background full build (if watched)
   *   and answers immediately from a scoped walk of `query.root` only.
   */
  snapshotScoped(root: string, query?: TreeQuery): Promise<TreeSnapshot>;
  /**
   * After a mutation made through this process: builds now (after the running
   * build, if any) and makes every `tree()` and `snapshot()` call that follows
   * wait for that build. A no-op on an unregistered root.
   */
  invalidate(root: string): void;
  state(root: string): TreeIndexState | undefined;
}

const TREE_INDEX_QUIET_MS = 200;
const TREE_INDEX_RETRY_MIN_MS = 1_000;
const TREE_INDEX_RETRY_MAX_MS = 10_000;
const TREE_INDEX_CONFIRM_MS = 5 * 60_000;
/** More changed pages than this in one build: walk the whole root. */
const TREE_INDEX_MAX_CHECKED_PAGES = 32;

/** The unquoted sha256 hex of the serialized tree: `treeEtag(tree)` is `"<revision>"`. */
export function treeRevision(tree: readonly DocsTreeNode[]): string {
  return treeEtag(tree).slice(1, -1);
}

/**
 * A stable hash of everything that decides which paths the root excludes:
 * the governing policy scopes (the root's own and every enclosing project's
 * codecaine.docs.json) and the registered globs, which replace the root's own
 * on-disk globs. Throws while the policy is unreadable, as the walk does.
 */
function excludePolicyFingerprint(root: string): string {
  const scopes = docsRootPolicyScopes(root).map((scope) => ({ prefix: scope.prefix, exclude: [...scope.exclude] }));
  const explicit = [...docsRootExclude(root)];
  return createHash("sha256").update(JSON.stringify({ explicit, scopes })).digest("hex");
}

type Entry = {
  key: string;
  /** Live watch registrations on this root. The entry goes when the last one releases. */
  registrations: number;
  snapshot?: TreeSnapshot;
  /** The last fingerprint seen on a call or a build start. An event leaves a policy change for the next read to see. */
  lastFingerprint?: string;
  dirty: boolean;
  /** The paths changed since the last build started, or "all" when only a full walk can answer. */
  changed: Set<string> | "all";
  /** The fingerprint the snapshot was walked under. */
  snapshotFingerprint?: string;
  closed: boolean;
  inflight?: Promise<TreeSnapshot> | undefined;
  /** Set by `invalidate` and by a build under a changed policy: settles once that build ends, either way. */
  awaited?: Promise<void> | undefined;
  quietTimer?: unknown;
  retryTimer?: unknown;
  /** Set after a build that kept the snapshot: starts the full walk that confirms it. */
  confirmTimer?: unknown;
  retryMs: number;
  builds: number;
  failures: number;
  unsubscribe: () => void;
};

function deepFreeze(nodes: DocsTreeNode[]): DocsTreeNode[] {
  for (const node of nodes) {
    if (node.children) deepFreeze(node.children);
    Object.freeze(node);
  }
  return Object.freeze(nodes) as DocsTreeNode[];
}

const defaultSetTimer = (fn: () => void, ms: number): unknown => {
  const handle = setTimeout(fn, ms);
  (handle as { unref?: () => void }).unref?.();
  return handle;
};
const defaultClearTimer = (handle: unknown): void => clearTimeout(handle as ReturnType<typeof setTimeout>);

export function createTreeIndex(options: TreeIndexOptions = {}): TreeIndex {
  const walk = options.walk ?? ((root: string) => walkDocsDir(root));
  const walkScoped =
    options.walkScoped ??
    ((root: string, prefix: string, docsOnly: boolean) => walkScopedDocsDir(root, prefix, { docsOnly }));
  // A page check stands in for a full walk only when both walks agree: a caller that brings its own `walk` must bring `walkScoped` too.
  const checksPages = options.walk === undefined || options.walkScoped !== undefined;
  const fingerprint = options.fingerprint ?? excludePolicyFingerprint;
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? defaultSetTimer;
  const clearTimer = options.clearTimer ?? defaultClearTimer;
  const quietMs = options.quietMs ?? TREE_INDEX_QUIET_MS;
  const retryMinMs = options.retryMinMs ?? TREE_INDEX_RETRY_MIN_MS;
  const retryMaxMs = options.retryMaxMs ?? TREE_INDEX_RETRY_MAX_MS;
  const confirmMs = options.confirmMs ?? TREE_INDEX_CONFIRM_MS;
  const entries = new Map<string, Entry>();

  const clearTimers = (entry: Entry): void => {
    if (entry.quietTimer !== undefined) clearTimer(entry.quietTimer);
    if (entry.retryTimer !== undefined) clearTimer(entry.retryTimer);
    entry.quietTimer = undefined;
    entry.retryTimer = undefined;
  };

  const startBuild = (entry: Entry): void => {
    if (entry.closed || entry.inflight) return;
    void build(entry).catch(() => undefined);
  };

  // Stays async: it reads through the scoped walk; a walk error rejects unchanged and the build retries.
  /**
   * True when a full walk would publish the snapshot again: every changed path is a page the snapshot
   * lists, and a walk of that page's folder gives the same nodes. A new, moved or deleted page, a plain
   * file, a folder and an event with no path all answer false.
   */
  const snapshotStillHolds = async (entry: Entry, changed: Set<string> | "all", current: string): Promise<boolean> => {
    if (!checksPages || !entry.snapshot || changed === "all" || changed.size === 0) return false;
    if (changed.size > TREE_INDEX_MAX_CHECKED_PAGES || entry.snapshotFingerprint !== current) return false;
    for (const path of changed) {
      // The walk never enters an `assets` folder, so nothing below one is in the tree.
      const segments = path.split("/");
      if (segments.includes("assets")) continue;
      // The check of a changed page covers every page below it.
      if (segments.some((_, depth) => depth > 0 && changed.has(segments.slice(0, depth).join("/")))) continue;
      const listed = sliceDocsTree(entry.snapshot.tree, path, false);
      if (listed.length !== 1 || listed[0]!.path !== path || listed[0]!.kind !== "bundle") return false;
      if (JSON.stringify(await walkScoped(entry.key, path, false)) !== JSON.stringify(listed)) return false;
    }
    return true;
  };

  /** Holds the reads that follow until `started` ends, either way. */
  const holdReads = (entry: Entry, started: Promise<unknown>): void => {
    const awaited: Promise<void> = started.then(
      () => undefined,
      () => undefined,
    );
    entry.awaited = awaited;
    void awaited.then(() => {
      if (entry.awaited === awaited) entry.awaited = undefined;
    });
  };

  /** One build at a time. The build captures the fingerprint first, then walks, then publishes. */
  const build = (entry: Entry): Promise<TreeSnapshot> => {
    if (entry.inflight) return entry.inflight;
    clearTimers(entry);
    entry.dirty = false;
    const changed = entry.changed;
    entry.changed = new Set();
    // Stays async: the tree index is Promise-based single-flight state; the walk is the only failure and it rejects unchanged.
    const run = (async (): Promise<TreeSnapshot> => {
      const current = fingerprint(entry.key);
      entry.lastFingerprint = current;
      if (await snapshotStillHolds(entry, changed, current)) {
        if (!entry.closed) {
          entry.confirmTimer ??= setTimer(() => {
            entry.confirmTimer = undefined;
            // Dirty, so a build that runs now is followed by the full walk.
            entry.dirty = true;
            entry.changed = "all";
            startBuild(entry);
          }, confirmMs);
        }
        return entry.snapshot!;
      }
      if (entry.confirmTimer !== undefined) clearTimer(entry.confirmTimer);
      entry.confirmTimer = undefined;
      const tree = deepFreeze(await walk(entry.key));
      entry.snapshotFingerprint = current;
      return Object.freeze({ tree, revision: treeRevision(tree), builtAt: now() });
    })();
    // A failed build: this handler runs before `settled` rejects with the walk's own error, so a caller
    // that sees the rejection sees the retry already scheduled.
    void run.then(undefined, () => {
      entry.inflight = undefined;
      if (entry.closed) return;
      entry.failures += 1;
      entry.dirty = true;
      entry.changed = "all";
      entry.retryTimer = setTimer(() => {
        entry.retryTimer = undefined;
        startBuild(entry);
      }, entry.retryMs);
      entry.retryMs = Math.min(entry.retryMs * 2, retryMaxMs);
    });
    const settled = run.then((snapshot) => {
      entry.inflight = undefined;
      if (entry.closed) return snapshot;
      if (entry.snapshot !== snapshot) entry.builds += 1;
      entry.snapshot = snapshot;
      entry.retryMs = retryMinMs;
      // A change that landed during the build: rebuild once, now.
      if (entry.dirty) startBuild(entry);
      return snapshot;
    });
    entry.inflight = settled;
    // The snapshot was walked under another policy, so it may still list a path this one excludes.
    if (entry.snapshot && entry.snapshotFingerprint !== entry.lastFingerprint) holdReads(entry, settled);
    return settled;
  };

  /** Marks the snapshot stale and builds after `quietMs` without another change. */
  const markDirty = (entry: Entry): void => {
    if (entry.closed) return;
    entry.dirty = true;
    // A running build rebuilds when it ends; a pending retry yields to the sooner quiet timer.
    if (entry.inflight) return;
    if (entry.quietTimer !== undefined) clearTimer(entry.quietTimer);
    entry.quietTimer = setTimer(() => {
      entry.quietTimer = undefined;
      if (entry.dirty) startBuild(entry);
    }, quietMs);
  };

  /** Throws while the policy is unreadable. A changed fingerprint invalidates the index, so the read that saw it waits for the rebuild. */
  const observeFingerprint = (entry: Entry): void => {
    const current = fingerprint(entry.key);
    // A policy change is made through this process (setDocsRootExclude), so the read that sees it waits
    // for the rebuild instead of answering a tree that may still list a path the policy now excludes.
    if (entry.lastFingerprint !== undefined && current !== entry.lastFingerprint) invalidate(entry);
    entry.lastFingerprint = current;
  };

  const onChange = (entry: Entry, path: string): void => {
    if (entry.closed) return;
    if (path === "") entry.changed = "all";
    else if (entry.changed !== "all") entry.changed.add(path);
    try {
      fingerprint(entry.key);
    } catch {
      // The build reads the policy again, fails, and retries. The watcher may have dropped other events meanwhile.
      entry.changed = "all";
    }
    markDirty(entry);
  };

  /**
   * Builds now, or right after the running build (its walk may have passed
   * the changed folder already), and holds the reads that follow until that
   * build ends. A failed build keeps the last snapshot and retries as usual.
   */
  const invalidate = (entry: Entry): void => {
    if (entry.closed) return;
    entry.dirty = true;
    entry.changed = "all";
    const next = (): Promise<unknown> => (entry.closed ? Promise.resolve() : build(entry));
    // When the running build ends, its own handler has started the follow-up build (the entry is dirty); `build` joins it.
    const started = entry.inflight ? entry.inflight.then(next, next) : build(entry);
    holdReads(entry, started);
  };

  // Stays async: it joins the Promise single-flight build; no failure of its own.
  const snapshot = async (root: string): Promise<TreeSnapshot> => {
    const key = canonicalPathKey(root);
    const entry = entries.get(key);
    if (!entry) {
      const tree = await walk(key);
      return Object.freeze({ tree, revision: treeRevision(tree), builtAt: now() });
    }
    observeFingerprint(entry);
    // A read after a mutation made through this process waits for the build that follows it.
    if (entry.awaited) await entry.awaited;
    if (entry.snapshot) return entry.snapshot;
    return build(entry);
  };

  // Stays async: slices a warm snapshot in memory, or runs a targeted scoped walk when cold.
  const snapshotScoped = async (root: string, query: TreeQuery = {}): Promise<TreeSnapshot> => {
    const prefix = query.root ?? null;
    const docsOnly = Boolean(query.docsOnly);
    if (prefix === null && !docsOnly) return snapshot(root);

    const key = canonicalPathKey(root);
    const entry = entries.get(key);
    if (!entry) {
      const tree = prefix !== null
        ? await walkScoped(key, prefix, docsOnly)
        : sliceDocsTree(await walk(key), null, true);
      return Object.freeze({ tree, revision: treeRevision(tree), builtAt: now() });
    }
    observeFingerprint(entry);
    if (entry.awaited) await entry.awaited;
    if (entry.snapshot) {
      const sliced = sliceDocsTree(entry.snapshot.tree, prefix, docsOnly);
      return Object.freeze({ tree: sliced, revision: treeRevision(sliced), builtAt: entry.snapshot.builtAt });
    }
    if (prefix !== null) {
      // Cold watched root with a scoped prefix: warm the full tree in the background and walk only `prefix` now.
      startBuild(entry);
      const tree = await walkScoped(key, prefix, docsOnly);
      return Object.freeze({ tree, revision: treeRevision(tree), builtAt: now() });
    }
    const base = await build(entry);
    const sliced = sliceDocsTree(base.tree, null, true);
    return Object.freeze({ tree: sliced, revision: treeRevision(sliced), builtAt: base.builtAt });
  };

  // Stays async: TreeIndex is a Promise interface that store.ts awaits; no failure of its own.
  return {
    watch(root) {
      const key = canonicalPathKey(root);
      let entry = entries.get(key);
      if (!entry) {
        const created: Entry = {
          key,
          registrations: 1,
          dirty: false,
          changed: new Set(),
          closed: false,
          retryMs: retryMinMs,
          builds: 0,
          failures: 0,
          unsubscribe: () => undefined,
        };
        // The store publishes on its canonical root; so does the host's watcher through the store.
        created.unsubscribe = subscribeToDocsChangeEvents(realDocsRootPath(root), (event) => onChange(created, event.path));
        entries.set(key, created);
        entry = created;
      } else {
        entry.registrations += 1;
      }
      const registered = entry;
      // Each unsubscribe releases its own registration once, and the shared entry lives until the last one goes.
      let released = false;
      return () => {
        if (released || entries.get(key) !== registered) return;
        released = true;
        if (--registered.registrations > 0) return;
        registered.closed = true;
        registered.unsubscribe();
        clearTimers(registered);
        if (registered.confirmTimer !== undefined) clearTimer(registered.confirmTimer);
        registered.confirmTimer = undefined;
        entries.delete(key);
      };
    },
    isWatched: (root) => entries.has(canonicalPathKey(root)),
    tree: async (root) => (await snapshot(root)).tree,
    snapshot,
    snapshotScoped,
    invalidate(root) {
      const entry = entries.get(canonicalPathKey(root));
      if (entry) invalidate(entry);
    },
    state(root) {
      const entry = entries.get(canonicalPathKey(root));
      if (!entry) return undefined;
      return {
        dirty: entry.dirty,
        building: entry.inflight !== undefined,
        waiting: entry.awaited !== undefined,
        builds: entry.builds,
        failures: entry.failures,
        snapshot: entry.snapshot,
      };
    },
  };
}

/** The process-wide registry every `createDocsStore` reads through. */
export const treeIndex: TreeIndex = createTreeIndex();
