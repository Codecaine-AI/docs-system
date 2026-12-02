import { access, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { projectToMarkdown } from "@codecaine-ai/docs-model/project-markdown";
import { openBacklinksDb, rescanAll } from "@codecaine-ai/docs-index/backlinks";
import { normalizeDocRefPath } from "@codecaine-ai/docs-index/ref-match";
import { checkCodeLinks, createCodebaseIndex, createReplicaTrees } from "@codecaine-ai/docs-index/codebase-docs";
import { Schema } from "effect"

export const GrepMatch = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  line: Schema.mutableKey(Schema.Number),
  text: Schema.mutableKey(Schema.String)
})
export type GrepMatch = typeof GrepMatch.Type

// TODO(port:A-FN): fileExists: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function fileExists(filePath: string): Promise<boolean> {
  try {
    const stats = await stat(filePath);
    return stats.isFile();
  } catch {
    return false;
  }
}

// TODO(port:A-FN): pathExists: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Like fileExists but also accepts directories — source refs may target a package root. */
async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

// TODO(port:A-FN): directoryExists: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function directoryExists(dirPath: string): Promise<boolean> {
  try {
    const stats = await stat(dirPath);
    return stats.isDirectory();
  } catch {
    return false;
  }
}

// TODO(port:A-FN): resolveCandidate: convertible: no await or throw in try, no runner in reach, no returned Promise
async function resolveCandidate(inputPath: string): Promise<string | null> {
  const resolved = path.resolve(inputPath);
  if (/\.json$/i.test(inputPath) && (await fileExists(resolved))) return resolved;
  if (await directoryExists(resolved)) {
    const nested = path.join(resolved, "doc.json");
    if (await fileExists(nested)) return nested;
  }
  const bareBundle = path.resolve(`${inputPath}.doc.json`);
  if (await fileExists(bareBundle)) return bareBundle;
  const nested = path.join(resolved, "doc.json");
  if (await fileExists(nested)) return nested;
  return null;
}

// TODO(port:A-FN): resolveDocJsonPath: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function resolveDocJsonPath(inputPath: string): Promise<string> {
  const direct = await resolveCandidate(inputPath);
  if (direct) return direct;

  const docsRelative = await resolveCandidate(path.join("docs", inputPath));
  if (docsRelative) return docsRelative;

  throw new Error(`Could not resolve a doc.json bundle for: ${inputPath}`);
}

