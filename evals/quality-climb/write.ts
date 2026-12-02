// The fixed writer: one Claude Code run per brief (Opus 5.5, medium effort) that writes one new page
// in a scratch corpus through this worktree's docs MCP only, plus Read on the brief's source files as of SOURCE_REF.
// The UI Hill Climb tool calls it on a writer round, through hill-climb/adapter.json:
//   bun evals/quality-climb/write.ts --briefs <round briefs file> --out <fixtures dir> [--concurrency 3]
// Each brief's page goes to <out>/<set>/<NN>-<slug>/ with its corpus, writer.jsonl, metrics.json and page.json.
// A page whose metrics.json exists is kept, so a crashed write resumes.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { $ } from "bun";
import { SETS, type Brief } from "./schema";
import { Config, Console, Data, Effect, Option, Schema } from "effect"

/** A step of the writer round failed: a missing source, a failed write, a refused stop. The message is what the round reports. */
export class WriterFailure extends Data.TaggedError("WriterFailure")<{ readonly message: string }> {}

/** Runs a Promise step in the Effect error channel. A rejection becomes a WriterFailure with the same message. */
const io = <A>(run: () => PromiseLike<A>): Effect.Effect<A, WriterFailure> =>
  Effect.tryPromise({
    try: async () => run(),
    catch: (cause) => new WriterFailure({ message: cause instanceof Error ? cause.message : String(cause) }),
  });

/** An env var of this process through Config, or undefined when unset or empty. */
const envValue = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(Effect.map((value) => Option.getOrUndefined(value) || undefined), Effect.orDie);

export const REPO = resolve(import.meta.dir, "../..");
export const WRITER = { model: "claude-opus-5-5", effort: "medium" } as const;
const WRITER_TIMEOUT_MS = 45 * 60_000;

export const WriterMetrics = Schema.Struct({
  briefId: Schema.mutableKey(Schema.Number),
  model: Schema.mutableKey(Schema.String),
  effort: Schema.mutableKey(Schema.String),
  exitCode: Schema.mutableKey(Schema.NullOr(Schema.Number)),
  isError: Schema.mutableKey(Schema.Boolean),
  toolCalls: Schema.mutableKey(Schema.Number),
  toolCallsByName: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Number))),
  tokens: Schema.mutableKey(Schema.Struct({ input: Schema.mutableKey(Schema.Number), output: Schema.mutableKey(Schema.Number), cacheCreation: Schema.mutableKey(Schema.Number), cacheRead: Schema.mutableKey(Schema.Number), total: Schema.mutableKey(Schema.Number) })),
  costUsd: Schema.mutableKey(Schema.Number),
  durationMs: Schema.mutableKey(Schema.Number),
  numTurns: Schema.mutableKey(Schema.Number),
  result: Schema.mutableKey(Schema.String)
})
export type WriterMetrics = typeof WriterMetrics.Type

/** The parent session's environment without the variables that tie a child `claude` to this session (they make it hang). */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !/^CLAUDE_CODE_|^CLAUDECODE$/.test(key)) env[key] = value;
  return { ...env, ...extra };
}

// Stays async: an exported Promise API of the writer round; it has no failure to type.
/**
 * A settings file holding only the user's API auth, so a child `claude` can run with `--setting-sources ""`:
 * no user CLAUDE.md, hooks, plugins or skills reach the writer or the Opus judge.
 */
export async function authSettings(dir: string): Promise<string[]> {
  const user = JSON.parse(await readFile(join(homedir(), ".claude/settings.json"), "utf8").catch(() => "{}"));
  const auth: Record<string, unknown> = {};
  if (user.apiKeyHelper) auth.apiKeyHelper = user.apiKeyHelper;
  if (user.env?.ANTHROPIC_BASE_URL) auth.env = { ANTHROPIC_BASE_URL: user.env.ANTHROPIC_BASE_URL };
  if (Object.keys(auth).length === 0) return [];
  const file = join(dir, "claude-auth.json");
  await writeFile(file, JSON.stringify(auth), { mode: 0o600 });
  return ["--settings", file];
}

