"use client";

import { describe, expect, it } from "bun:test";
import type { Static, TObject } from "@sinclair/typebox";
import type { DocBlock } from "../../../doc-schema";
import { checkParams } from "../../define";
import type { ComponentActionResult, ComponentAction } from "../../types";
import { checkStateProps } from "../../validate";
import { addEntry } from "../actions/add-entry";
import { removeEntry } from "../actions/remove-entry";
import { updateEntry } from "../actions/update-entry";

function explorerBlock(): DocBlock {
  return {
    id: "fe",
    type: "file-explorer",
    props: {
      title: "Touched files",
      maxRows: 6,
      entries: [
        { path: "src/a.ts", note: "alpha", change: "added" },
        { path: "src/b.ts" },
        { path: "docs/" },
      ],
    },
    children: [],
  };
}

function run<P extends TObject>(
  action: ComponentAction<P>,
  block: DocBlock,
  params: Record<string, unknown>,
): ComponentActionResult {
  const before = JSON.stringify(block);
  const issues = checkParams(action, params);
  const result = issues.length > 0
    ? { ok: false as const, issues }
    : "apply" in action
      ? action.apply(block, params as Static<P>)
      : { ok: false as const, issues: [] };
  expect(JSON.stringify(block)).toBe(before);
  return result;
}

/** Ok results patch only `entries`, and the merged props still pass the state schema. */
function mustOk(result: ComponentActionResult, block = explorerBlock()): Record<string, unknown> {
  if (!result.ok) throw new Error(`Expected ok, got issues: ${JSON.stringify(result.issues)}`);
  expect(Object.keys(result.props)).toEqual(["entries"]);
  expect(checkStateProps("file-explorer", { ...block.props, ...result.props })).toEqual([]);
  return result.props;
}

function mustFail(result: ComponentActionResult, path: string, message?: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.issues.map((issue) => issue.path)).toContain(path);
  if (message !== undefined) expect(result.issues).toContainEqual({ path, message });
}

describe("file-explorer.addEntry", () => {
  it("appends an entry with note and change badge", () => {
    const props = mustOk(run(addEntry, explorerBlock(), { path: "src/c.ts", note: "new", change: "added" }));
    expect((props.entries as unknown[]).at(-1)).toEqual({ path: "src/c.ts", note: "new", change: "added" });
    expect(props.entries as unknown[]).toHaveLength(4);
  });

  it.each([
    ["rejects a duplicate path", () => {
      mustFail(
        run(addEntry, explorerBlock(), { path: "src/a.ts" }),
        "$.params.path",
        'File-explorer entry "src/a.ts" already exists.',
      );
    }],
    ["rejects the malformed path ./src/x.ts", () => {
      mustFail(run(addEntry, explorerBlock(), { path: "./src/x.ts" }), "$.params.path");
    }],
    ["rejects the malformed path /src/x.ts", () => {
      mustFail(run(addEntry, explorerBlock(), { path: "/src/x.ts" }), "$.params.path");
    }],
    ["rejects the malformed path src//x.ts", () => {
      mustFail(run(addEntry, explorerBlock(), { path: "src//x.ts" }), "$.params.path");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("rejects an unknown change marker through checkParams", () => {
    mustFail(run(addEntry, explorerBlock(), { path: "src/c.ts", change: "edited" }), "$.params.change");
  });

  it("adds an entry with a roster color and rejects any other color", () => {
    const props = mustOk(run(addEntry, explorerBlock(), { path: "packages/", color: "violet" }));
    expect((props.entries as unknown[]).at(-1)).toEqual({ path: "packages/", color: "violet" });
    mustFail(run(addEntry, explorerBlock(), { path: "packages/", color: "magenta" }), "$.params.color");
  });
});

describe("file-explorer.removeEntry", () => {
  it("removes the entry with the exact path", () => {
    const props = mustOk(run(removeEntry, explorerBlock(), { path: "src/b.ts" }));
    expect(props.entries).toEqual([{ path: "src/a.ts", note: "alpha", change: "added" }, { path: "docs/" }]);
  });

  it("rejects a missing entry", () => {
    mustFail(
      run(removeEntry, explorerBlock(), { path: "src/nope.ts" }),
      "$.params.path",
      'File-explorer entry "src/nope.ts" does not exist.',
    );
  });
});

describe("file-explorer.updateEntry", () => {
  it.each([
    ["renames in place and records the rename", () => {
      const props = mustOk(
        run(updateEntry, explorerBlock(), { path: "src/a.ts", newPath: "src/a2.ts", change: "renamed", from: "src/a.ts" }),
      );
      expect((props.entries as unknown[])[0]).toEqual({
        path: "src/a2.ts",
        note: "alpha",
        change: "renamed",
        from: "src/a.ts",
      });
    }],
    ["clears note, change and from when null is passed", () => {
      const block = explorerBlock();
      block.props.entries = [{ path: "src/a.ts", note: "alpha", change: "renamed", from: "src/old-a.ts" }];
      const props = mustOk(run(updateEntry, block, { path: "src/a.ts", note: null, change: null, from: null }), block);
      expect(props.entries).toEqual([{ path: "src/a.ts" }]);
    }],
    ["sets and clears a color", () => {
      const set = mustOk(run(updateEntry, explorerBlock(), { path: "docs/", color: "orange" }));
      expect((set.entries as unknown[])[2]).toEqual({ path: "docs/", color: "orange" });
      const block = explorerBlock();
      block.props.entries = set.entries;
      const cleared = mustOk(run(updateEntry, block, { path: "docs/", color: null }), block);
      expect((cleared.entries as unknown[])[2]).toEqual({ path: "docs/" });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("rejects a newPath collision and a malformed newPath", () => {
    mustFail(
      run(updateEntry, explorerBlock(), { path: "src/a.ts", newPath: "src/b.ts" }),
      "$.params.newPath",
      'File-explorer entry "src/b.ts" already exists.',
    );
    mustFail(run(updateEntry, explorerBlock(), { path: "src/a.ts", newPath: "./src/z.ts" }), "$.params.newPath");
  });

  it("rejects a missing entry", () => {
    mustFail(
      run(updateEntry, explorerBlock(), { path: "src/nope.ts", note: "x" }),
      "$.params.path",
      'File-explorer entry "src/nope.ts" does not exist.',
    );
  });
});

it("removes only the first matching path from a legacy list with duplicates", () => {
  const block = explorerBlock();
  block.props.entries = [
    { path: "src/a.ts", note: "First entry" },
    { path: "src/b.ts" },
    { path: "src/a.ts", note: "Second entry" },
  ];
  const props = mustOk(run(removeEntry, block, { path: "src/a.ts" }), block);
  expect(props.entries).toEqual([
    { path: "src/b.ts" },
    { path: "src/a.ts", note: "Second entry" },
  ]);
});