// TODO(port:A-FN): loadAndProjectDoc: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
export async function loadAndProjectDoc(jsonPath: string): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(jsonPath, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse doc.json at ${jsonPath}: ${message}`);
  }

  const result = validateDocDocument(parsed);
  if (!result.ok) {
    const issues = result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    throw new Error(`Invalid doc.json at ${jsonPath}: ${issues}`);
  }

  return projectToMarkdown(result.document as DocDocument);
}

function shouldSkipDir(name: string): boolean {
  return name === "node_modules" || name === ".git" || name.startsWith(".");
}

// TODO(port:A-FN): findDocJsonBundles: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function findDocJsonBundles(root: string): Promise<string[]> {
  const rootPath = path.resolve(root);
  await access(rootPath);

  const found: string[] = [];
  // TODO(port:A-CALLBACK): walk: it sits inside a ported function, and a runner must not run inside an Effect
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (shouldSkipDir(entry.name)) continue;
        await walk(path.join(dir, entry.name));
        continue;
      }
      if (entry.isFile() && (entry.name === "doc.json" || /\.doc\.json$/i.test(entry.name))) {
        found.push(path.join(dir, entry.name));
      }
    }
  }

  const stats = await stat(rootPath);
  if (stats.isFile()) {
    if (path.basename(rootPath).startsWith(".")) return [];
    if (path.basename(rootPath) === "doc.json" || /\.doc\.json$/i.test(rootPath)) return [rootPath];
    return [];
  }
  await walk(rootPath);
  return found.sort();
}

function relativePosixPath(from: string, to: string): string {
  return path.relative(path.resolve(from), to).split(path.sep).join(path.posix.sep);
}

// TODO(port:A-FN): grepCommand: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
export async function grepCommand(
  term: string,
  rootDir: string,
  options?: { caseSensitive?: boolean },
): Promise<GrepMatch[]> {
  const bundles = await findDocJsonBundles(rootDir);
  const needle = options?.caseSensitive ? term : term.toLowerCase();
  const matches: GrepMatch[] = [];

  for (const bundlePath of bundles) {
    let markdown: string;
    try {
      markdown = await loadAndProjectDoc(bundlePath);
    } catch {
      continue;
    }

    markdown.split(/\r?\n/).forEach((line, index) => {
      const haystack = options?.caseSensitive ? line : line.toLowerCase();
      if (haystack.includes(needle)) {
        matches.push({
          path: relativePosixPath(rootDir, bundlePath),
          line: index + 1,
          text: line.trim(),
        });
      }
    });
  }

  return matches;
}

/**
 * Resolves the docsRoot the `backlinks`/`links` subcommands operate against:
 * an explicit arg if given, otherwise `./docs` resolved relative to the
 * current working directory (the CLI is documented as run from repo root).
 */
function resolveDocsRoot(explicit?: string): string {
  return path.resolve(explicit ?? "docs");
}

export const BacklinksRescanResult = Schema.Struct({
  dbPath: Schema.mutableKey(Schema.String),
  sourcesScanned: Schema.mutableKey(Schema.Number),
  refsIndexed: Schema.mutableKey(Schema.Number)
})
export type BacklinksRescanResult = typeof BacklinksRescanResult.Type

// TODO(port:A-FN): backlinksRescanCommand: it returns `rescanAll(docsRoot)`, which may be a Promise
/** `docs backlinks rescan [docsRoot]` (TG7.1): rebuilds the index from scratch. */
export async function backlinksRescanCommand(docsRootArg?: string): Promise<BacklinksRescanResult> {
  const docsRoot = resolveDocsRoot(docsRootArg);
  return rescanAll(docsRoot);
}

export const StaleLink = Schema.Struct({
  sourcePath: Schema.mutableKey(Schema.String),
  sourceBlockId: Schema.mutableKey(Schema.String),
  targetPath: Schema.mutableKey(Schema.String),
  reason: Schema.mutableKey(Schema.String)
})
export type StaleLink = typeof StaleLink.Type

// TODO(port:A-FN): linksCheckCommand: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * `docs links check [docsRoot]` (TG7.2): rescans the index, then for every
 * indexed `kind: "doc"` backlink target, checks whether a bundle actually
 * exists at its normalized canonical path (`<docsRoot>/<canonical>/doc.json`).
 * `kind: "source"` targets are checked against the repo root (they're plain
 * repo-relative file paths, not bundle paths — see ref-match.ts's module
 * doc). Returns every unresolvable reference found; callers should exit
 * non-zero when the array is non-empty.
 *
 * NOTE: since reference spans are still in their pre-migration
 * `docs/<path>.md` form (never rewritten except by move-doc), a target is
 * considered resolved if EITHER its pre-migration file form OR its
 * post-migration bundle form exists on disk — that ambiguity is expected
 * and not itself a finding. Only references matching NEITHER form are
 * reported.
 *
 * In a knowledge base, a code link on a page in a Codebase's docs folder
 * resolves against the replica of the Codebase's repo, on its default
 * branch (codebase-docs.ts). A link that leaves the repo (an absolute path or
 * one with `..` out of it) is not a repo link and is not reported. When this
 * machine cannot read the replica, each link is reported as not checked, with
 * the reason.
 */
export async function linksCheckCommand(docsRootArg?: string, env: Record<string, string | undefined> = process.env): Promise<StaleLink[]> {
  const docsRoot = resolveDocsRoot(docsRootArg);
  const repoRoot = path.resolve(docsRoot, "..");
  const db = await openBacklinksDb(docsRoot);
  await rescanAll(docsRoot, db);

  const rows = db
    .query(
      `SELECT DISTINCT source_path, source_block_id, target_kind, target_path
       FROM backlinks`,
    )
    .all() as Array<{
    source_path: string;
    source_block_id: string;
    target_kind: string;
    target_path: string;
  }>;

  const stale: StaleLink[] = [];
  const codebases = createCodebaseIndex();
  const trees = createReplicaTrees();
  /** Each source page's Codebase replica check, once per page. undefined: the page is in no Codebase's docs folder. */
  const pageChecks = new Map<string, Promise<Awaited<ReturnType<typeof checkCodeLinks>>>>();
  const codeLinkCheck = (sourcePath: string) => {
    let check = pageChecks.get(sourcePath);
    if (!check) {
      const page = sourcePath.replace(/\/doc\.json$/, "");
      const links = rows.filter((each) => each.source_path === sourcePath && each.target_kind === "source").map((each) => ({ blockId: each.source_block_id, path: each.target_path }));
      check = checkCodeLinks(codebases, trees, docsRoot, page, links, env);
      pageChecks.set(sourcePath, check);
    }
    return check;
  };
  for (const row of rows) {
    if (row.target_kind === "doc") {
      const canonical = normalizeDocRefPath(row.target_path);
      const bundleCandidate = path.join(docsRoot, canonical, "doc.json");
      const preMigrationMd = path.join(docsRoot, `${canonical}.md`);
      const preMigrationMdx = path.join(docsRoot, `${canonical}.mdx`);
      const resolved =
        (await fileExists(bundleCandidate)) ||
        (await fileExists(preMigrationMd)) ||
        (await fileExists(preMigrationMdx));
      if (!resolved) {
        stale.push({
          sourcePath: row.source_path,
          sourceBlockId: row.source_block_id,
          targetPath: row.target_path,
          reason: `No bundle or file found for doc reference (checked ${canonical}/doc.json, ${canonical}.md, ${canonical}.mdx)`,
        });
      }
      continue;
    }

    // kind === "source" on a Codebase page of a knowledge base: the replica's default branch.
    const codebase = await codeLinkCheck(row.source_path);
    if (codebase) {
      // A replica this machine cannot read checks nothing: each link says so, so the run is never reported clean.
      const outside = codebase.outside.some((each) => each.blockId === row.source_block_id && each.path === row.target_path);
      if (!codebase.checked && !outside) stale.push({ sourcePath: row.source_path, sourceBlockId: row.source_block_id, targetPath: row.target_path, reason: `Not checked: ${codebase.reason}` });
      const missing = codebase.missing.find((each) => each.blockId === row.source_block_id && each.path === row.target_path);
      if (missing) stale.push({ sourcePath: row.source_path, sourceBlockId: row.source_block_id, targetPath: row.target_path, reason: missing.reason });
      continue;
    }

    // kind === "source": a plain repo-relative path. Directories are legal
    // targets — a code link may anchor on a package root (cross-doc-linking
    // standard, 2026-07-21), not only on a single file.
    const sourceCandidate = path.join(repoRoot, row.target_path);
    if (!(await pathExists(sourceCandidate))) {
      stale.push({
        sourcePath: row.source_path,
        sourceBlockId: row.source_block_id,
        targetPath: row.target_path,
        reason: `Source path not found at ${row.target_path}`,
      });
    }
  }

  return stale.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));
}

function usage(): string {
  return [
    "Usage:",
    "  docs-cli render <path>",
    "  docs-cli grep <term> [pathPrefix]",
    "  docs-cli backlinks rescan [docsRoot]",
    "  docs-cli links check [docsRoot]",
    "  docs-cli audit [docsRoot]",
    "  docs-cli style lint|sweep|report|stage [options]   (run `docs-cli style` for details)",
    "  docs-cli migrate [repoRoot] [--drafts] [--dry-run]",
    "  docs-cli serve [--root <path>] [--themes-root <path>] [--port <port>] [--ui-port <port>] [--host <addr>] [--dev] [--rebuild] [--theme-locked]",
    "  docs-cli export [--root <path>] --out <dir> [--rebuild] [--repo-url <url>] [--site-title <text>]",
    "  docs-cli code-theme import [--from auto|cursor|vscode|<theme.json>] [--id <id>] [--name <name>] [--use]",
    "  docs-cli code-theme list",
    "  docs-cli code-theme use <id>",
    "  docs-cli code-theme show <id> [--css]",
    "",
    "code-theme manages the central code style (every code surface, independent",
    "of the page theme). import reads the ACTIVE VS Code / Cursor theme (auto",
    "prefers Cursor) or a theme JSON file into <state dir>/code-themes/<id>.json",
    "(override the folder with CODECAINE_DOCS_CODE_THEMES). use (or import --use)",
    "sets the ACTIVE code theme every workbench applies (default dark-plus).",
    "",
    "migrate is NON-DESTRUCTIVE by default: it writes doc.json bundles",
    "alongside the existing .mdx sources and never modifies or deletes them.",
    "(--retire-twins additionally DELETES the superseded .md/.mdx twins — it",
    "is dangerous, and refuses to run without BOTH --retire-twins and",
    "--yes-delete-markdown unless --dry-run is passed.)",
  ].join("\n");
}

/** Pulls `--flag value` out of an argv slice; returns the value (or undefined). */
function flagValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1 || index + 1 >= args.length) return undefined;
  return args[index + 1];
}

// TODO(port:A-FN): codeThemeCommand: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * `docs-cli code-theme` — the central code style (docs-model code-theme,
 * docs-server code-themes.ts): import the active editor theme or a theme
 * file, list the built-in + imported themes (active marked `*`), set the
 * active one, show one (JSON or CSS vars).
 */
async function codeThemeCommand(args: string[]): Promise<void> {
  const [subcommand, ...rest] = args;
  const {
    importCodeTheme,
    listCodeThemes,
    parseCodeThemeImportSource,
    readActiveCodeTheme,
    readCodeTheme,
    resolveCodeThemesRoot,
    writeActiveCodeTheme,
  } = await import("@codecaine-ai/docs-workbench");
  const root = resolveCodeThemesRoot();

  if (subcommand === "import") {
    const result = await importCodeTheme({
      root,
      from: parseCodeThemeImportSource(flagValue(rest, "--from")),
      id: flagValue(rest, "--id"),
      name: flagValue(rest, "--name"),
    });
    const { theme } = result;
    console.log(`Imported "${theme.name}" (${theme.type}) as ${theme.id}`);
    console.log(`  from:     ${result.sourcePath}`);
    if (theme.source.themeId) console.log(`  theme id: ${theme.source.themeId}`);
    if (result.settingsTheme) console.log(`  settings: workbench.colorTheme = "${result.settingsTheme}"`);
    console.log(`  wrote:    ${result.path}`);
    console.log("");
    for (const [role, color] of Object.entries(theme.roles)) {
      const style = theme.fontStyle?.[role as keyof typeof theme.roles];
      const via = result.provenance[role as keyof typeof theme.roles];
      console.log(`  ${role.padEnd(12)} ${color.padEnd(10)} ${style ? `${style.padEnd(12)}` : "".padEnd(12)}${via}`);
    }
    for (const warning of result.warnings) console.error(`warning: ${warning}`);
    if (rest.includes("--use")) {
      await writeActiveCodeTheme(root, theme.id);
      console.log(`\nActive code theme: ${theme.id}`);
    }
    return;
  }

  if (subcommand === "use" && rest[0] && !rest[0].startsWith("--")) {
    const active = await writeActiveCodeTheme(root, rest[0]);
    console.log(`Active code theme: ${active.id} ("${active.codeTheme.name}", ${active.codeTheme.type})`);
    return;
  }

  if (subcommand === "list") {
    const activeId = (await readActiveCodeTheme(root)).id;
    for (const entry of await listCodeThemes(root)) {
      const origin = entry.builtin ? "built-in" : entry.source.editor;
      const mark = entry.id === activeId ? "*" : " ";
      console.log(`${mark} ${entry.id.padEnd(28)} ${entry.name.padEnd(24)} ${entry.type.padEnd(6)} ${origin}`);
    }
    console.log(`\nImported themes live in ${root}`);
    return;
  }

  if (subcommand === "show" && rest[0] && !rest[0].startsWith("--")) {
    const theme = await readCodeTheme(root, rest[0]);
    if (!theme) {
      console.error(`No code theme named ${JSON.stringify(rest[0])}. Run \`docs-cli code-theme list\`.`);
      process.exitCode = 1;
      return;
    }
    if (rest.includes("--css")) {
      const { codeThemeCssVars } = await import("@codecaine-ai/docs-model/code-theme");
      for (const [name, value] of Object.entries(codeThemeCssVars(theme))) console.log(`${name}: ${value};`);
      return;
    }
    console.log(JSON.stringify(theme, null, 2));
    return;
  }

  console.error(usage());
  process.exitCode = 1;
}