/**
 * The environment that runs the docs MCP and daemon of `root` (this worktree by default) in their own state folder.
 * The daemon reads sibling Core repos at docs-mcp/../../.. (canvas, sequence, annotations). A worktree outside
 * a Core checkout gets that layout as symlinks to its own repo and its external/ submodules.
 */
export const docsMcpEnvEffect = Effect.fn("docsMcpEnv")(function* (stateDir: string, root = REPO) {
  const env: Record<string, string> = { CODECAINE_DOCS_STATE_DIR: stateDir };
  if (existsSync(join(root, "../canvas/packages/canvas"))) return env;
  const core = join(root, ".tmp/quality-climb/core-layout");
  yield* io(() => mkdir(core, { recursive: true }));
  const links: Record<string, string> = { "docs-system": root, canvas: "external/canvas", sequence: "external/sequence", annotations: "external/annotations" };
  // Writers start at once, so another one can make a link between the check and the symlink call.
  for (const [name, target] of Object.entries(links)) {
    if (!existsSync(join(core, name))) yield* io(() => symlink(resolve(root, target), join(core, name)).catch((error) => (error.code === "EEXIST" ? undefined : Promise.reject(error))));
  }
  return { ...env, CODECAINE_DOCS_PACKAGE_ROOT: join(core, "docs-system/packages/docs-mcp") } as Record<string, string>;
});
export async function docsMcpEnv(stateDir: string, root = REPO): Promise<Record<string, string>> {
  return Effect.runPromise(docsMcpEnvEffect(stateDir, root));
}

/**
 * The commit writers and judges read every repo source from (main when the lane climb started, which holds evals/).
 * Climb commits never change what a brief describes. It shares the lint-ref snapshot folder.
 */
export const SOURCE_REF = "ef186cd44825c69e19eab505ab7b3bcc3dad7f03";
export const SOURCE_ROOT = join(REPO, ".tmp/quality-climb/lint-rules", SOURCE_REF);

/** Every source as an absolute path. Repo sources are relative to the repo root at SOURCE_REF. Absolute sources stay as they are. */
export const sourcePaths = (brief: Brief) => brief.sources.map((s) => resolve(SOURCE_ROOT, s));

/**
 * The checkout that holds SOURCE_REF: this one, or HILL_CLIMB_TARGET when this one lacks it. A climb's builder repo has one
 * root commit and no history, and the climb driver names the target checkout in HILL_CLIMB_TARGET.
 */
export const sourceRepoEffect = Effect.fn("sourceRepo")(function* () {
  const target = yield* envValue("HILL_CLIMB_TARGET");
  const repos = [REPO, target].filter((r): r is string => !!r);
  const repo = repos.find((r) => Bun.spawnSync(["git", "-C", r, "cat-file", "-e", `${SOURCE_REF}^{tree}`]).exitCode === 0);
  if (!repo) return yield* new WriterFailure({ message: `No checkout has SOURCE_REF ${SOURCE_REF}. Looked in ${repos.join(" and ")}.` });
  return repo;
});
export function sourceRepo(): string {
  return Effect.runSync(sourceRepoEffect());
}

/** Unpacks each repo source of `briefs` that the snapshot lacks from SOURCE_REF. */
export const freezeSourcesEffect = Effect.fn("freezeSources")(function* (briefs: Brief[]) {
  const missing = [...new Set(briefs.flatMap((b) => b.sources).filter((s) => !isAbsolute(s) && !existsSync(join(SOURCE_ROOT, s))))];
  if (missing.length === 0) return;
  yield* io(() => mkdir(SOURCE_ROOT, { recursive: true }));
  const repo = yield* sourceRepoEffect();
  yield* io(() => $`git -C ${repo} archive ${SOURCE_REF} ${missing} | tar -x -f - -C ${SOURCE_ROOT}`.quiet());
  // In a pipe, a tar that reads no input can exit 0 (bsdtar on macOS does), so check the files.
  const still = missing.filter((s) => !existsSync(join(SOURCE_ROOT, s)));
  if (still.length) return yield* new WriterFailure({ message: `After unpacking ${SOURCE_REF}, ${still.length} brief source(s) are still missing: ${still.join(", ")}.` });
});
export async function freezeSources(briefs: Brief[]): Promise<void> {
  return Effect.runPromise(freezeSourcesEffect(briefs));
}
export const pagePath = (pageDir: string, brief: Brief) => join(pageDir, "corpus/docs", brief.slug, "doc.json");

