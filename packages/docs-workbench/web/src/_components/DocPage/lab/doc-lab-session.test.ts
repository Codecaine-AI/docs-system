import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { waitFor } from "@testing-library/dom";
import type { Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { DocPage, DocPageMessage, type DocPageModel, type DocPageProps } from "..";
import { changesetsForDoc, docLabSession } from "./lab-session";

/**
 * The page's lab session: the proposals, change-sets and requests of the open
 * doc, and the writes the lab makes, against a stubbed backend. The page is
 * mounted on "guide" and driven with the messages its lab and annotate flow
 * send; each test reads the session the lab would show.
 */

const DOC: DocDocument = {
  schemaVersion: 1,
  id: "doc-1",
  title: "Test",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Hello" }], children: [] },
  },
};

const ANNOTATIONS: AnnotationsDocument = {
  schemaVersion: 1,
  annotations: [
    {
      id: "ann-1",
      target: { kind: "block", blockId: "p1" },
      body: "Rewrite this",
      intent: "agent-request",
      author: "you",
      status: "open",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ],
};

type WireProposal = {
  id: string;
  ops: unknown[];
  changedBlockIds: string[];
  summary: string;
  baseHash: string;
  annotationId?: string;
  alias?: string;
  status: "staged" | "accepted" | "rejected";
  createdAt: string;
  stale: boolean;
};

const stagedProposal = (overrides: Partial<WireProposal> = {}): WireProposal => ({
  id: "proposal-1",
  ops: [],
  changedBlockIds: ["p1"],
  summary: "Rewrite paragraph",
  baseHash: "doc-hash",
  annotationId: "ann-1",
  status: "staged",
  createdAt: "2026-01-01T00:01:00.000Z",
  stale: false,
  ...overrides,
});

type RequestCall = { url: string; method: string; body: Record<string, unknown> | null };
let calls: RequestCall[];
let proposals: WireProposal[];
let changesets: Array<Record<string, unknown>>;
let routeOverrides: Array<(call: RequestCall) => Response | undefined>;
/** The bundle the page loads: a write can move its hash or its annotations. */
let docHash: string;
let annotations: AnnotationsDocument;
let realFetch: typeof fetch;
let realEventSource: typeof EventSource | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function proposalList() {
  return { proposals, hash: "proposals-hash" };
}

class QuietEventSource {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(_url: string | URL) {}
  close() {}
}

beforeEach(() => {
  calls = [];
  proposals = [];
  changesets = [];
  routeOverrides = [];
  docHash = "doc-hash";
  annotations = ANNOTATIONS;
  localStorage.setItem("docs-lab-panel-hidden", "false");
  realFetch = globalThis.fetch;
  realEventSource = globalThis.EventSource;
  globalThis.EventSource = QuietEventSource as unknown as typeof EventSource;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const call = { url, method: init?.method ?? "GET", body };
    calls.push(call);
    for (const override of routeOverrides) {
      const response = override(call);
      if (response) return response;
    }
    if (url === "api/bundle?path=guide" && call.method === "GET") {
      return json({ path: "guide", document_path: "docs/guide/doc.json", doc: DOC, doc_hash: docHash, annotations, annotations_hash: "annotations-hash" });
    }
    if (url === "api/backlinks?target=guide") return json({ target: "guide", backlinks: [] });
    if (url.startsWith("api/proposals?") && call.method === "GET") return json(proposalList());
    if (url === "api/changesets" && call.method === "GET") return json({ changesets });
    if (url.endsWith("/reject")) {
      proposals = proposals.map((proposal) =>
        proposal.id === "proposal-1" ? { ...proposal, status: "rejected", stale: false } : proposal,
      );
      return json(proposalList());
    }
    if (url === "api/undo") return json({ ok: true });
    if (url.includes("/replies")) {
      return json({ annotations: ANNOTATIONS, hash: "annotations-hash-2" });
    }
    throw new Error(`Unhandled test request: ${call.method} ${url}`);
  }) as typeof fetch;
});

let scope: Scope.Closeable | undefined;
let container: HTMLElement | undefined;