// TODO(port:A-FN): migrateCommand: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * `docs-cli migrate` — whole-tree .mdx -> doc.json bundle migration
 * (see ./migrate/run.ts). Non-destructive by default: bundles are written
 * ALONGSIDE the markdown sources. Twin retirement (deleting the markdown)
 * only runs behind the explicit --retire-twins + --yes-delete-markdown pair.
 */
async function migrateCommand(args: string[]): Promise<void> {
  const { findRepoRoot, retireTwins, runMigration } = await import("./migrate/run");
  const { writeFileSync } = await import("node:fs");

  const positional = args.filter((arg) => !arg.startsWith("--"));
  const repoRoot = path.resolve(positional[0] ?? findRepoRoot(process.cwd()));
  const includeDrafts = args.includes("--drafts");
  const retire = args.includes("--retire-twins");
  const dryRun = args.includes("--dry-run");
  const confirmedDelete = args.includes("--yes-delete-markdown");

  if (retire) {
    // DANGEROUS branch: deletes .md/.mdx twins that have a migrated bundle.
    // A real (non-dry-run) retirement demands the extra explicit
    // --yes-delete-markdown confirmation so it can never be reached by a
    // mistyped or half-remembered invocation.
    if (!dryRun && !confirmedDelete) {
      console.error(
        "--retire-twins DELETES markdown twins. Re-run with --dry-run to preview, " +
          "or add --yes-delete-markdown to confirm the deletion.",
      );
      process.exitCode = 1;
      return;
    }
    const report = retireTwins({ repoRoot, dryRun });
    console.log(JSON.stringify(report, null, 2));
    if (report.dryRun) {
      console.log(
        `[docs-migrate] DRY RUN — would retire ${report.totals.wouldRetire} .md/.mdx twin(s); ` +
          `${report.totals.skippedNoBundle} file(s) have no migrated bundle yet and were left alone; ` +
          `${report.totals.draftsExempt} docs/.drafts file(s) exempt.`,
      );
    } else {
      console.log(`[docs-migrate] Retired ${report.totals.wouldRetire} .md/.mdx twin(s).`);
    }
    return;
  }

  const report = runMigration({ repoRoot, includeDrafts, verbose: true });

  const reportPath = path.join(repoRoot, "docs-migrate-report.json");
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);

  console.log("\n[docs-migrate] Summary");
  console.log(`  files found:    ${report.totals.filesFound}`);
  console.log(`  files migrated: ${report.totals.filesMigrated}`);
  console.log(`  files skipped:  ${report.totals.filesSkipped} (drafts-exempt)`);
  console.log(`  files failed:   ${report.totals.filesFailed}`);
  console.log(`  blocks created: ${report.totals.blocksCreated}`);
  console.log(`  warnings:       ${report.totals.warnings}`);
  console.log(`  report written: ${path.relative(repoRoot, reportPath)}`);

  if (report.totals.filesFailed > 0) {
    console.log("\n[docs-migrate] FAILURES:");
    for (const failure of report.failed) {
      console.log(`  - ${failure.sourcePath}: ${failure.error}`);
    }
    process.exitCode = 1;
  }
}