function writerPrompt(brief: Brief): string {
  return [
    `Write one new documentation page with the docs-system MCP tools.`,
    ``,
    `- Project: the only docs project in this workspace. Create the page at path "${brief.slug}" with the title "${brief.title}".`,
    `- Reader: ${brief.reader}.`,
    `- Brief: ${brief.prompt}`,
    `- Block types the page needs: ${brief.blockTypes.join(", ")}. Use other block types only where they fit the content better.`,
    `- Source files: read each one with the Read tool before you write. The page must match them.`,
    ...sourcePaths(brief).map((p) => `  - ${p}`),
    ``,
    `Write only through the docs-system tools. When docs_check with your task_id passes, reply DONE.`,
  ].join("\n");
}

/** Counts tool calls and reads the final result event of a `--output-format stream-json` transcript. */
export function parseTranscript(jsonl: string): Omit<WriterMetrics, "briefId" | "model" | "effort" | "exitCode"> {
  const byName: Record<string, number> = {};
  let result: any = null;
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "assistant") for (const part of event.message?.content ?? []) if (part.type === "tool_use") byName[part.name] = (byName[part.name] ?? 0) + 1;
    if (event.type === "result") result = event;
  }
  const u = result?.usage ?? {};
  const tokens = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheCreation: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, total: 0 };
  tokens.total = tokens.input + tokens.output + tokens.cacheCreation + tokens.cacheRead;
  return {
    isError: !result || result.is_error === true,
    toolCalls: Object.values(byName).reduce((a, b) => a + b, 0),
    toolCallsByName: byName,
    tokens,
    costUsd: result?.total_cost_usd ?? 0,
    durationMs: result?.duration_ms ?? 0,
    numTurns: result?.num_turns ?? 0,
    result: typeof result?.result === "string" ? result.result : "",
  };
}

/**
 * Makes the brief's scratch corpus in `pageDir`, runs the writer, and saves writer.jsonl and metrics.json.
 * `systemRoot` is the Docs System checkout whose docs MCP and themes the writer uses (this worktree by default).
 */
