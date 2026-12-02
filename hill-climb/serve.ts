// The docs-system adapter's start command: exports each brief's written page with this checkout's viewer, writes
// the page's evidence into its page folder, then serves the exported sites on $PORT.
//   bun serve.ts      (cwd: the docs-system checkout)
// Env: HILL_CLIMB_BRIEFS (the round's briefs file, each brief with record and dir), HILL_CLIMB_FIXTURES (the page
// folders, <set>/<NN>-<slug>/), HILL_CLIMB_ROUND (the round folder), PORT, and CODECAINE_DOCS_GLOBAL_THEMES (an empty
// folder, so the export snapshots the checkout's own theme). DOCS_REBUILD=0 skips the viewer rebuild.
// Each page goes to <round>/site/<record>/, so the adapter route is /<record>/#/<slug>.
// Evidence per page folder: page.md (the export's markdown), blocks.json (the scorable blocks in reading order),
// lint.json (docs_check's blocking count under this checkout's rules) and metrics.json (the writer's, copied).
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { $ } from "bun";
import { Console, Effect, Schema } from "effect"
import { attempt, io, optionalEnv, requiredEnv, runScript, ScriptFailure } from "../scripts/lib/script-failure.ts";

const Brief = Schema.Struct({
  id: Schema.mutableKey(Schema.Number),
  set: Schema.mutableKey(Schema.String),
  slug: Schema.mutableKey(Schema.String),
  record: Schema.mutableKey(Schema.String),
  dir: Schema.mutableKey(Schema.String)
})
type Brief = typeof Brief.Type
const Block = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  type: Schema.mutableKey(Schema.String),
  text: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Struct({ insert: Schema.mutableKey(Schema.String) }))))),
  children: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String))))
})
type Block = typeof Block.Type
const Doc = Schema.Struct({
  root: Schema.mutableKey(Schema.String),
  blocks: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Block)))
})
type Doc = typeof Doc.Type

// The block groups a judge scores, as in the tool's schema.ts. Other types (canvas, sequence, embeds) are out of scope.
const GROUPS = new Set(["callout", "code", "structured-table", "file-tree", "interaction-surface", "state-shape", "process-outline", "stack", "call-stack", "component-tree", "pseudocode", "file-explorer"]);
const RICH_TEXT = new Set(["paragraph", "heading", "list-item"]);
const groupOf = (type: string) => (RICH_TEXT.has(type) ? "rich-text" : GROUPS.has(type) ? type : null);

/** The in-scope blocks of a page in reading order, which each judge must score. */
function pageBlocks(doc: Doc) {
  const out: { id: string; type: string; group: string; text: string }[] = [];
  const visit = (id: string) => {
    const block = doc.blocks[id];
    if (!block) return;
    const group = id === doc.root ? null : groupOf(block.type);
    if (group) out.push({ id, type: block.type, group, text: (block.text ?? []).map((s) => s.insert).join("").slice(0, 80) });
    for (const child of block.children ?? []) visit(child);
  };
  visit(doc.root);
  return out;
}

const fromApp = (app: string, path: string) => import(join(app, path));

/** The document lint and style gate of the writer's docs_check with task_id. Every finding is introduced: the writer's task made the page. */
const lint = (
  doc: unknown,
  tools: {
    validateDocDocument: (doc: unknown) => { ok: boolean; issues: { message: string }[]; document: unknown };
    lintDocument: (doc: unknown, options: { phase: string }) => { blocking: unknown[]; findings: Finding[] };
    styleGate: (report: unknown) => unknown[];
  },
) =>
  Effect.gen(function* () {
    const parsed = tools.validateDocDocument(doc);
    if (!parsed.ok) return yield* new ScriptFailure({ message: `Invalid doc.json: ${parsed.issues.map((i) => i.message).join("; ")}` });
    const report = tools.lintDocument(parsed.document, { phase: "complete" });
    const gated: unknown[] = tools.styleGate(report);
    return {
      rules: "current rules (no snapshot)", blocking: report.blocking.length + gated.length, styleGate: gated.length,
      findings: report.findings.map((f: Finding) => ({ ruleId: f.ruleId, severity: f.severity, blockId: f.blockId, message: f.message })),
    };
  });