afterEach(async () => {
  if (scope) await Effect.runPromise(Scope.close(scope, Exit.void));
  container?.remove();
  scope = undefined;
  localStorage.removeItem("docs-lab-panel-hidden");
  globalThis.fetch = realFetch;
  if (realEventSource === undefined) delete (globalThis as { EventSource?: typeof EventSource }).EventSource;
  else globalThis.EventSource = realEventSource;
});

type PageRoot = Renderer.Root<DocPageModel, DocPageMessage, DocPageProps>;

/** The bundle GETs after the page's first load: the lab's refreshes. */
const refreshes = () => calls.filter((call) => call.url.startsWith("api/bundle?")).length - 1;

/** Mounts the page on "guide" in AI mode and waits for its first load. */
async function renderSession() {
  container = document.createElement("div");
  document.body.append(container);
  scope = Scope.makeUnsafe("sequential");
  const props: DocPageProps = { path: "guide", isStatic: false, sidePeekOpen: false, alignment: "left", topbarActionsTarget: null };
  const root = (await Effect.runPromise(
    BrowserHost.mountEffect(DocPage, props, container, { head: false, key: `lab-session-${calls.length}-${Date.now()}` }).pipe(Scope.provide(scope)),
  )) as PageRoot;
  const model = () => root.model()!;
  const session = () => docLabSession({ annotations: model().annotations, proposals: model().proposals, doc: model().bundle?.doc ?? null });
  await waitFor(() => {
    expect(model().bundle).not.toBeNull();
    expect(calls.some((call) => call.url.startsWith("api/proposals?"))).toBe(true);
    expect(calls.some((call) => call.url === "api/changesets")).toBe(true);
  });
  /** Sends a message and waits until `done` holds. */
  const send = async (message: DocPageMessage, done: () => void) => {
    root.send(message);
    await waitFor(done);
  };
  return { root, model, session, send };
}