export const writePageEffect = Effect.fn("writePage")(function* (brief: Brief, pageDir: string, stateDir: string, settingsArgs: string[], systemRoot = REPO) {
  yield* freezeSourcesEffect([brief]);
  const corpus = join(pageDir, "corpus");
  yield* io(() => mkdir(join(corpus, "docs"), { recursive: true }));
  // A failed earlier run can leave a partial page: the retry starts from no page.
  yield* io(() => rm(dirname(pagePath(pageDir, brief)), { recursive: true, force: true }));
  yield* io(() => writeFile(join(corpus, "codecaine.docs.json"), JSON.stringify({ id: `quality-climb-${brief.slug}`, name: brief.title, kind: "core", docsRoot: "docs", products: ["docs"] }, null, 2)));
  // Discovery finds a project only when its docs root holds a bundle: seed an empty root page.
  const root = { schemaVersion: 1, id: "doc-quality-climb-root", title: "Quality Climb", root: "root", blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } } };
  yield* io(() => writeFile(join(corpus, "docs/doc.json"), JSON.stringify(root, null, 2)));
  if (!existsSync(join(corpus, "themes"))) yield* io(() => symlink(join(systemRoot, "themes"), join(corpus, "themes")));
  const mcpConfig = join(pageDir, "mcp.json");
  const mcpEnv = yield* docsMcpEnvEffect(stateDir, systemRoot);
  yield* io(() => writeFile(mcpConfig, JSON.stringify({ mcpServers: { "docs-system": {
    type: "stdio", command: process.execPath,
    args: [join(systemRoot, "packages/docs-mcp/src/cli.ts"), "mcp", "--workspace", corpus],
    env: mcpEnv,
  } } }, null, 2)));

  const sourceDirs = [...new Set(sourcePaths(brief).map((p) => dirname(p)))];
  const args = [
    "-p", writerPrompt(brief),
    "--model", WRITER.model, "--effort", WRITER.effort,
    "--setting-sources", "", ...settingsArgs,
    "--mcp-config", mcpConfig, "--strict-mcp-config",
    "--tools", "Read", "--allowedTools", "Read", "mcp__docs-system", "--permission-mode", "dontAsk",
    "--add-dir", ...sourceDirs,
    "--disable-slash-commands", "--no-session-persistence",
    "--output-format", "stream-json", "--verbose",
  ];
  const proc = Bun.spawn(["claude", ...args], { cwd: corpus, env: cleanEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), WRITER_TIMEOUT_MS);
  const [stdout, stderr, exitCode] = yield* io(() => Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]));
  clearTimeout(timer);
  yield* io(() => writeFile(join(pageDir, "writer.jsonl"), stdout));
  if (stderr.trim()) yield* io(() => writeFile(join(pageDir, "writer.stderr.txt"), stderr));
  const metrics: WriterMetrics = { briefId: brief.id, model: WRITER.model, effort: WRITER.effort, exitCode, ...parseTranscript(stdout) };
  // metrics.json marks a finished write, and round.ts skips the writer when it exists. A failed run keeps its metrics apart.
  const failed = exitCode !== 0 || metrics.isError || !existsSync(pagePath(pageDir, brief));
  yield* io(() => writeFile(join(pageDir, failed ? "metrics.failed.json" : "metrics.json"), JSON.stringify(metrics, null, 2)));
  if (failed) return yield* new WriterFailure({ message: `Writer failed for brief ${brief.id} (exit ${exitCode}, page ${existsSync(pagePath(pageDir, brief)) ? "partial" : "missing"}). See ${join(pageDir, "writer.jsonl")}.` });
  return metrics;
});
export async function writePage(brief: Brief, pageDir: string, stateDir: string, settingsArgs: string[], systemRoot = REPO): Promise<WriterMetrics> {
  return Effect.runPromise(writePageEffect(brief, pageDir, stateDir, settingsArgs, systemRoot));
}

/** The page folder of one brief under a writer's out folder: <set>/<NN>-<slug>. */
export const writtenPageDir = (out: string, brief: Brief) => join(out, brief.set, `${String(brief.id).padStart(2, "0")}-${brief.slug}`);

/**
 * Writes every brief's page into `out`, at most `concurrency` at once, and stops the docs daemon after. Returns the
 * briefs whose write failed, with the reason.
 */
