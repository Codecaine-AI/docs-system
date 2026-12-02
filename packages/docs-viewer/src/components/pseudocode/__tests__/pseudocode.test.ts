import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "bun:test";
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import type { DocBlockRenderContext } from "../../../render/block-registry";
import { descriptors } from "../descriptor";
import { PseudocodeGrid } from "../PseudocodeGrid";
import { mountComponent, mountView } from "../../../effect-ui/testing/mount";

const RENDER_CTX: DocBlockRenderContext = {
  renderText: () => null,
  renderChildren: () => null,
  renderMarkdown: () => null,
};

const unmounts: Array<() => Promise<void>> = [];
const cleanup = async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
};
afterEach(cleanup);

async function renderPseudocode(text: string, props: Record<string, unknown> = {}) {
  const block: DocBlock = { id: "p", type: "pseudocode", props, text: [{ insert: text }], children: [] };
  const mounted = await mountView((h) => descriptors[0]!.render(h, block, RENDER_CTX));
  unmounts.push(mounted.unmount);
  return [...document.querySelectorAll(".docs-pseudo-row")].map((row) => ({
    number: row.querySelector(".docs-pseudo-num")?.textContent,
    code: row.querySelector(".docs-pseudo-code")?.textContent,
    comment: row.querySelector(".docs-pseudo-comment")?.textContent ?? null,
    diff: row.getAttribute("data-code-diff"),
    html: row.innerHTML,
  }));
}

const PSEUDO = [
  "annotationLineRuns(lineCount, annotations)",
  "  for each annotation in annotations // walk the input",
  '    emit row(entry, "a // b") // one row per entry',
  "// a full-line comment stays in place",
  "else",
  "return rows",
].join("\n");

