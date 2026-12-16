import { collapseLegacyOverviewPath as collapseOverviewPath } from "@codecaine-ai/docs-model/spectre-ref";
import type { DocsTreeNode } from "@codecaine-ai/docs-viewer/client";
import { Context, Effect, Layer, Queue, Stream } from "effect";

;

/**
 * The workbench routes by hash, `#/<bundle path>`, in every host: `docs-cli
 * serve`, the static export (any host path, no history fallback) and the
 * Electron app. The path is the URL-decoded hash with legacy `/overview`
 * suffixes collapsed.
 */
export function readHashPath(): string | null {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (!hash) return null;
  try {
    return collapseOverviewPath(decodeURIComponent(hash));
  } catch {
    return collapseOverviewPath(hash);
  }
}

export function normalizeLegacyOverviewHash(): void {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (!hash) return;

  let decodedHash: string;
  try {
    decodedHash = decodeURIComponent(hash);
  } catch {
    decodedHash = hash;
  }

  const collapsed = collapseOverviewPath(decodedHash);
  if (collapsed === decodedHash) return;

  // replaceState adds no history entry and does not fire hashchange, so this
  // canonicalization cannot start a navigation loop.
  window.history.replaceState(window.history.state, "", `#/${collapsed}`);
}

/** Opens a doc: a new history entry, and a `hashchange` that the shell follows. */
export function navigateToDoc(path: string): void {
  window.location.hash = `#/${path}`;
}

export function firstBundlePath(nodes: DocsTreeNode[]): string | null {
  for (const node of nodes) {
    if (node.kind === "bundle") return node.path;
    if (node.children) {
      const nested = firstBundlePath(node.children);
      if (nested) return nested;
    }
  }
  return null;
}

/** A `storage` event from another tab: the key that changed and its new value. */
export type StorageChange = { readonly key: string | null; readonly newValue: string | null };

/**
 * The window events the shell follows that Effect UI's own subscriptions do
 * not cover: `hashchange` (the route) and `storage` (another tab's change to
 * a shared cache).
 */
export class ShellWindow extends Context.Service<ShellWindow, {
  /** The current route on subscription and after each `hashchange`, with legacy overview paths collapsed. */
  readonly hashPaths: Stream.Stream<string | null>;
  readonly storageChanges: Stream.Stream<StorageChange>;
}>()("docs-workbench/ShellWindow") {
  static readonly layer: Layer.Layer<ShellWindow> = Layer.sync(this, () => ({
    hashPaths: Stream.callback<string | null>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onHashChange = () => {
            const path = readHashPath();
            normalizeLegacyOverviewHash();
            Queue.offerUnsafe(queue, path);
          };
          window.addEventListener("hashchange", onHashChange);
          // The tree can select the first page between reading the boot props and subscribing.
          onHashChange();
          return onHashChange;
        }),
        (onHashChange) => Effect.sync(() => window.removeEventListener("hashchange", onHashChange)),
      )
    ),
    storageChanges: Stream.callback<StorageChange>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const onStorage = (event: StorageEvent) => Queue.offerUnsafe(queue, { key: event.key, newValue: event.newValue });
          window.addEventListener("storage", onStorage);
          return onStorage;
        }),
        (onStorage) => Effect.sync(() => window.removeEventListener("storage", onStorage)),
      )
    ),
  }));
}