export const writeAllEffect = Effect.fn("writeAll")(function* (briefs: (Brief & { local?: boolean })[], out: string, concurrency = 3, systemRoot = REPO) {
  const stateDir = Option.getOrElse(yield* Config.option(Config.String("CODECAINE_DOCS_STATE_DIR")).pipe(Effect.orDie), () => join(out, "docs-state"));
  yield* io(() => mkdir(stateDir, { recursive: true }));
  const settings = yield* io(() => authSettings(out));
  // One unpack before the pool starts, so parallel writers never extract into SOURCE_ROOT at the same time.
  yield* freezeSourcesEffect(briefs.filter((b) => !existsSync(join(writtenPageDir(out, b), "metrics.json"))));
  const failed: { briefId: number; error: string }[] = [];
  const writeOne = Effect.fn("writeAll.one")(function* (brief: Brief & { local?: boolean }) {
    const pageDir = writtenPageDir(out, brief);
    if (!existsSync(join(pageDir, "metrics.json"))) yield* writePageEffect(brief, pageDir, stateDir, settings, systemRoot);
    // The tool's assets.ts publishes a page only when page.json says it is not a local brief's.
    // A resumed page stays local when it was written local, so a later public brief never publishes it.
    const metaFile = join(pageDir, "page.json");
    const saved = existsSync(metaFile) ? ((yield* io(() => readFile(metaFile, "utf8")).pipe(Effect.flatMap((text) => Effect.try({ try: () => JSON.parse(text), catch: (cause) => new WriterFailure({ message: cause instanceof Error ? cause.message : String(cause) }) })))) as { local?: boolean }) : {};
    const local = brief.local === true || saved.local === true;
    yield* io(() => writeFile(metaFile, JSON.stringify({ briefId: brief.id, slug: brief.slug, set: brief.set, local }, null, 2)));
  });
  yield* Effect.forEach(briefs, (brief) => writeOne(brief).pipe(Effect.catch((error) => Effect.sync(() => { failed.push({ briefId: brief.id, error: error.message }); }))), { concurrency: Math.min(concurrency, briefs.length) || 1 }).pipe(
    Effect.ensuring(
      Effect.gen(function* () {
        const mcpEnv = yield* docsMcpEnvEffect(stateDir, systemRoot);
        yield* io(() => $`bun ${join(systemRoot, "packages/docs-mcp/src/cli.ts")} stop`.env({ ...process.env, ...mcpEnv } as Record<string, string>).quiet().nothrow());
      }).pipe(Effect.orDie),
    ),
  );
  return failed;
});
export async function writeAll(briefs: (Brief & { local?: boolean })[], out: string, concurrency = 3, systemRoot = REPO): Promise<{ briefId: number; error: string }[]> {
  return Effect.runPromise(writeAllEffect(briefs, out, concurrency, systemRoot));
}

const main = Effect.gen(function* () {
  const { values: opt } = parseArgs({ options: { briefs: { type: "string" }, out: { type: "string" }, concurrency: { type: "string", default: "3" } } });
  if (!opt.briefs || !opt.out) return yield* new WriterFailure({ message: "Pass --briefs <round briefs file> --out <fixtures dir>." });
  const briefsFile = resolve(opt.briefs);
  const briefs = (yield* io(() => readFile(briefsFile, "utf8")).pipe(Effect.flatMap((text) => Effect.try({ try: () => JSON.parse(text), catch: (cause) => new WriterFailure({ message: cause instanceof Error ? cause.message : String(cause) }) })))) as (Brief & { local?: boolean })[];
  // Each page folder is <out>/<set>/<NN>-<slug>, and a rewrite deletes it first, so a bad id, set or slug never reaches a path.
  const bad = briefs.filter((b) => !Number.isInteger(b.id) || b.id < 0 || !(SETS as readonly string[]).includes(b.set) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(b.slug));
  if (bad.length) return yield* new WriterFailure({ message: `Briefs need a whole-number id, a set of ${SETS.join(" or ")}, and a lowercase kebab-case slug. Bad: ${bad.map((b) => JSON.stringify({ id: b.id, set: b.set, slug: b.slug })).join(", ")}.` });
  const concurrency = Number(opt.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1) return yield* new WriterFailure({ message: `--concurrency must be a positive integer, not ${opt.concurrency}.` });
  const failed = yield* writeAllEffect(briefs, resolve(opt.out), concurrency);
  for (const f of failed) yield* Console.error(`brief ${f.briefId}: ${f.error}`);
  yield* Console.log(`Wrote ${briefs.length - failed.length} of ${briefs.length} page(s) into ${resolve(opt.out)}.`);
  return failed.length;
});

if (import.meta.main) {
  // The one runner of the writer round: it prints a failure, and exits 1 when a page failed or the arguments were bad.
  const failedCount = await Effect.runPromise(main.pipe(Effect.catch((failure) => Console.error(failure.message).pipe(Effect.as(1)))));
  process.exit(failedCount ? 1 : 0);
}
