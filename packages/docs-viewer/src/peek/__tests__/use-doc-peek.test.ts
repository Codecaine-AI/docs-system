import { describe, expect, it } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import { DOC_REFERENCE_NAVIGATE_EVENT, type DocBundle } from "../peek-state";
import { collapseLegacyOverviewPath, useDocPeek } from "../use-doc-peek";

function bundle(title: string): DocBundle {
  return {
    doc: {
      schemaVersion: 1,
      id: "guide",
      title,
      root: "root",
      blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
    },
  };
}

const staleReplies: [string, DocBundle | Error | null][] = [
  ["an old document", bundle("Old guide")],
  ["an invalid document", { doc: {} }],
  ["a missing document", null],
  ["an error", new Error("Read failed")],
];

it.each(staleReplies)("uses the second click on the same chip when the first read returns %s", async (_label, reply) => {
  const first = Promise.withResolvers<DocBundle | null>();
  const second = Promise.withResolvers<DocBundle | null>();
  const reads = [first.promise, second.promise];
  const navigations: string[] = [];
  const { result, unmount } = renderHook(() =>
    useDocPeek({
      projectId: "docs",
      loadPeek: () => reads.shift() ?? Promise.resolve(null),
      onNavigate: (ref) => navigations.push(ref.path),
    }),
  );
  const click = () => document.dispatchEvent(new CustomEvent(DOC_REFERENCE_NAVIGATE_EVENT, {
    detail: { intent: "peek", ref: { kind: "doc", path: "guide" } },
  }));

  try {
    act(() => { click(); });
    // Deliver the first reply in the same batch as the second click.
    await act(async () => {
      click();
      if (reply instanceof Error) first.reject(reply);
      else first.resolve(reply);
    });
    await act(async () => { second.resolve(bundle("Fresh guide")); });

    const state = result.current.state;
    const title = state.open && state.load.status === "loaded" ? state.load.document.title : null;
    expect({ title, navigations }).toEqual({ title: "Fresh guide", navigations: [] });
  } finally {
    unmount();
  }
});

describe("collapseLegacyOverviewPath", () => {
  it.each([
    ["collapses repeated trailing overview segments and tolerates a trailing slash", () => {
      expect(collapseLegacyOverviewPath("10-guide/00-overview")).toBe("10-guide");
      expect(collapseLegacyOverviewPath("10-guide/00-overview/00-overview/")).toBe("10-guide");
    }],
    ["leaves bare, mid-path, and differently-cased segments unchanged", () => {
      expect(collapseLegacyOverviewPath("00-overview")).toBe("00-overview");
      expect(collapseLegacyOverviewPath("00-overview/")).toBe("00-overview/");
      expect(collapseLegacyOverviewPath("a/00-overview/b")).toBe("a/00-overview/b");
      expect(collapseLegacyOverviewPath("a/00-Overview")).toBe("a/00-Overview");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});
