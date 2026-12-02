// Child process for doc-history.test.ts and changeset-apply-journal.test.ts: a process that dies at a doc.json write.
// It replaces the filesystem rename with one that kills this process (SIGKILL, no cleanup) right before
// the Nth rename onto a doc.json, the moment an atomic page write would make its bytes live. Everything
// written before that rename (history, journal, earlier pages) stays on disk, as after a power cut.
//
//   bun crash-at-doc-write.ts <docs root> save <page path> <ops json> <expected hash>
//   bun crash-at-doc-write.ts <docs root> accept <change-set id> <n>
//   bun crash-at-doc-write.ts <docs root> recover <change-set id> <n>   (journal recovery, as at a server start)
//   bun crash-at-doc-write.ts <docs root> fail-journal <change-set id> <n>   (no kill: the Nth journal write fails
//     with EIO, as a full disk would, and the accept's answer is printed as JSON)
//   bun crash-at-doc-write.ts <docs root> accept-after-rename <change-set id> <path suffix>   (the accept dies right
//     after the rename onto a path that ends with the suffix, such as a page folder a move-doc tree op moves)
//   bun crash-at-doc-write.ts <docs root> recover-after-rename <change-set id> <path suffix>   (journal recovery, which
//     dies right after the rename onto a path that ends with the suffix)
//   bun crash-at-doc-write.ts <docs root> store-accept <page path> <proposal id>   (no kill: a fresh process
//     opens a store and at once accepts one proposal through it; prints the answer as JSON)
const [root, mode, target, arg, expected] = process.argv.slice(2) as [string, string, string, string, string | undefined];
const killAt = mode === "save" ? 1 : mode === "store-accept" || mode === "accept-after-rename" || mode === "recover-after-rename" ? 0 : Number(arg);

const fsp = require("node:fs/promises") as typeof import("node:fs/promises");
const rename = fsp.rename;
let docRenames = 0;
let journalRenames = 0;
fsp.rename = (async (from: Parameters<typeof rename>[0], to: Parameters<typeof rename>[1]) => {
  if (mode === "fail-journal" && String(to).endsWith(".journal.json")) {
    journalRenames += 1;
    // The fake of a failed disk: fs.rename rejects with EIO, as Node does.
    if (journalRenames === killAt) return Promise.reject(Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" }));
  }
  if ((mode === "accept-after-rename" || mode === "recover-after-rename") && String(to).endsWith(arg)) {
    await rename(from, to);
    process.kill(process.pid, "SIGKILL");
  }
  if (mode !== "fail-journal" && String(to).endsWith("/doc.json")) {
    docRenames += 1;
    if (docRenames === killAt) process.kill(process.pid, "SIGKILL");
  }
  return rename(from, to);
}) as typeof rename;

// Every module loads after the patch, so each one sees the patched rename.
const { useHarfBuzz } = await import("@codecaine-ai/text-measure/headless");
await useHarfBuzz();
const { applyDocOpsToBundle } = await import("../../doc-ops");
const { acceptChangeSet } = await import("../../changesets/changeset-ops");
// --lock=<page> (a last argument): another session holds a draft lock on that page in this process, so its write
// refuses (423).
const lockedPage = process.argv.find((value) => value.startsWith("--lock="))?.slice("--lock=".length);
if (lockedPage) {
  const { draftLockStore } = await import("../../draft-locks");
  draftLockStore.forRoot(root).acquire({ kind: "doc", path: lockedPage }, "another-session");
}

if (mode === "save") {
  await applyDocOpsToBundle(root, target, JSON.parse(arg), expected);
} else if (mode === "recover" || mode === "recover-after-rename") {
  const { recoverChangeSetJournals } = await import("../../changesets/changeset-journal");
  await recoverChangeSetJournals(root);
} else if (mode === "store-accept") {
  const { createDocsStore } = await import("../../store");
  console.log(JSON.stringify(await createDocsStore(root).acceptProposal(target, arg, {})));
  process.exit(0);
} else if (mode === "fail-journal") {
  console.log(JSON.stringify(await acceptChangeSet(root, target, { resolvedBy: "pr-merged" })));
  process.exit(0);
} else {
  // accept, accept-after-rename
  await acceptChangeSet(root, target, { resolvedBy: "pr-merged" });
}
// Reaching here means no doc.json rename hit the kill point.
console.log("finished");