/** Commands that lint documents: directly (audit, the style sweep) or through docs-server's save-time lint (serve, export, migrate). */
const LINTING_COMMANDS = new Set(["audit", "style", "serve", "export", "migrate"]);

// TODO(port:A-FN): main: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function main() {
  const [command, ...args] = process.argv.slice(2);

  try {
    // Layout lints measure text with text-measure's exact HarfBuzz backend. A failed load logs one warning
    // and the command still runs on the approximate table backend: findings say "approximate", and audit
    // prints the backend it measured with.
    if (command && LINTING_COMMANDS.has(command)) {
      const { useHarfBuzz } = await import("@codecaine-ai/text-measure/headless");
      try {
        await useHarfBuzz();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`text-measure: HarfBuzz did not load, so layout lints stay approximate: ${reason}`);
      }
    }

    if (command === "render" && args[0]) {
      const markdown = await renderCommand(args[0]);
      console.log(markdown);
      process.exitCode = 0;
      return;
    }

    if (command === "grep" && args[0]) {
      const matches = await grepCommand(args[0], args[1] ?? "docs");
      for (const match of matches) {
        console.log(`${match.path}:${match.line}: ${match.text}`);
      }
      console.log(`\n${matches.length} match(es)`);
      process.exitCode = 0;
      return;
    }

    if (command === "backlinks" && args[0] === "rescan") {
      const result = await backlinksRescanCommand(args[1]);
      console.log(`Backlinks index: ${result.dbPath}`);
      console.log(`Sources scanned: ${result.sourcesScanned}`);
      console.log(`References indexed: ${result.refsIndexed}`);
      process.exitCode = 0;
      return;
    }

    if (command === "links" && args[0] === "check") {
      const stale = await linksCheckCommand(args[1]);
      for (const link of stale) {
        console.log(`${link.sourcePath}:${link.sourceBlockId} -> ${link.targetPath}`);
        console.log(`  ${link.reason}`);
      }
      console.log(`\n${stale.length} stale reference(s)`);
      process.exitCode = stale.length > 0 ? 1 : 0;
      return;
    }

    if (command === "audit") {
      // Structural-standards audit (./audit.ts): errors are invariants and
      // fail the run; warnings are conventions, printed but exit 0.
      const { auditCommand } = await import("./audit");
      const report = await auditCommand(args[0]);
      for (const finding of report.findings) {
        console.log(
          `${finding.severity === "error" ? "ERROR" : "WARN"} ${finding.checkId} ${finding.path} — ${finding.message}`,
        );
        if (finding.blockId) console.log(`  block: ${finding.blockId} (${finding.field})`);
        if (finding.suggestion) console.log(`  fix: ${finding.suggestion}`);
        if (finding.docsPath) console.log(`  rule: ${finding.docsPath}`);
      }
      if (report.findings.length > 0) console.log("");
      console.log(`${report.errorCount} error(s), ${report.warningCount} warning(s)`);
      const measure = report.textMeasure;
      console.log(`text measure: ${measure.name} (${measure.exact ? "exact" : "approximate: layout widths are estimates"})`);
      process.exitCode = report.errorCount > 0 ? 1 : 0;
      return;
    }

    if (command === "style") {
      // STE writing-style lint, sweep, and A-B report (packages/docs-style).
      const { styleCommand } = await import("@codecaine-ai/docs-style/cli");
      process.exitCode = await styleCommand(args);
      return;
    }

    if (command === "migrate") {
      await migrateCommand(args);
      return;
    }

    if (command === "code-theme") {
      await codeThemeCommand(args);
      return;
    }

    if (command === "serve") {
      // Standalone read-only docs server + viewer SPA (packages/docs-workbench).
      //   docs-cli serve [--root <path>] [--themes-root <path>] [--port <port>] [--ui-port <port>] [--host <addr>] [--dev] [--rebuild] [--theme-locked]
      // Default mode vite-builds the SPA once (cached) and serves API + SPA
      // from one port; --dev spawns `vite dev` with an /api proxy instead.
      // Binds loopback unless --host is given (the docs tree may be private).
      // Themes default to docs-system/themes: locked serves inherit the
      // primary theme live; edits from any unlocked serve update that theme.
      const root = path.resolve(flagValue(args, "--root") ?? "docs");
      const themesRoot = path.resolve(
        flagValue(args, "--themes-root") ?? path.resolve(import.meta.dir, "../../../themes"),
      );
      const port = Number(flagValue(args, "--port") ?? "4800");
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        console.error(`Invalid --port: ${flagValue(args, "--port")}`);
        process.exitCode = 1;
        return;
      }
      const uiPortValue = flagValue(args, "--ui-port");
      const uiPort = uiPortValue === undefined ? undefined : Number(uiPortValue);
      if (uiPort !== undefined && (!Number.isInteger(uiPort) || uiPort <= 0 || uiPort > 65535)) {
        console.error(`Invalid --ui-port: ${uiPortValue}`);
        process.exitCode = 1;
        return;
      }
      const { runServe } = await import("@codecaine-ai/docs-workbench");
      await runServe({
        standalone: args.includes("--standalone"),
        docsRoot: root,
        themesRoot,
        port,
        uiPort,
        hostname: flagValue(args, "--host"),
        dev: args.includes("--dev"),
        forceBuild: args.includes("--rebuild"),
        themeLocked: args.includes("--theme-locked"),
      });
      return;
    }

    if (command === "export") {
      // Static-site export (packages/docs-workbench/src/export.ts):
      //   docs-cli export [--root <path>] --out <dir> [--rebuild]
      //                   [--repo-url <url>] [--site-title <text>]
      // --repo-url (http/https) is the header's repository link; without it
      // the exporter falls back to `repository` in the project's
      // codecaine.docs.json. --site-title sets <title> + the header label.
      const root = path.resolve(flagValue(args, "--root") ?? "docs");
      const out = flagValue(args, "--out");
      if (!out) {
        console.error("docs-cli export requires --out <dir>.");
        process.exitCode = 1;
        return;
      }
      for (const flag of ["--repo-url", "--site-title"]) {
        if (args.includes(flag) && flagValue(args, flag) === undefined) {
          console.error(`docs-cli export: ${flag} requires a value.`);
          process.exitCode = 1;
          return;
        }
      }
      const { runExport, resolveGlobalThemesRoot } = await import("@codecaine-ai/docs-workbench");
      const report = await runExport({
        docsRoot: root,
        outDir: path.resolve(out),
        // Snapshot the theme a served workbench shows: the shared global
        // theme when this machine has one, else the repo default.
        globalThemesRoot: resolveGlobalThemesRoot(),
        forceBuild: args.includes("--rebuild"),
        repoUrl: flagValue(args, "--repo-url"),
        siteTitle: flagValue(args, "--site-title"),
        log: (message) => console.error(message),
      });
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.failures.length > 0 ? 1 : 0;
      return;
    }

    console.error(usage());
    process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  }
}

// TODO(port:A-FN): renderCommand: it returns `loadAndProjectDoc(jsonPath)`, which may be a Promise
export async function renderCommand(inputPath: string): Promise<string> {
  const jsonPath = await resolveDocJsonPath(inputPath);
  return loadAndProjectDoc(jsonPath);
}

const isCliEntrypoint =
  import.meta.main || path.resolve(process.argv[1] ?? "") === path.resolve(import.meta.path);

if (isCliEntrypoint) {
  await main();
}
