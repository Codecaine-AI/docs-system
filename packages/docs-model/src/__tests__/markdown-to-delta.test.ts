import { describe, expect, it } from "bun:test";
import { inlineToDelta } from "../markdown-to-delta";

const repoRoot = process.cwd();
const docPath = "docs/00-foundation/00-overview.mdx";

describe("inlineToDelta", () => {
  it.each([
    ["returns empty spans and no warnings for empty input", () => {
      expect(inlineToDelta("", { docPath, repoRoot })).toEqual({ spans: [], warnings: [] });
    }],
    ["returns one unattributed span for plain text", () => {
      expect(inlineToDelta("plain text only", { docPath, repoRoot })).toEqual({
        spans: [{ insert: "plain text only" }],
        warnings: [],
      });
    }],
    ["parses bold in isolation", () => {
      expect(inlineToDelta("before **bold** after", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "before " },
          { insert: "bold", attributes: { bold: true } },
          { insert: " after" },
        ],
        warnings: [],
      });
    }],
    ["parses asterisk italic in isolation", () => {
      expect(inlineToDelta("before *italic* after", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "before " },
          { insert: "italic", attributes: { italic: true } },
          { insert: " after" },
        ],
        warnings: [],
      });
    }],
    ["parses underscore italic in isolation", () => {
      expect(inlineToDelta("before _italic_ after", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "before " },
          { insert: "italic", attributes: { italic: true } },
          { insert: " after" },
        ],
        warnings: [],
      });
    }],
    ["parses strike in isolation", () => {
      expect(inlineToDelta("before ~~strike~~ after", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "before " },
          { insert: "strike", attributes: { strike: true } },
          { insert: " after" },
        ],
        warnings: [],
      });
    }],
    ["parses inline code in isolation", () => {
      expect(inlineToDelta("before `const x = 1` after", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "before " },
          { insert: "const x = 1", attributes: { code: true } },
          { insert: " after" },
        ],
        warnings: [],
      });
    }],
    ["merges attrs for bold and strike combined", () => {
      expect(inlineToDelta("**bold ~~both~~ bold**", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "bold ", attributes: { bold: true } },
          { insert: "both", attributes: { bold: true, strike: true } },
          { insert: " bold", attributes: { bold: true } },
        ],
        warnings: [],
      });
    }],
    ["keeps code spans verbatim and atomic inside surrounding emphasis", () => {
      expect(inlineToDelta("**before `*literal*` after**", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "before ", attributes: { bold: true } },
          { insert: "*literal*", attributes: { code: true } },
          { insert: " after", attributes: { bold: true } },
        ],
        warnings: [],
      });
    }],
    ["preserves whitespace inside marked spans exactly", () => {
      expect(inlineToDelta("x**  leading  middle\ttrailing  **y", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "x" },
          { insert: "  leading  middle\ttrailing  ", attributes: { bold: true } },
          { insert: "y" },
        ],
        warnings: [],
      });
    }],
    ["parses a mixed real-world sentence with marks and link", () => {
      expect(
        inlineToDelta("Ship **bold and _nested_** text, `code`, ~~old~~, and [purpose](./10-purpose.mdx).", {
          docPath,
          repoRoot,
        }),
      ).toEqual({
        spans: [
          { insert: "Ship " },
          { insert: "bold and ", attributes: { bold: true } },
          { insert: "nested", attributes: { bold: true, italic: true } },
          { insert: " text, " },
          { insert: "code", attributes: { code: true } },
          { insert: ", " },
          { insert: "old", attributes: { strike: true } },
          { insert: ", and " },
          {
            insert: "purpose",
            attributes: {
              reference: { kind: "doc", path: "docs/00-foundation/10-purpose.mdx", label: "purpose" },
            },
          },
          { insert: "." },
        ],
        warnings: [],
      });
    }],
    ["merges attrs for bold containing italic", () => {
      expect(inlineToDelta("**bold *both* bold**", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "bold ", attributes: { bold: true } },
          { insert: "both", attributes: { bold: true, italic: true } },
          { insert: " bold", attributes: { bold: true } },
        ],
        warnings: [],
      });
    }],
    ["merges attrs for italic containing bold", () => {
      expect(inlineToDelta("*italic **both** italic*", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "italic ", attributes: { italic: true } },
          { insert: "both", attributes: { bold: true, italic: true } },
          { insert: " italic", attributes: { italic: true } },
        ],
        warnings: [],
      });
    }],
    ["keeps stray single asterisk literal without corrupting surrounding text", () => {
      expect(inlineToDelta("a stray * marker", { docPath, repoRoot })).toEqual({
        spans: [{ insert: "a stray * marker" }],
        warnings: [],
      });
    }],
    ["keeps stray double asterisk literal without corrupting surrounding text", () => {
      expect(inlineToDelta("a stray ** marker", { docPath, repoRoot })).toEqual({
        spans: [{ insert: "a stray ** marker" }],
        warnings: [],
      });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it.each([
    ["keeps external links as plain link attributes", () => {
      expect(inlineToDelta("read [site](https://example.com)", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "read " },
          { insert: "site", attributes: { link: "https://example.com" } },
        ],
        warnings: [],
      });
    }],
    ["classifies doc links as doc references", () => {
      expect(inlineToDelta("read [purpose](./10-purpose.mdx)", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "read " },
          {
            insert: "purpose",
            attributes: {
              reference: { kind: "doc", path: "docs/00-foundation/10-purpose.mdx", label: "purpose" },
            },
          },
        ],
        warnings: [],
      });
    }],
    ["adds doc anchor as section", () => {
      expect(inlineToDelta("[purpose](./10-purpose.mdx#some-heading)", { docPath, repoRoot })).toEqual({
        spans: [
          {
            insert: "purpose",
            attributes: {
              reference: {
                kind: "doc",
                path: "docs/00-foundation/10-purpose.mdx",
                section: "some-heading",
                label: "purpose",
              },
            },
          },
        ],
        warnings: [],
      });
    }],
    ["keeps mailto links plain", () => {
      expect(inlineToDelta("[email](mailto:test@example.com)", { docPath, repoRoot })).toEqual({
        spans: [{ insert: "email", attributes: { link: "mailto:test@example.com" } }],
        warnings: [],
      });
    }],
    ["keeps image-like links plain", () => {
      expect(inlineToDelta("[asset](./diagram.svg)", { docPath, repoRoot })).toEqual({
        spans: [{ insert: "asset", attributes: { link: "./diagram.svg" } }],
        warnings: [],
      });
    }],
    ["classifies source links as source references", () => {
      expect(inlineToDelta("see [schema](../../apps/frontend/src/lib/docs-model/doc-schema.ts)", { docPath, repoRoot })).toEqual({
        spans: [
          { insert: "see " },
          {
            insert: "schema",
            attributes: {
              reference: { kind: "source", path: "apps/frontend/src/lib/docs-model/doc-schema.ts", label: "schema" },
            },
          },
        ],
        warnings: [],
      });
    }],
    ["adds numeric source anchor as line number", () => {
      expect(inlineToDelta("[schema](../../apps/frontend/src/lib/docs-model/doc-schema.ts#L42)", { docPath, repoRoot })).toEqual({
        spans: [
          {
            insert: "schema",
            attributes: {
              reference: {
                kind: "source",
                path: "apps/frontend/src/lib/docs-model/doc-schema.ts",
                line: 42,
                label: "schema",
              },
            },
          },
        ],
        warnings: [],
      });
    }],
    ["adds non-numeric source anchor as symbol", () => {
      expect(inlineToDelta("[schema](../../apps/frontend/src/lib/docs-model/doc-schema.ts#myFunction)", { docPath, repoRoot })).toEqual({
        spans: [
          {
            insert: "schema",
            attributes: {
              reference: {
                kind: "source",
                path: "apps/frontend/src/lib/docs-model/doc-schema.ts",
                symbol: "myFunction",
                label: "schema",
              },
            },
          },
        ],
        warnings: [],
      });
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("keeps underscores inside words as text", () => {
    const text = "Set MAX_ROWS, row__rule and https://x.dev/a_b_c now";
    expect(inlineToDelta(text).spans).toEqual([{ insert: text }]);
    expect(inlineToDelta("(_MAX_ROWS_)").spans).toEqual([
      { insert: "(" },
      { insert: "MAX_ROWS", attributes: { italic: true } },
      { insert: ")" },
    ]);
  });

  it.each([
    ["(see [Foo](https://e.org/Foo_(bar)))", "https://e.org/Foo_(bar)", ")"],
    ["(see [Foo](https://e.org/a))", "https://e.org/a", ")"],
    ["(see [Foo](https://e.org/a(b) and (c)", "https://e.org/a(b", " and (c)"],
  ])("ends the link URL at its balancing parenthesis: %s", (markdown, link, rest) => {
    expect(inlineToDelta(markdown).spans).toEqual([{ insert: "(see " }, { insert: "Foo", attributes: { link } }, { insert: rest }]);
  });

  it("warns for ambiguous extensionless relative paths and keeps them plain", () => {
    const result = inlineToDelta("[folder](../some-folder)", { docPath, repoRoot });

    expect(result.spans).toEqual([{ insert: "folder", attributes: { link: "../some-folder" } }]);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toBe('Unclassifiable internal-looking link target: "../some-folder"');
  });
});
