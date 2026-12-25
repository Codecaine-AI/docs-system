import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { setDocsRootExclude } from "@codecaine-ai/docs-index/paths";
import { realDocsRootPath } from "@codecaine-ai/docs-index/safe-path";

import { publishDocsChangeEvent, type DocsChangeEvent } from "./docs-events";
import { walkDocsDir, walkScopedDocsDir, type DocsTreeNode } from "./docs-tree";
import { createDocsStore } from "./store";
import { treeEtag } from "./tree-etag";
import { createTreeIndex, treeIndex, treeRevision, type TreeIndex } from "./tree-index";

const doc = (id: string) =>
  JSON.stringify({
    schemaVersion: 1, id, title: id, root: "root",
    blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
  });

async function addBundle(dir: string, name: string): Promise<void> {
  await mkdir(join(dir, name), { recursive: true });
  await writeFile(join(dir, name, "doc.json"), doc(name));
}

const change = (path: string): DocsChangeEvent => ({ path, changedIds: [], patchId: `p-${path}`, actor: "test" });
const names = (tree: readonly DocsTreeNode[]) => tree.map((node) => node.name);

/** Timers the tests move by hand. `advance` fires each due timer in order and lets its build settle. */
function fakeClock() {
  let time = 1_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock = {
    afterFire: async (): Promise<void> => undefined,
    now: () => time,
    setTimer: (fn: () => void, ms: number): unknown => {
      const id = ++seq;
      timers.set(id, { at: time + ms, fn });
      return id;
    },
    clearTimer: (id: unknown): void => { timers.delete(id as number); },
    /** Delays of the pending timers, from now. */
    pending: () => [...timers.values()].map((timer) => timer.at - time).sort((a, b) => a - b),
    async advance(ms: number): Promise<void> {
      const target = time + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        time = due[1].at;
        timers.delete(due[0]);
        due[1].fn();
        await clock.afterFire();
      }
      time = target;
    },
  };
  return clock;
}

/** Waits until no build of `root` is running (a follow-up build counts). */
async function settled(index: TreeIndex, root: string): Promise<void> {
  await Bun.sleep(0);
  for (let i = 0; i < 500 && index.state(root)?.building; i++) await Bun.sleep(1);
  await Bun.sleep(0);
}

/**
 * The real walk, counted, with a one-shot gate before the disk read, a
 * one-shot hold after it (`holdAfterWalk`), and scripted failures.
 */
function countingWalk() {
  const state = {
    walks: 0,
    failNext: 0,
    gate: undefined as Promise<void> | undefined,
    hold: undefined as { walked: () => void; until: Promise<void> } | undefined,
  };
  const walk = async (root: string): Promise<DocsTreeNode[]> => {
    state.walks += 1;
    if (state.gate) await state.gate;
    if (state.failNext > 0) {
      state.failNext -= 1;
      throw new Error("walk failed");
    }
    const tree = await walkDocsDir(root);
    const hold = state.hold;
    if (hold) {
      state.hold = undefined;
      hold.walked();
      await hold.until;
    }
    return tree;
  };
  return { walk, state };
}

/** The next walk reads the disk, then holds its result until `release`; `walked` resolves once it holds. */
function holdAfterWalk(state: ReturnType<typeof countingWalk>["state"]) {
  let walked: () => void = () => undefined;
  let release: () => void = () => undefined;
  const walkedPromise = new Promise<void>((resolve) => { walked = resolve; });
  const until = new Promise<void>((resolve) => { release = resolve; });
  state.hold = { walked, until };
  return { walked: walkedPromise, release };
}