describe("the page's lab session", () => {
  it("tracks accept busy state through the applied refetch and records failures", async () => {
    changesets = [{
      id: "cs-1", summary: "Move content", status: "open",
      entries: [{ doc_path: "guide", proposal_id: "p-cs", status: "staged", stale: false, summary: "Remove", add_count: 0, del_count: 1 }],
      tree_ops: [], created_at: "2026-01-01T00:00:00.000Z", progress: { accepted: 0, total: 1 },
    }];
    let releaseAccept!: () => void;
    const accepting = new Promise<void>((resolve) => { releaseAccept = resolve; });
    routeOverrides.push((call) => {
      if (call.url !== "api/changesets/cs-1/accept") return;
      return new Response(new ReadableStream({ async start(controller) {
        await accepting;
        changesets = [{ ...changesets[0]!, status: "applied", compound_patch_id: "patch-cs", resolved_at: "2026-01-01T00:01:00.000Z" }];
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ changeset: changesets[0] })));
        controller.close();
      } }), { headers: { "Content-Type": "application/json" } });
    });
    const { model, send } = await renderSession();
    const visible = () => changesetsForDoc({ changesets: model().changesets, path: "guide" });
    await waitFor(() => expect(visible()).toHaveLength(1));
    await send(DocPageMessage.ClickedAcceptChangeset({ id: "cs-1" }), () => expect(model().changesetBusy["cs-1"]).toBe("accepting"));
    releaseAccept();
    // Busy until the refetch after the action lands: the card then shows the applied state.
    await waitFor(() => expect(model().changesetBusy["cs-1"]).toBeUndefined());
    expect(visible()[0]?.status).toBe("applied");
    expect(calls.find((call) => call.url.endsWith("/accept"))?.body).toEqual({ session_id: expect.any(String) });

    routeOverrides.unshift((call) => call.url.endsWith("/accept") ? json({ detail: "rollback complete" }, 409) : undefined);
    changesets = [{ ...changesets[0]!, status: "open", compound_patch_id: undefined, resolved_at: undefined }];
    // A docs change event refetches the change-sets, as the lab's own refetch did.
    await send(DocPageMessage.ReceivedDocsEvent({ path: "guide", changedIds: [] }), () => expect(visible()[0]?.status).toBe("open"));
    await send(DocPageMessage.ClickedAcceptChangeset({ id: "cs-1" }), () =>
      expect(model().changesetErrors["cs-1"]).toBe("This change-set is no longer open — refresh to see its current status."));
    expect(model().changesetBusy["cs-1"]).toBeUndefined();
    expect(visible()[0]?.status).toBe("open");
  });

  it("populates session proposals from the initial fetch", async () => {
    proposals = [stagedProposal()];
    const { session } = await renderSession();

    await waitFor(() => expect(session().staged).toHaveLength(1));
    expect(session().staged[0]).toMatchObject({
      transactionId: "proposal-1",
      alias: "R1",
      summary: "Rewrite paragraph",
    });
  });

  it("accepts a proposal, applies the returned doc, and makes it undoable", async () => {
    proposals = [stagedProposal()];
    routeOverrides.push((call) => {
      if (!call.url.endsWith("/accept")) return;
      proposals = [{ ...proposals[0]!, status: "accepted" }];
      docHash = "doc-hash-2";
      return json({
        proposal: proposals[0],
        ...proposalList(),
        doc: DOC,
        doc_hash: "doc-hash-2",
        patch_id: "patch-1",
      });
    });
    const { model, session, send } = await renderSession();
    await waitFor(() => expect(session().staged).toHaveLength(1));

    await send(DocPageMessage.RequestedAcceptProposal({ alias: "R1", transactionId: "proposal-1" }), () => {
      expect(model().undoable).toEqual({ alias: "R1", patchId: "patch-1" });
      expect(refreshes()).toBe(1);
    });

    // The server's post-accept doc and hash are the page's, and the visit's save precondition.
    await waitFor(() => expect(model().bundle).toEqual({ doc: DOC, hash: "doc-hash-2" }));
    expect(model().visit?.expectedHash).toBe("doc-hash-2");
    expect(calls.find((call) => call.url.endsWith("/accept"))?.body).toMatchObject({
      path: "guide",
      expected_hash: "proposals-hash",
    });
  });

  it("surfaces stale accepts and refetches proposals", async () => {
    proposals = [stagedProposal()];
    routeOverrides.push((call) =>
      call.url.endsWith("/accept") ? json({ detail: "stale-proposal" }, 409) : undefined,
    );
    const { model, session, send } = await renderSession();
    await waitFor(() => expect(session().staged).toHaveLength(1));

    await send(DocPageMessage.RequestedAcceptProposal({ alias: "R1", transactionId: "proposal-1" }), () =>
      expect(model().requestErrors.R1).toBe("Proposal is stale — the document changed underneath it."));
    await waitFor(() => expect(calls.filter((call) => call.url.startsWith("api/proposals?")).length).toBe(2));
  });

  it("rejects the staged proposal and refreshes the bundle", async () => {
    proposals = [stagedProposal()];
    const { session, send } = await renderSession();
    await waitFor(() => expect(session().staged).toHaveLength(1));

    await send(DocPageMessage.RequestedRejectProposal({ alias: "R1", transactionId: null }), () => {
      expect(session().staged).toHaveLength(0);
      expect(refreshes()).toBe(1);
    });
    expect(calls.find((call) => call.url.endsWith("/reject"))?.body).toMatchObject({ path: "guide" });
  });

  it("rejects without resolving the annotation before adding fallback feedback", async () => {
    proposals = [stagedProposal()];
    const { session, send } = await renderSession();
    await waitFor(() => expect(session().staged).toHaveLength(1));

    await send(
      DocPageMessage.RequestedRejectProposalWithFeedback({ alias: "R1", note: "Use a concrete example", transactionId: "proposal-1" }),
      () => expect(calls.some((call) => call.url.includes("ann-1/replies"))).toBe(true),
    );

    expect(calls.find((call) => call.url.endsWith("/reject"))?.body).toMatchObject({
      path: "guide",
      resolve_annotation: false,
    });
    expect(calls.find((call) => call.url.includes("ann-1/replies"))?.body).toMatchObject({
      path: "guide",
      body: "Use a concrete example",
      expected_hash: "annotations-hash",
    });
  });

  it("undoes the most recently accepted proposal", async () => {
    proposals = [stagedProposal()];
    routeOverrides.push((call) => {
      if (!call.url.endsWith("/accept")) return;
      proposals = [];
      return json({ proposal: stagedProposal({ status: "accepted" }), ...proposalList(), doc: DOC, doc_hash: "doc-hash-2", patch_id: "patch-1" });
    });
    const { model, session, send } = await renderSession();
    await waitFor(() => expect(session().staged).toHaveLength(1));
    await send(DocPageMessage.RequestedAcceptProposal({ alias: "R1", transactionId: "proposal-1" }), () => {
      expect(model().undoable?.alias).toBe("R1");
      expect(refreshes()).toBe(1);
    });

    await send(DocPageMessage.RequestedUndoRequest({ alias: "R1" }), () => {
      expect(model().undoable).toBeNull();
      expect(refreshes()).toBe(2);
      expect(calls.filter((call) => call.url.startsWith("api/proposals?")).length).toBe(3);
    });
    expect(calls.find((call) => call.url === "api/undo")?.body).toEqual({ patch_id: "patch-1" });
  });

  it("round-trips document-level filing through a root-block annotation", async () => {
    const filed: AnnotationsDocument = {
      schemaVersion: 1,
      annotations: [{
        id: "ann-global",
        target: { kind: "block", blockId: DOC.root },
        body: "Rewrite everything",
        intent: "agent-request",
        author: "you",
        status: "open",
        createdAt: "2026-01-01T00:02:00.000Z",
      }],
    };
    routeOverrides.push((call) => {
      if (call.url !== "api/annotations") return;
      annotations = filed;
      return json({ annotation: filed.annotations[0], annotations: filed, hash: "annotations-hash-2" });
    });
    annotations = { schemaVersion: 1, annotations: [] };
    const { model, session, send } = await renderSession();
    await waitFor(() => expect(model().proposalsError).toBeNull());

    // The panel's document dock files a document-level note.
    await send(DocPageMessage.RequestedFileGlobalNote({ body: "Rewrite everything" }), () => expect(refreshes()).toBe(1));

    expect(calls.find((call) => call.url === "api/annotations")?.body).toMatchObject({
      target: { kind: "block", blockId: DOC.root },
      body: "Rewrite everything",
      intent: "agent-request",
    });

    // The refreshed bundle carries the filed annotation: the queue shows it as a document request.
    await waitFor(() =>
      expect(session().requests).toEqual([
        expect.objectContaining({
          annotationId: "ann-global",
          alias: "R1",
          target: { kind: "doc" },
          disposition: "global",
          targetChanged: false,
        }),
      ]));
  });

  it("adds a reply using the linked annotation and refreshes the bundle", async () => {
    const { session, send } = await renderSession();
    await waitFor(() => expect(session().requests).toHaveLength(1));

    await send(DocPageMessage.RequestedReply({ alias: "R1", body: "Please keep it short" }), () => expect(refreshes()).toBe(1));

    expect(calls.find((call) => call.url.includes("/replies"))?.body).toMatchObject({
      path: "guide",
      body: "Please keep it short",
      expected_hash: "annotations-hash",
    });
    expect(calls.some((call) => call.url.includes("ann-1/replies"))).toBe(true);
  });

  it("dismisses a request by resolving its annotation and refetching", async () => {
    routeOverrides.push((call) => {
      if (call.url !== "api/annotations/ann-1/resolve") return;
      return json({ annotations: ANNOTATIONS, hash: "annotations-hash-2" });
    });
    const { model, session, send } = await renderSession();
    await waitFor(() => expect(session().requests).toHaveLength(1));

    await send(DocPageMessage.RequestedDismissRequest({ requestId: "ann-1" }), () => {
      expect(refreshes()).toBe(1);
      expect(calls.filter((call) => call.url.startsWith("api/proposals?")).length).toBe(2);
    });

    expect(calls.find((call) => call.url === "api/annotations/ann-1/resolve")?.body).toMatchObject({
      path: "guide",
      response: "Dismissed from the queue.",
    });
    expect(model().requestErrors.R1).toBeUndefined();
  });
});