type Finding = { ruleId: string; severity: string; blockId?: string; message: string };

const serve = Effect.gen(function* () {
  const app = process.cwd();
  const briefsFile = yield* requiredEnv("HILL_CLIMB_BRIEFS");
  const briefs = (yield* io(() => readFile(briefsFile, "utf8")).pipe(Effect.flatMap((text) => attempt(() => JSON.parse(text))))) as Brief[];
  const fixtures = yield* requiredEnv("HILL_CLIMB_FIXTURES");
  const site = join(yield* requiredEnv("HILL_CLIMB_ROUND"), "site");
  const port = Number(yield* requiredEnv("PORT"));
  const emptyThemes = yield* requiredEnv("CODECAINE_DOCS_GLOBAL_THEMES");
  yield* io(() => mkdir(emptyThemes, { recursive: true }));
  const rebuildEnv = yield* optionalEnv("DOCS_REBUILD");

  const { useHarfBuzz } = yield* io(() => import(Bun.resolveSync("@codecaine-ai/text-measure/headless", app)));
  yield* io(() => useHarfBuzz().catch(() => console.error("text-measure: HarfBuzz did not load, so layout lints stay approximate")));
  const tools = {
    ...(yield* io(() => fromApp(app, "packages/docs-model/src/doc-schema.ts"))),
    ...(yield* io(() => fromApp(app, "packages/docs-model/src/lint/index.ts"))),
    ...(yield* io(() => fromApp(app, "packages/docs-mcp/src/lint-feedback.ts"))),
  };

  let rebuild = rebuildEnv !== "0";
  for (const b of briefs) {
    const written = join(fixtures, b.set, `${String(b.id).padStart(2, "0")}-${b.slug}`);
    const docJson = join(written, "corpus/docs", b.slug, "doc.json");
    if (!existsSync(join(written, "metrics.json")) || !existsSync(docJson)) return yield* new ScriptFailure({ message: `No finished page for brief ${b.id} in ${written}.` });
    const out = join(site, b.record);
    const exported = yield* io(() => $`bun ${join(app, "packages/docs-cli/src/index.ts")} export --root ${join(written, "corpus/docs")} --out ${out} ${rebuild ? ["--rebuild"] : []}`.cwd(app).quiet().nothrow());
    if (exported.exitCode !== 0) return yield* new ScriptFailure({ message: `Export failed for brief ${b.id}: ${exported.stderr.toString()}` });
    rebuild = false;
    const doc = (yield* io(() => readFile(docJson, "utf8")).pipe(Effect.flatMap((text) => attempt(() => JSON.parse(text))))) as Doc;
    yield* io(async () => {
      await mkdir(b.dir, { recursive: true });
      await copyFile(join(out, "data/markdown", `${b.slug}.md`), join(b.dir, "page.md"));
      await writeFile(join(b.dir, "blocks.json"), JSON.stringify(pageBlocks(doc), null, 2));
    });
    const lintReport = yield* lint(doc, tools);
    yield* io(() => writeFile(join(b.dir, "lint.json"), JSON.stringify(lintReport, null, 2)));
    yield* io(() => copyFile(join(written, "metrics.json"), join(b.dir, "metrics.json")));
    yield* Console.log(`exported brief ${b.id} to ${out}`);
  }

  // The server fetch handler is the HTTP host's callback: it stays async, and Bun.serve is its runner.
  Bun.serve({ port, hostname: "127.0.0.1", async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path === "/") return new Response("ok");
    const target = resolve(site, "." + (path.endsWith("/") ? `${path}index.html` : path));
    // Serve only files inside the exported sites.
    if (!target.startsWith(resolve(site) + sep)) return new Response("Not found", { status: 404 });
    const file = Bun.file(target);
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  } });
  yield* Console.log(`serving ${site} on ${port}`);
});

await runScript(serve);