describe("tree index", () => {
  let dir: string;
  let channel: string;
  let clock: ReturnType<typeof fakeClock>;
  let walk: ReturnType<typeof countingWalk>;
  let index: TreeIndex;
  let unwatch: () => void = () => undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "docs-tree-index-"));
    channel = realDocsRootPath(dir);
    await addBundle(dir, "alpha");
    await addBundle(dir, "beta");
    clock = fakeClock();
    walk = countingWalk();
    index = createTreeIndex({ walk: walk.walk, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    clock.afterFire = () => settled(index, dir);
  });
  afterEach(async () => {
    unwatch();
    setDocsRootExclude(dir, undefined);
    await rm(dir, { recursive: true, force: true });
  });

  test("the first tree() builds once for two concurrent callers", async () => {
    unwatch = index.watch(dir);
    const [a, b] = await Promise.all([index.tree(dir), index.tree(dir)]);
    expect(walk.state.walks).toBe(1);
    expect(a).toBe(b);
    expect(names(a)).toEqual(["alpha", "beta"]);
    expect(await index.tree(dir)).toBe(a);
    expect(walk.state.walks).toBe(1);
  });

  test("a change event publishes a new snapshot after 200 ms of quiet and leaves the old one unchanged", async () => {
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);
    const firstSerialized = JSON.stringify(first);
    expect(treeEtag(first.tree)).toBe(`"${first.revision}"`);
    expect(first.revision).toBe(treeRevision(first.tree));

    await addBundle(dir, "gamma");
    publishDocsChangeEvent(channel, change("gamma"));
    expect(index.state(dir)?.dirty).toBe(true);
    // Until the quiet window ends, readers get the current snapshot at once.
    expect(await index.snapshot(dir)).toBe(first);
    expect(walk.state.walks).toBe(1);
    expect(clock.pending()).toEqual([200]);

    publishDocsChangeEvent(channel, change("gamma"));
    await clock.advance(199);
    expect(walk.state.walks).toBe(1);
    await clock.advance(1);
    expect(walk.state.walks).toBe(2);

    const second = await index.snapshot(dir);
    expect(second).not.toBe(first);
    expect(second.revision).not.toBe(first.revision);
    expect(names(second.tree)).toEqual(["alpha", "beta", "gamma"]);
    expect(index.state(dir)).toMatchObject({ dirty: false, building: false, builds: 2 });
    expect(JSON.stringify(first)).toBe(firstSerialized);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.tree)).toBe(true);
    expect(Object.isFrozen(first.tree[0])).toBe(true);
  });

  test("changes that land during a build start exactly one more build", async () => {
    unwatch = index.watch(dir);
    let release: () => void = () => undefined;
    walk.state.gate = new Promise<void>((resolve) => { release = resolve; });
    const pending = index.tree(dir);
    await Bun.sleep(0);
    expect(walk.state.walks).toBe(1);
    expect(index.state(dir)?.building).toBe(true);

    await addBundle(dir, "gamma");
    publishDocsChangeEvent(channel, change("gamma"));
    publishDocsChangeEvent(channel, change("gamma"));
    expect(clock.pending()).toEqual([]);

    walk.state.gate = undefined;
    release();
    const first = await pending;
    expect(names(first)).toEqual(["alpha", "beta", "gamma"]);
    await settled(index, dir);
    expect(walk.state.walks).toBe(2);
    expect(index.state(dir)).toMatchObject({ dirty: false, building: false, builds: 2 });
    await clock.advance(60_000);
    expect(walk.state.walks).toBe(2);
  });

  test("a failed build keeps the last snapshot and retries after 1 s, doubling to 10 s", async () => {
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);
    walk.state.failNext = 6;
    publishDocsChangeEvent(channel, change("alpha"));
    await clock.advance(200);
    expect(index.state(dir)).toMatchObject({ dirty: true, building: false, failures: 1 });
    expect(await index.snapshot(dir)).toBe(first);

    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      const [delay] = clock.pending();
      delays.push(delay!);
      await clock.advance(delay!);
    }
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 10_000]);
    expect(index.state(dir)).toMatchObject({ dirty: true, failures: 6, snapshot: first });

    await addBundle(dir, "gamma");
    expect(clock.pending()).toEqual([10_000]);
    await clock.advance(10_000);
    const second = index.state(dir)?.snapshot;
    expect(second).not.toBe(first);
    expect(names(second!.tree)).toEqual(["alpha", "beta", "gamma"]);
    expect(index.state(dir)).toMatchObject({ dirty: false, failures: 6, builds: 2 });
    expect(walk.state.walks).toBe(8);
    expect(clock.pending()).toEqual([]);
  });

  test("a failed first build rejects the caller and the next call builds again", async () => {
    unwatch = index.watch(dir);
    walk.state.failNext = 1;
    await expect(index.tree(dir)).rejects.toThrow("walk failed");
    expect(index.state(dir)).toMatchObject({ dirty: true, snapshot: undefined });
    expect(clock.pending()).toEqual([1_000]);
    expect(names(await index.tree(dir))).toEqual(["alpha", "beta"]);
    expect(walk.state.walks).toBe(2);
    // The call-driven build replaced the pending retry.
    expect(clock.pending()).toEqual([]);
  });

  test("while the policy is unreadable tree() throws the policy error and keeps retrying", async () => {
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);
    await writeFile(join(dir, "codecaine.docs.json"), "{ not json");
    setDocsRootExclude(dir, undefined); // drops the policy cache, as discover() does on every tool call
    await expect(index.tree(dir)).rejects.toThrow();
    publishDocsChangeEvent(channel, change("codecaine.docs.json"));
    await clock.advance(200);
    expect(index.state(dir)).toMatchObject({ dirty: true, failures: 1, snapshot: first });
    expect(clock.pending()).toEqual([1_000]);

    await writeFile(join(dir, "codecaine.docs.json"), JSON.stringify({ name: "t", docsRoot: ".", products: ["docs"] }));
    setDocsRootExclude(dir, undefined);
    await clock.advance(1_000);
    expect(index.state(dir)).toMatchObject({ dirty: false, failures: 1, builds: 2 });
    expect(names(await index.tree(dir))).toEqual(["alpha", "beta"]);
  });

  test("setDocsRootExclude with the same globs leaves the index clean; different globs rebuild before the next read answers", async () => {
    setDocsRootExclude(dir, ["drafts/**"]);
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);
    expect(names(first.tree)).toEqual(["alpha", "beta"]);

    setDocsRootExclude(dir, ["drafts/**"]);
    expect(await index.snapshot(dir)).toBe(first);
    expect(index.state(dir)?.dirty).toBe(false);
    expect(clock.pending()).toEqual([]);
    await clock.advance(60_000);
    expect(walk.state.walks).toBe(1);

    // A policy change is a mutation made through this process: the read that sees it waits for the
    // rebuild, so no caller gets a tree that still lists a path the new policy excludes.
    setDocsRootExclude(dir, ["drafts/**", "beta/**"]);
    const second = await index.snapshot(dir);
    expect(second).not.toBe(first);
    expect(names(second.tree)).toEqual(["alpha"]);
    expect(walk.state.walks).toBe(2);
    expect(index.state(dir)?.dirty).toBe(false);
    // The same fingerprint again changes nothing.
    expect(await index.snapshot(dir)).toBe(second);
    expect(walk.state.walks).toBe(2);
  });

  test("a read during a build that picked up a policy change waits for that build", async () => {
    unwatch = index.watch(dir);
    await index.snapshot(dir);
    publishDocsChangeEvent(channel, change(""));
    setDocsRootExclude(dir, ["beta/**", "beta"]);
    clock.afterFire = async () => { await Bun.sleep(0); };
    let release: () => void = () => undefined;
    walk.state.gate = new Promise<void>((resolve) => { release = resolve; });
    await clock.advance(200);
    expect(index.state(dir)?.building).toBe(true);

    const read = index.tree(dir);
    await Bun.sleep(0);
    release();
    expect(names(await read)).toEqual(["alpha"]);
    expect(walk.state.walks).toBe(2);
    expect(index.state(dir)).toMatchObject({ dirty: false, building: false, waiting: false });
  });

  test("a read right after invalidate() shows the change, with the watcher's event late or never", async () => {
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);

    // The mutation's own invalidate: no quiet window, a build at once, and the read waits for it.
    await addBundle(dir, "gamma");
    index.invalidate(dir);
    expect(index.state(dir)).toMatchObject({ dirty: false, building: true, waiting: true });
    expect(clock.pending()).toEqual([]);
    const second = await index.snapshot(dir);
    expect(names(second.tree)).toEqual(["alpha", "beta", "gamma"]);
    expect(second).not.toBe(first);
    expect(walk.state.walks).toBe(2);
    expect(index.state(dir)).toMatchObject({ dirty: false, building: false, waiting: false, builds: 2 });
    expect(await index.snapshot(dir)).toBe(second);

    // The watcher's event for the same change arrives late: one quiet-window build, the same tree.
    publishDocsChangeEvent(channel, change("gamma"));
    expect(await index.snapshot(dir)).toBe(second);
    expect(clock.pending()).toEqual([200]);
    await clock.advance(200);
    expect(walk.state.walks).toBe(3);
    expect((await index.snapshot(dir)).revision).toBe(second.revision);

    // An event that arrived first (quiet timer pending) folds into the invalidate's build.
    await addBundle(dir, "delta");
    publishDocsChangeEvent(channel, change("delta"));
    expect(clock.pending()).toEqual([200]);
    index.invalidate(dir);
    expect(clock.pending()).toEqual([]);
    expect(names(await index.tree(dir))).toEqual(["alpha", "beta", "delta", "gamma"]);
    expect(walk.state.walks).toBe(4);
    await clock.advance(60_000);
    expect(walk.state.walks).toBe(4);

    // Not registered: nothing to invalidate, and nothing to wait for.
    const other = await mkdtemp(join(tmpdir(), "docs-tree-index-other-"));
    try {
      index.invalidate(other);
      expect(index.state(other)).toBeUndefined();
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  test("a read with no pending invalidate answers the snapshot at once, even while a build runs", async () => {
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);
    clock.afterFire = async () => { await Bun.sleep(0); };
    let release: () => void = () => undefined;
    walk.state.gate = new Promise<void>((resolve) => { release = resolve; });
    await addBundle(dir, "gamma");
    publishDocsChangeEvent(channel, change("gamma"));
    await clock.advance(200);
    expect(index.state(dir)).toMatchObject({ building: true, waiting: false });

    // The watcher-driven build is held open: the read must not wait for it.
    const read = await Promise.race([index.snapshot(dir), Bun.sleep(200).then(() => "waited")]);
    expect(read).toBe(first);

    walk.state.gate = undefined;
    release();
    await settled(index, dir);
    expect(names((await index.snapshot(dir)).tree)).toEqual(["alpha", "beta", "gamma"]);
    expect(walk.state.walks).toBe(2);
  });

  test("an invalidate during a build starts one more build, and the read that follows gets its result", async () => {
    unwatch = index.watch(dir);
    const hold = holdAfterWalk(walk.state);
    // The first build read alpha and beta, and holds that listing while the change lands.
    const before = index.tree(dir);
    await hold.walked;
    await addBundle(dir, "gamma");
    index.invalidate(dir);
    expect(index.state(dir)).toMatchObject({ dirty: true, building: true, waiting: true });
    expect(walk.state.walks).toBe(1);
    const after = index.tree(dir);

    hold.release();
    expect(names(await before)).toEqual(["alpha", "beta"]);
    expect(names(await after)).toEqual(["alpha", "beta", "gamma"]);
    expect(walk.state.walks).toBe(2);
    expect(index.state(dir)).toMatchObject({ dirty: false, building: false, waiting: false, builds: 2 });
    expect(clock.pending()).toEqual([]);
    await clock.advance(60_000);
    expect(walk.state.walks).toBe(2);
  });

  test("a failed build after an invalidate keeps the last snapshot for the waiting read and retries", async () => {
    unwatch = index.watch(dir);
    const first = await index.snapshot(dir);
    await addBundle(dir, "gamma");
    walk.state.failNext = 1;
    index.invalidate(dir);
    expect(await index.snapshot(dir)).toBe(first);
    expect(index.state(dir)).toMatchObject({ dirty: true, waiting: false, failures: 1 });
    expect(clock.pending()).toEqual([1_000]);
    await clock.advance(1_000);
    expect(names((await index.snapshot(dir)).tree)).toEqual(["alpha", "beta", "gamma"]);
  });

  test("store.moveDoc() then store.tree() shows the move before any change event", async () => {
    unwatch = treeIndex.watch(dir);
    const store = createDocsStore(dir);
    expect(names(await store.tree())).toEqual(["alpha", "beta"]);
    const moved = await store.moveDoc("beta", "delta");
    expect(moved.ok).toBe(true);
    expect(names(await store.tree())).toEqual(["alpha", "delta"]);
  });

  test("an unregistered root walks per call", async () => {
    const a = await index.snapshot(dir);
    const b = await index.tree(dir);
    expect(walk.state.walks).toBe(2);
    expect(a.tree).not.toBe(b);
    expect(index.isWatched(dir)).toBe(false);
    expect(index.state(dir)).toBeUndefined();
    expect(treeEtag(a.tree)).toBe(`"${a.revision}"`);
  });

  test("two registrations share one index, and it lives until the last one releases", async () => {
    const first = index.watch(dir);
    const second = index.watch(dir);
    await index.tree(dir);
    first();
    first();
    expect(index.isWatched(dir)).toBe(true);
    await index.tree(dir);
    expect(walk.state.walks).toBe(1);
    second();
    expect(index.isWatched(dir)).toBe(false);
  });

  test("unwatch stops rebuilds and returns the root to per-call walks", async () => {
    unwatch = index.watch(dir);
    await index.tree(dir);
    unwatch();
    publishDocsChangeEvent(channel, change("alpha"));
    expect(clock.pending()).toEqual([]);
    await index.tree(dir);
    await index.tree(dir);
    expect(walk.state.walks).toBe(3);
  });

  test("store.tree() reads the process registry: per-call walks until the root is watched, then a snapshot that follows change events", async () => {
    const store = createDocsStore(dir);
    const a = await store.tree();
    const b = await store.tree();
    expect(a).not.toBe(b);
    expect(names(a)).toEqual(["alpha", "beta"]);

    unwatch = treeIndex.watch(dir);
    const first = await store.treeSnapshot();
    expect(await store.tree()).toBe(first.tree);
    expect(treeEtag(first.tree)).toBe(`"${first.revision}"`);

    await addBundle(dir, "gamma");
    store.publishChange(change("gamma"));
    const started = performance.now();
    let current = first;
    while (current.revision === first.revision && performance.now() - started < 2_000) {
      await Bun.sleep(20);
      current = await store.treeSnapshot();
    }
    expect(current.revision).not.toBe(first.revision);
    expect(names(current.tree)).toEqual(["alpha", "beta", "gamma"]);
    expect(performance.now() - started).toBeLessThan(1_000);
  }, 5_000);

  test("snapshotScoped slices warm cache in memory, and on cold root walks only the prefix while warming full tree", async () => {
    await addBundle(dir, "areas/making/docs/guide");
    await writeFile(join(dir, "areas/making/notes.md"), "# notes\n");
    await mkdir(join(dir, "areas/empty-dir"), { recursive: true });

    let scopedCalls = 0;
    const scopedIndex = createTreeIndex({
      walk: walk.walk,
      walkScoped: async (r, prefix, docsOnly) => {
        scopedCalls += 1;
        const { walkScopedDocsDir } = await import("./docs-tree");
        return walkScopedDocsDir(r, prefix, { docsOnly });
      },
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    unwatch = scopedIndex.watch(dir);

    // Cold watched root with prefix: walks only the prefix and kicks off background full build.
    const cold = await scopedIndex.snapshotScoped(dir, { root: "areas/making", docsOnly: true });
    expect(scopedCalls).toBe(1);
    expect(cold.tree).toEqual([
      {
        name: "making",
        path: "areas/making",
        kind: "dir",
        children: [
          {
            name: "docs",
            path: "areas/making/docs",
            kind: "dir",
            children: [{ name: "guide", path: "areas/making/docs/guide", kind: "bundle", docId: "areas/making/docs/guide" }],
          },
        ],
      },
    ]);

    // Wait for background full build to land; subsequent scoped reads slice in memory with zero extra walks.
    await settled(scopedIndex, dir);
    expect(walk.state.walks).toBe(1);
    const warm = await scopedIndex.snapshotScoped(dir, { root: "areas/making", docsOnly: true });
    expect(scopedCalls).toBe(1);
    expect(walk.state.walks).toBe(1);
    expect(warm.tree).toEqual(cold.tree);
    expect(warm.revision).toBe(cold.revision);
  });

  describe("page checks", () => {
    let pages: string[];
    /** Holds the next page check until it resolves, or fails it. */
    let gate: Promise<void> | undefined;
    let checked: TreeIndex;
    beforeEach(async () => {
      pages = [];
      gate = undefined;
      checked = createTreeIndex({
        walk: walk.walk,
        walkScoped: async (r, prefix, docsOnly) => {
          pages.push(prefix);
          await gate;
          return walkScopedDocsDir(r, prefix, { docsOnly });
        },
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
      });
      clock.afterFire = () => settled(checked, dir);
      unwatch = checked.watch(dir);
    });

    test("a text edit keeps the snapshot after a walk of that page only, and a full walk confirms it within 5 minutes", async () => {
      const first = await checked.snapshot(dir);
      for (let edit = 0; edit < 3; edit += 1) {
        await writeFile(join(dir, "alpha", "doc.json"), doc("alpha").replace('"title":"alpha"', `"title":"edit ${edit}"`));
        publishDocsChangeEvent(channel, change("alpha"));
        await clock.advance(200);
      }
      expect(await checked.snapshot(dir)).toBe(first);
      expect(walk.state.walks).toBe(1);
      expect(pages).toEqual(["alpha", "alpha", "alpha"]);

      // A change whose event the watcher dropped shows once the full walk runs.
      await addBundle(dir, "gamma");
      await clock.advance(5 * 60_000);
      expect(walk.state.walks).toBe(2);
      expect(names((await checked.snapshot(dir)).tree)).toEqual(["alpha", "beta", "gamma"]);
      expect(clock.pending()).toEqual([]);
    });

    test("a change that the tree shows still publishes a new tree", async () => {
      const steps: Array<[string, () => Promise<unknown>, string]> = [
        ["a new id", () => writeFile(join(dir, "alpha", "doc.json"), doc("renamed")), "alpha"],
        ["a page inside a page", () => addBundle(dir, "alpha/child"), "alpha/child"],
        ["a plain file inside a page", () => writeFile(join(dir, "alpha", "notes.md"), "# n\n"), "alpha"],
        ["a page that is a folder now", () => rm(join(dir, "alpha", "doc.json")), "alpha"],
        ["a plain file at the root", () => writeFile(join(dir, "loose.md"), "# l\n"), "loose.md"],
        ["a page that hides its markdown twin", () => addBundle(dir, "loose"), "loose"],
        ["a deleted page", () => rm(join(dir, "beta"), { recursive: true }), "beta"],
        ["an event with no path", () => addBundle(dir, "delta"), ""],
      ];
      let before = await checked.snapshot(dir);
      for (const [step, act, path] of steps) {
        await act();
        publishDocsChangeEvent(channel, change(path));
        await clock.advance(200);
        const after = await checked.snapshot(dir);
        expect([step, after.revision]).not.toEqual([step, before.revision]);
        expect([step, after.tree]).toEqual([step, await walkDocsDir(channel)]);
        before = after;
      }
    });

    test("the confirming walk still runs on time when its timer fires during a page check", async () => {
      await checked.snapshot(dir);
      publishDocsChangeEvent(channel, change("alpha"));
      await clock.advance(200);
      await addBundle(dir, "gamma");
      publishDocsChangeEvent(channel, change("alpha"));
      let open: () => void = () => undefined;
      gate = new Promise<void>((resolve) => { open = resolve; });
      clock.afterFire = async () => undefined;
      await clock.advance(200);
      expect(checked.state(dir)?.building).toBe(true);
      await clock.advance(5 * 60_000);
      open();
      await settled(checked, dir);
      expect(names((await checked.snapshot(dir)).tree)).toEqual(["alpha", "beta", "gamma"]);
    });

    test("a read right after invalidate() shows the change while an edit to another page waits for its check", async () => {
      await checked.snapshot(dir);
      publishDocsChangeEvent(channel, change("alpha"));
      await addBundle(dir, "gamma");
      checked.invalidate(dir);
      expect(names((await checked.snapshot(dir)).tree)).toEqual(["alpha", "beta", "gamma"]);
    });

    test("a failed page check retries with a full walk", async () => {
      await checked.snapshot(dir);
      await addBundle(dir, "gamma");
      gate = Promise.reject(new Error("disk"));
      gate.catch(() => undefined);
      publishDocsChangeEvent(channel, change("alpha"));
      await clock.advance(200);
      await clock.advance(1_000);
      expect(names((await checked.snapshot(dir)).tree)).toEqual(["alpha", "beta", "gamma"]);
    });

    test("a burst of edits costs one walk of each outermost page, and one full walk above 32 pages", async () => {
      await addBundle(dir, "alpha/child/grandchild");
      await addBundle(dir, "alpha/child");
      for (let n = 0; n < 33; n += 1) await addBundle(dir, `page-${n}`);
      const first = await checked.snapshot(dir);
      for (const path of ["alpha/child/grandchild", "beta", "alpha", "alpha/child"]) publishDocsChangeEvent(channel, change(path));
      await clock.advance(200);
      expect(pages.sort()).toEqual(["alpha", "beta"]);
      expect(await checked.snapshot(dir)).toBe(first);
      expect(walk.state.walks).toBe(1);

      pages.length = 0;
      for (let n = 0; n < 33; n += 1) publishDocsChangeEvent(channel, change(`page-${n}`));
      await clock.advance(200);
      expect(pages).toEqual([]);
      expect(walk.state.walks).toBe(2);
    });

    test("releasing the root during a page check leaves no timer", async () => {
      await checked.snapshot(dir);
      let open: () => void = () => undefined;
      gate = new Promise<void>((resolve) => { open = resolve; });
      clock.afterFire = async () => undefined;
      publishDocsChangeEvent(channel, change("alpha"));
      await clock.advance(200);
      unwatch?.();
      open();
      await Bun.sleep(5);
      expect(clock.pending()).toEqual([]);
    });

    test("an excluded page leaves the tree even when the only event names another page", async () => {
      await checked.snapshot(dir);
      setDocsRootExclude(dir, ["beta/**", "beta"]);
      publishDocsChangeEvent(channel, change("alpha"));
      await clock.advance(200);
      expect(names((await checked.snapshot(dir)).tree)).toEqual(["alpha"]);
    });

    test("a read right after a policy change and an event for another page leaves out the excluded page", async () => {
      await checked.snapshot(dir);
      setDocsRootExclude(dir, ["beta/**", "beta"]);
      publishDocsChangeEvent(channel, change("alpha"));
      expect(names((await checked.snapshot(dir)).tree)).toEqual(["alpha"]);
      expect(walk.state.walks).toBe(2);
    });
  });
});