describe("pseudocode block", () => {
  it("hangs a wrapped line's continuation 4ch past that line's own indent, twice the nesting step", async () => {
    await renderPseudocode("render(block)\n    return lane div(data-doc-lane = docBlockLaneName(layout), class = classes(layout))");
    const rows = [...document.querySelectorAll<HTMLElement>(".docs-pseudo-row")];
    // Each row carries its indent, so its wrapped text hangs under its own code, not at the left edge.
    expect(rows.map((row) => row.style.getPropertyValue("--docs-pseudo-indent"))).toEqual(["0ch", "4ch"]);
    const css = readFileSync(new URL("../../../styles/code.css", import.meta.url), "utf8");
    expect(css).toContain("--docs-pseudo-hang: calc(var(--docs-pseudo-indent, 0ch) + var(--docs-pseudo-continuation, 4ch));");
    expect(css).toContain("padding-left: calc(var(--docs-code-pad-x, var(--ds-space-3)) + var(--docs-pseudo-hang));\n  text-indent: calc(-1 * var(--docs-pseudo-hang));");
  });

  it("keeps every character of every line without diff, with trailing comments in their own column", async () => {
    const rows = await renderPseudocode(PSEUDO);
    expect(rows.map((row) => row.number)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(rows.map((row) => [row.code, row.comment])).toEqual([
      ["annotationLineRuns(lineCount, annotations)", null],
      ["  for each annotation in annotations", "// walk the input"],
      ['    emit row(entry, "a // b")', "// one row per entry"],
      ["// a full-line comment stays in place", null],
      ["else", null],
      ["return rows", null],
    ]);
    expect(rows.every((row) => row.diff === null)).toBe(true);
  });

  it.each([
    ["highlights control words, calls, properties and arrows", async () => {
      const [row] = await renderPseudocode("for each line in entry.lines -> emit row(line)");
      expect(row!.html).toContain('<span class="hljs-keyword hljs-control">each</span>');
      expect(row!.html).toContain('<span class="hljs-property">lines</span>');
      expect(row!.html).toContain('<span class="hljs-operator">-&gt;</span>');
      expect(row!.html).toContain('<span class="hljs-title function_">row</span>');
    }],
    ["leaves plain-English words, file names and range ends uncolored", async () => {
      const rows = await renderPseudocode([
        'if path starts with "docs/", in any case and not empty -> stop',
        "the text from word to end, then done",
        "write metrics.failed.json",
        "push cell[cursor..index]",
        'path = path with every "\\" replaced by "/" // backslash',
      ].join("\n"));
      const colored = (html: string) => [...html.matchAll(/<span class="hljs-([\w -]+)">([^<]*)<\/span>/g)].filter((m) => !m[1]!.includes("comment")).map((m) => m[2]);
      expect(colored(rows[0]!.html)).toEqual(["if", '"docs/"', "-&gt;", "stop"]);
      expect(colored(rows[1]!.html)).toEqual([]);
      // Only the opening verb takes a color: the file name and the range stay plain.
      expect(colored(rows[2]!.html)).toEqual(["write"]);
      expect(colored(rows[3]!.html)).toEqual(["push"]);
      // "\" is a whole string, so the text after it stays plain and the comment still splits off.
      expect(colored(rows[4]!.html)).toEqual(['"\\"', '"/"']);
      expect(rows[4]!.comment).toBe("// backslash");
    }],
    ["colors a control word only where it starts a statement", async () => {
      const rows = await renderPseudocode([
        "add 1 to the count for part.name",
        "input = the input tokens, or 0 if missing",
        "condition words = if, unless, until",
        "else if done -> return none",
        "  if between holds then -> skip",
      ].join("\n"));
      const control = (html: string) => [...html.matchAll(/<span class="hljs-keyword hljs-control">(\w+)<\/span>/g)].map((m) => m[1]);
      expect(rows.map((row) => control(row.html))).toEqual([[], [], [], ["else", "if", "return"], ["if", "skip"]]);
    }],
    ["colors the verb that opens a step, and never a verb inside a string, comment, name or sentence", async () => {
      const rows = await renderPseudocode([
        "set parent to the path without its last part",
        '  replace each backslash in path with "/"',
        "    if parent is empty -> leave the loop",
        "add the text, then remove every trailing slash",
        "else append the span to spans",
        'emit "set the value" // set it before the loop',
        "setParent(path)",
        "set = 1",
        "the set of names",
        "if set is empty -> return",
      ].join("\n"));
      const verbs = (html: string) => [...html.matchAll(/<span class="hljs-verb">(\w+)<\/span>/g)].map((m) => m[1]);
      expect(rows.map((row) => verbs(row.html))).toEqual([["set"], ["replace"], [], ["add", "remove"], ["append"], [], [], [], [], []]);
      expect(rows[2]!.html).toContain('<span class="hljs-keyword hljs-control">leave</span>');
      expect(rows[6]!.html).toContain('<span class="hljs-title function_">setParent</span>');
    }],
    ["colors a method call as a call, not as a property", async () => {
      const [row] = await renderPseudocode("event = JSON.parse(line)");
      expect(row!.html).toContain('JSON.<span class="hljs-title function_">parse</span>(line)');
    }],
    ["colors a method call whose name is also a file extension, and leaves a file name plain", async () => {
      const [call, log, file] = await renderPseudocode(["body = response.json()", "console.log(value)", "write metrics.json"].join("\n"));
      expect(call!.html).toContain('response.<span class="hljs-title function_">json</span>()');
      expect(log!.html).toContain('console.<span class="hljs-title function_">log</span>(value)');
      expect(file!.html).not.toMatch(/hljs-(property|title)/);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("marks a function header line that opens an indented body, and only that line", async () => {
    await renderPseudocode(["parseTranscript(jsonl)", "  count = 0", "  record(line)", "", "helper(x)"].join("\n"));
    const rows = [...document.querySelectorAll(".docs-pseudo-row")];
    expect(rows.map((row) => row.hasAttribute("data-pseudo-header"))).toEqual([true, false, false, false, false]);
  });

  it("keeps a row's comment placement when the grid renders again with the same rows", async () => {
    const html = '<div class="docs-pseudo-row"><span class="docs-pseudo-code">step</span><span class="docs-pseudo-comment">// why</span></div>';
    const mounted = await mountComponent(PseudocodeGrid, { html, diff: false });
    unmounts.push(mounted.unmount);
    const row = document.querySelector(".docs-pseudo-row")!;
    row.setAttribute("data-note-below", "");
    await mounted.setProps({ html, diff: false });
    expect(document.querySelector(".docs-pseudo-row")).toBe(row);
    expect(row.hasAttribute("data-note-below")).toBe(true);
  });

  it("reads the leading +/-/space column as diff marks only with diff on", async () => {
    const code = [" keep()", "-old()", "+new()"].join("\n");
    expect((await renderPseudocode(code, { diff: true })).map((row) => [row.diff, row.code])).toEqual([
      [null, "keep()"],
      ["del", "old()"],
      ["add", "new()"],
    ]);
    await cleanup();
    expect((await renderPseudocode(code)).map((row) => [row.diff, row.code])).toEqual([
      [null, " keep()"],
      [null, "-old()"],
      [null, "+new()"],
    ]);
  });

  it("heads the panel with the pseudocode tile and label, and diffs with +/− signs whose strike skips the indent", async () => {
    const code = [" keep()", "-  old(x) // gone", "+  new(x)"].join("\n");
    await renderPseudocode(code, { diff: true });

    const header = document.querySelector("[data-code-header]")!;
    expect(header.querySelector("[data-code-tile]")?.getAttribute("data-code-tile")).toBe("pseudocode");
    expect(header.querySelector("[data-code-lang]")?.textContent).toBe("pseudocode");

    const row = (mark: string) => document.querySelector(`.docs-pseudo-row[data-code-diff="${mark}"]`)!;
    // A true minus sign (U+2212) pairs with the plus.
    expect(row("del").querySelector(".docs-pseudo-sign")?.textContent).toBe("\u2212");
    expect(row("add").querySelector(".docs-pseudo-sign")?.textContent).toBe("+");

    // The removed line's code cell: the bare indent, then everything after
    // it wrapped in .docs-pseudo-body (the strike target); the trailing
    // comment stays in its own column.
    const cell = row("del").querySelector(".docs-pseudo-code")!;
    expect(cell.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(cell.firstChild?.textContent).toBe("  ");
    const body = cell.querySelector(":scope > .docs-pseudo-body")!;
    expect(body.textContent).toBe("old(x)");
    expect(cell.lastElementChild).toBe(body);
    expect(row("del").querySelector(".docs-pseudo-comment")?.textContent).toBe("// gone");
  });

});
