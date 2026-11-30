import { describe, expect, it } from "bun:test";
import type { SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import {
  CLOSED_PEEK_STATE,
  docPeekReducer,
  type DocPeekState,
} from "../peek-state";

const refA: SpectreRef = { kind: "doc", path: "guides/a", label: "Doc A" };
const refB: SpectreRef = { kind: "doc", path: "guides/b", label: "Doc B" };

const docA: DocDocument = {
  schemaVersion: 1,
  id: "doc-a",
  title: "Doc A",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: [] },
  },
};

const firstRequest = Symbol();
const secondRequest = Symbol();

function openOn(ref: SpectreRef): DocPeekState {
  return docPeekReducer(CLOSED_PEEK_STATE, { type: "open", ref, requestId: firstRequest });
}

describe("docPeekReducer", () => {
  it.each([
    ["open from closed starts loading the ref", () => {
      const state = openOn(refA);
      expect(state).toEqual({ open: true, ref: refA, requestId: firstRequest, load: { status: "loading" } });
    }],
    ["open while open loads the replacement target", () => {
      const first = openOn(refA);
      const replaced = docPeekReducer(first, { type: "open", ref: refB, requestId: secondRequest });
      expect(replaced).toEqual({ open: true, ref: refB, requestId: secondRequest, load: { status: "loading" } });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("close returns the closed state", () => {
    expect(docPeekReducer(openOn(refA), { type: "close" })).toEqual(CLOSED_PEEK_STATE);
  });

  it("load-success for the current request stores the document", () => {
    const loaded = docPeekReducer(openOn(refA), {
      type: "load-success",
      requestId: firstRequest,
      document: docA,
      documentPath: "guides/a/doc.json",
    });
    expect(loaded).toEqual({
      open: true,
      ref: refA,
      requestId: firstRequest,
      load: { status: "loaded", document: docA, documentPath: "guides/a/doc.json" },
    });
  });

  it("drops a stale load-success after the request was replaced", () => {
    const replaced = docPeekReducer(openOn(refA), { type: "open", ref: refB, requestId: secondRequest });
    const afterStale = docPeekReducer(replaced, {
      type: "load-success",
      requestId: firstRequest,
      document: docA,
    });
    expect(afterStale).toBe(replaced);
  });

  it("drops load results while closed", () => {
    expect(
      docPeekReducer(CLOSED_PEEK_STATE, { type: "load-success", requestId: firstRequest, document: docA }),
    ).toBe(CLOSED_PEEK_STATE);
    expect(
      docPeekReducer(CLOSED_PEEK_STATE, { type: "load-error", requestId: firstRequest, message: "nope" }),
    ).toBe(CLOSED_PEEK_STATE);
  });

  it("load-error for the current request stores the message", () => {
    const errored = docPeekReducer(openOn(refA), {
      type: "load-error",
      requestId: firstRequest,
      message: "Doc not found.",
    });
    expect(errored.open && errored.load).toEqual({ status: "error", message: "Doc not found." });
  });
});
