import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Config, Data, Effect, Option } from "effect";
import { readSetting } from "./codecaine-env";

export type ClientName = "codex" | "claude" | "pi";
export interface InstallOptions {
  clients?: ClientName[];
  write?: boolean;
  homeDir?: string;
  packageRoot?: string;
  bunPath?: string;
  /** Explicit paths support non-default client installations. */
  codexDir?: string;
  claudeDir?: string;
  claudeConfigFile?: string;
  piDir?: string;
}
export interface InstallChange {
  path: string;
  kind: "config" | "skill" | "extension";
  action: "create" | "update" | "unchanged" | "remove";
  sha256: string;
  written: boolean;
  backup?: string;
  backupSha256?: string;
}
export interface InstallResult {
  mode: "preview" | "write";
  clients: ClientName[];
  changes: InstallChange[];
  command: { command: string; args: string[] };
  notes: string[];
}
/** `after: null` removes a file an earlier install created under the legacy name. */
type PlannedFile = { path: string; kind: InstallChange["kind"]; before: string | null; after: string | null };
const SERVER = "docs-system";
const START = "# BEGIN DOCS SYSTEM MCP (managed by docs-mcp install)";
const END = "# END DOCS SYSTEM MCP";
// Earlier installs used this name. Install removes only what those installs created.
const LEGACY = "codecaine-docs";
const LEGACY_START = "# BEGIN CODECAINE DOCS MCP (managed by docs-mcp install)";
const LEGACY_END = "# END CODECAINE DOCS MCP";
const DEFAULT_PACKAGE_ROOT = fileURLToPath(new URL("../", import.meta.url));
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** The installer refused, or a file step failed. Nothing after the failing step is written. */
export class InstallError extends Data.TaggedError("InstallError")<{ readonly message: string }> {}
const fail = (message: string) => new InstallError({ message });
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
/** One file step. Its failure keeps the message of what failed. */
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => fail(messageOf(cause)) });
/** A path does not exist. */
class Missing extends Data.TaggedError("Missing") {}
/** One client setting of the environment, or undefined when unset. */
const envSetting = (name: string) => Option.getOrUndefined(readSetting(Config.option(Config.String(name))));

/** The text of a regular file, or null when nothing is there. A symlink or any other kind of file is refused. */
const existing = (path: string) => Effect.gen(function* () {
  const stat = yield* Effect.tryPromise({ try: () => lstat(path), catch: (cause) => (cause as NodeJS.ErrnoException)?.code === "ENOENT" ? new Missing() : fail(messageOf(cause)) });
  if (stat.isSymbolicLink()) return yield* fail(`Refusing to replace symlink ${path}. Supply its actual target as an explicit installer path.`);
  if (!stat.isFile()) return yield* fail(`Expected a regular file: ${path}`);
  return yield* Effect.tryPromise({ try: () => readFile(path, "utf8"), catch: (cause) => (cause as NodeJS.ErrnoException)?.code === "ENOENT" ? new Missing() : fail(messageOf(cause)) });
}).pipe(Effect.catchTag("Missing", () => Effect.succeed(null)));

const object = (value: unknown, label: string): Effect.Effect<Record<string, unknown>, InstallError> =>
  typeof value !== "object" || value === null || Array.isArray(value) ? Effect.fail(fail(`${label} must be an object`)) : Effect.succeed(value as Record<string, unknown>);
const parseToml = (text: string) => Effect.try({ try: (): unknown => Bun.TOML.parse(text), catch: (cause) => fail(messageOf(cause)) });
const parseJson = (text: string) => Effect.try({ try: (): unknown => JSON.parse(text), catch: (cause) => fail(messageOf(cause)) });

/** Preserve all unrelated TOML, including comments. Reject unmanaged name collisions. */
const codexConfigEffect = (original: string, command: string, args: string[]) => Effect.gen(function* () {
  let before = original;
  const legacyStart = before.indexOf(LEGACY_START);
  const legacyEnd = before.indexOf(LEGACY_END);
  if ((legacyStart < 0) !== (legacyEnd < 0) || (legacyStart >= 0 && legacyEnd < legacyStart)) return yield* fail("Incomplete legacy managed block in Codex config");
  const supported = new Set(["command", "args", "startup_timeout_sec", "tool_timeout_sec"]);
  // The legacy block is installer-owned. Drop it, and put the renamed block in its place when there is none yet.
  if (legacyStart >= 0) {
    // Refuse custom fields, such as `enabled = false` or `env`, rather than silently discard them.
    const legacyServers = (yield* object(yield* parseToml(before), "Codex config")).mcp_servers as Record<string, unknown> | undefined;
    const legacy = legacyServers?.[LEGACY] === undefined ? {} : yield* object(legacyServers[LEGACY], LEGACY);
    if (Object.keys(legacy).some((key) => !supported.has(key))) return yield* fail(`The managed Codex ${LEGACY} server has custom fields. Move its configuration out of installer management before reinstalling.`);
    const rest = before.slice(legacyEnd + LEGACY_END.length);
    before = before.slice(0, legacyStart) + (before.includes(START) ? rest.replace(/^\n/, "") : `${START}\n${END}${rest}`);
  }
  const parsed = yield* object(yield* parseToml(before), "Codex config");
  const start = before.indexOf(START);
  const end = before.indexOf(END);
  if ((start < 0) !== (end < 0) || (start >= 0 && end < start)) return yield* fail("Incomplete Docs System managed block in Codex config");
  const servers = parsed.mcp_servers === undefined ? {} : yield* object(parsed.mcp_servers, "mcp_servers");
  if (start < 0 && servers[SERVER] !== undefined) {
    return yield* fail(`Codex already has an unmanaged ${SERVER} server. Rename that entry or remove it before installing; other MCP servers are preserved.`);
  }
  const block = `${START}\n[mcp_servers.${SERVER}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 30\ntool_timeout_sec = 120\n${END}`;
  if (start >= 0 && servers[SERVER] !== undefined) {
    // The block is installer-owned. Refuse custom fields rather than silently discard them.
    const owned = yield* object(servers[SERVER], SERVER);
    if (Object.keys(owned).some((key) => !supported.has(key))) return yield* fail("The managed Codex server has custom fields. Move its configuration out of installer management before reinstalling.");
  }
  const after = start < 0 ? `${before}${before && !before.endsWith("\n") ? "\n" : ""}\n${block}\n` : before.slice(0, start) + block + before.slice(end + END.length);
  yield* parseToml(after);
  return after;
});

/** Sync facade of the Codex config edit. It throws InstallError. */
export const codexConfig = (before: string, command: string, args: string[]): string => Effect.runSync(codexConfigEffect(before, command, args));

/** The skill copies earlier installs wrote. Agents now read the guidance through the Docs tools. */
const RETIRED_SKILLS = [SERVER, LEGACY];
const SNAPSHOT_ID = /^sha256:[0-9a-f]{64}$/;

/** The text of a regular file, or null for anything else. */
const regularFile = (path: string) => Effect.gen(function* () {
  const stat = yield* Effect.tryPromise(() => lstat(path)).pipe(Effect.orElseSucceed(() => null));
  return stat?.isFile() ? yield* attempt(() => readFile(path, "utf8")) : null;
});
/** A real directory: lstat does not follow the last link, so a symlinked folder is not one. */
const realDirectory = (path: string) => Effect.tryPromise(() => lstat(path)).pipe(Effect.map((stat) => stat.isDirectory()), Effect.orElseSucceed(() => false));

/**
 * An earlier install wrote the skill copy at `dir` when it is a real directory, its SKILL.md frontmatter names `name`,
 * and its snapshot.json has the shape the reference generator wrote. A symlink or any other folder is not the installer's.
 */
const installedSkill = (dir: string, name: string) => Effect.gen(function* () {
  if (!(yield* realDirectory(dir))) return false;
  const skill = yield* regularFile(join(dir, "SKILL.md"));
  const frontmatter = skill?.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  if (frontmatter === undefined || !new RegExp(`^name: ${name}$`, "m").test(frontmatter)) return false;
  const text = (yield* regularFile(join(dir, "snapshot.json")).pipe(Effect.orElseSucceed(() => null))) ?? "";
  const snapshot: any = yield* parseJson(text).pipe(Effect.orElseSucceed(() => undefined));
  return typeof snapshot?.schemaVersion === "number" && SNAPSHOT_ID.test(snapshot.snapshotId) && Array.isArray(snapshot.sources);
});

/**
 * The files of the skill copy at `dir` that the old reference generator wrote: references/standards.md,
 * references/components.md, references/components/<name>.md for each registered component, then snapshot.json and
 * SKILL.md last, so a retry after a partial failure still recognizes the copy. A file a user added stays.
 */
const generatedSkillFiles = (dir: string) => Effect.gen(function* () {
  // lstat does not follow the last link, so a symlinked references or references/components folder is skipped, never entered.
  const references = join(dir, "references");
  const inReferences = yield* realDirectory(references);
  const inComponents = inReferences && (yield* realDirectory(join(references, "components")));
  // The registry docs_guidance serves components from. Loaded only when an owned copy exists.
  const { componentGuidance } = yield* attempt(() => import("../../docs-model/src/authoring-guidance"));
  const candidates = [
    ...(inReferences ? ["references/standards.md", "references/components.md"] : []),
    ...(inComponents ? componentGuidance().map((component) => `references/components/${component.name}.md`) : []),
    "snapshot.json", "SKILL.md",
  ].map((file) => join(dir, file));
  const files: string[] = [];
  for (const path of candidates) if ((yield* regularFile(path)) !== null) files.push(path);
  return files;
});

/**
 * True when another tool manages `root`: the root or a folder between `home` and the root is a symlink, as when a
 * config sync links ~/.claude/skills into its own folder. Backups written there would not survive the next sync.
 */
const managedElsewhere = (root: string, home: string) => Effect.gen(function* () {
  const real = yield* Effect.tryPromise(() => realpath(root)).pipe(Effect.orElseSucceed(() => null));
  if (real === null) return true;
  const inside = relative(home, root);
  const expected = !inside.startsWith("..") && inside !== root
    ? join(yield* attempt(() => realpath(home)), inside)
    : join(yield* attempt(() => realpath(dirname(root))), basename(root));
  return real !== expected;
});

const plan = (options: InstallOptions) => Effect.gen(function* () {
  const clients = [...new Set(options.clients ?? ["codex", "claude", "pi"])] as ClientName[];
  if (!clients.length || clients.some((name) => !["codex", "claude", "pi"].includes(name))) return yield* fail("Choose codex, claude, pi, or all clients");
  const home = resolve(options.homeDir ?? homedir());
  // A supplied test home must never inherit real user configuration overrides.
  const useEnv = options.homeDir === undefined;
  const root = resolve(options.packageRoot ?? DEFAULT_PACKAGE_ROOT);
  const bunPath = options.bunPath ?? Bun.which("bun");
  if (!bunPath) return yield* fail("Bun is required. Install Bun, then run the installer again.");
  const command = { command: resolve(bunPath), args: [join(root, "src/cli.ts"), "mcp"] };
  const files: PlannedFile[] = [];
  const add = (path: string, kind: PlannedFile["kind"], make: (before: string | null) => Effect.Effect<string, InstallError>) => Effect.gen(function* () {
    const before = yield* existing(path);
    files.push({ path, kind, before, after: yield* make(before) });
  });
  /** Plan removal of a legacy file only when `owned` confirms an earlier install wrote it. */
  const retire = (path: string, kind: PlannedFile["kind"], owned: (before: string) => boolean) => Effect.gen(function* () {
    const before = yield* existing(path);
    if (before !== null && owned(before)) files.push({ path, kind, before, after: null });
  });
  if (clients.includes("codex")) {
    const dir = options.codexDir ?? (useEnv ? envSetting("CODEX_HOME") : undefined) ?? join(home, ".codex");
    yield* add(join(dir, "config.toml"), "config", (before) => codexConfigEffect(before ?? "", command.command, command.args));
  }
  if (clients.includes("claude")) {
    if (useEnv && envSetting("CLAUDE_CONFIG_DIR") && !options.claudeConfigFile) return yield* fail("CLAUDE_CONFIG_DIR is customized. Supply claudeConfigFile and claudeDir explicitly to avoid changing the wrong Claude configuration.");
    yield* add(options.claudeConfigFile ?? join(home, ".claude.json"), "config", (before) => Effect.gen(function* () {
      const config = before ? yield* object(yield* parseJson(before), "Claude config") : {};
      const servers = config.mcpServers === undefined ? {} : yield* object(config.mcpServers, "mcpServers");
      // The legacy entry is installer-owned when it runs a docs-mcp checkout's `cli.ts mcp`, the only shape install wrote.
      const legacy = servers[LEGACY];
      const legacyArgs = typeof legacy === "object" && legacy !== null ? (legacy as { args?: unknown }).args : undefined;
      const ownedLegacy = Array.isArray(legacyArgs) && legacyArgs.length === 2 && legacyArgs[1] === "mcp" && typeof legacyArgs[0] === "string" && legacyArgs[0].endsWith("docs-mcp/src/cli.ts");
      const { [LEGACY]: _legacy, ...kept } = servers;
      const remaining = ownedLegacy ? kept : servers;
      // Carry the legacy entry's options, such as env, into the renamed entry.
      const previous = servers[SERVER] !== undefined ? yield* object(servers[SERVER], SERVER) : ownedLegacy ? yield* object(legacy, LEGACY) : {};
      const { url: _url, headers: _headers, ...localOptions } = previous;
      const after = { ...config, mcpServers: { ...remaining, [SERVER]: { ...localOptions, type: "stdio", ...command } } };
      // Preserve formatting when no semantic change is necessary.
      return JSON.stringify(config) === JSON.stringify(after) && before ? before : JSON.stringify(after, null, 2) + "\n";
    }));
  }
  if (clients.includes("pi")) {
    const dir = options.piDir ?? (useEnv ? envSetting("PI_CODING_AGENT_DIR") : undefined) ?? join(home, ".pi/agent");
    yield* retire(join(dir, `extensions/${LEGACY}.ts`), "extension", (before) => before.startsWith("// Managed by Codecaine Docs."));
    yield* add(join(dir, `extensions/${SERVER}.ts`), "extension", () => Effect.succeed(`// Managed by Docs System. Re-run install to update this checkout path.\nimport { createPiExtension } from ${JSON.stringify(join(root, "src/pi-extension.ts"))};\nexport default createPiExtension(${JSON.stringify(command)});\n`));
  }
  // Earlier installs wrote the docs-system skill, and before it codecaine-docs, into these roots. Retire the copies they own.
  const skillRoots = new Set<string>();
  if (clients.includes("codex") || clients.includes("pi")) skillRoots.add(join(home, ".agents/skills"));
  if (clients.includes("claude")) skillRoots.add(join(options.claudeDir ?? join(home, ".claude"), "skills"));
  for (const skillRoot of skillRoots) for (const name of RETIRED_SKILLS) {
    if (yield* managedElsewhere(skillRoot, home)) continue;
    const dir = join(skillRoot, name);
    if (!(yield* installedSkill(dir, name))) continue;
    for (const path of yield* generatedSkillFiles(dir)) yield* retire(path, "skill", () => true);
  }
  return { clients, command, files };
});

/** Write `content` to `path` through a temp file and a rename, so a reader never sees half a file. */
const replaceFile = (path: string, content: string, mode: number, tag: string) => Effect.suspend(() => {
  const temp = `${path}.${tag}-${randomUUID()}.tmp`;
  return attempt(() => writeFile(temp, content, { flag: "wx", mode })).pipe(
    Effect.andThen(attempt(() => rename(temp, path))),
    Effect.ensuring(attempt(() => rm(temp, { force: true })).pipe(Effect.ignore)),
  );
});

/** Preview by default. Back up every changed existing file before an explicit write. */
const installClientsEffect = Effect.fn("install.clients")(function* (options: InstallOptions) {
  const planned = yield* plan(options);
  const result: InstallResult = {
    mode: options.write ? "write" : "preview", clients: planned.clients, command: planned.command, changes: [],
    notes: ["Restart Codex and Claude Code after installation. In pi, use /reload or start a new session.", "Each connection discovers its active workspace; no fixed project is written into user configuration.", "pi uses a native extension that forwards the same MCP tools. It has no built-in MCP client.", "Verify that each client calls docs_capabilities and completes a typed edit before considering setup accepted."],
  };
  // Complete parsing and generation for all clients before changing any user file.
  for (const file of planned.files) {
    const action = file.before === file.after ? "unchanged" : file.after === null ? "remove" : file.before === null ? "create" : "update";
    const change: InstallChange = { path: file.path, kind: file.kind, action, sha256: digest(file.after ?? ""), written: false };
    if (options.write && action !== "unchanged") {
      yield* attempt(() => mkdir(dirname(file.path), { recursive: true }));
      if ((yield* existing(file.path)) !== file.before) return yield* fail(`Configuration changed during installation: ${file.path}. Run the installer again.`);
      let mode = 0o600;
      if (file.before !== null) {
        const before = file.before;
        mode = (yield* attempt(() => lstat(file.path))).mode & 0o777;
        const backup = `${file.path}.codecaine-backup-${Date.now()}-${randomUUID()}`;
        change.backup = backup;
        change.backupSha256 = digest(before);
        yield* attempt(() => writeFile(backup, before, { flag: "wx", mode: 0o600 }));
      }
      if (file.after === null) {
        yield* attempt(() => rm(file.path));
        change.written = true;
        result.changes.push(change);
        continue;
      }
      yield* replaceFile(file.path, file.after, mode, "codecaine");
      change.written = true;
    }
    result.changes.push(change);
  }
  return result;
});

/** Promise facade of the installer. It rejects with InstallError. */
export const installClients = (options: InstallOptions = {}): Promise<InstallResult> => Effect.runPromise(installClientsEffect(options));

/** Check installed files against current sources: a preview install, read as a report. */
export const doctorClients = (options: InstallOptions = {}) => Effect.runPromise(installClientsEffect({ ...options, write: false }).pipe(Effect.map((preview) => {
  const checks = preview.changes.map((change) => ({ path: change.path, kind: change.kind, status: change.action === "unchanged" ? "ok" : change.action === "create" ? "missing" : change.action === "remove" ? "leftover" : "outdated" }));
  return { ok: checks.every((check) => check.status === "ok"), checks, notes: [...preview.notes, "Doctor checks installed files against current sources. Client connection and model-driven editing require the acceptance exercises."] };
})));

/** Restore one saved write result. Refuse to overwrite edits made since installation. */
const restoreEffect = Effect.fn("install.restore")(function* (report: InstallResult, options: { write?: boolean }) {
  if (report.mode !== "write") return yield* fail("Restore requires the saved result of an install --write run");
  const planned: Array<{ path: string; action: "remove-created-file" | "restore-backup"; content: string | null; expected: string | null }> = [];
  for (const change of report.changes.filter((entry) => entry.written).reverse()) {
    const current = yield* existing(change.path);
    if (change.action === "remove") {
      // Restore a removed legacy file from its backup, unless something has been written there since.
      const backup = change.backup ? yield* existing(change.backup) : null;
      if (current !== null) return yield* fail(`Refusing restore because the removed file was recreated: ${change.path}`);
      if (backup === null || digest(backup) !== change.backupSha256) return yield* fail(`Missing or modified installation backup: ${change.backup}`);
      planned.push({ path: change.path, action: "restore-backup", content: backup, expected: null });
      continue;
    }
    if (current === null || digest(current) !== change.sha256) return yield* fail(`Refusing restore because the installed file changed: ${change.path}`);
    if (change.action === "create") planned.push({ path: change.path, action: "remove-created-file", content: null, expected: current });
    else if (change.action === "update" && change.backup && change.backupSha256) {
      const backup = yield* existing(change.backup);
      if (backup === null || digest(backup) !== change.backupSha256) return yield* fail(`Missing or modified installation backup: ${change.backup}`);
      planned.push({ path: change.path, action: "restore-backup", content: backup, expected: current });
    } else return yield* fail(`Incomplete installation restore record: ${change.path}`);
  }
  if (options.write) for (const item of planned) {
    if ((yield* existing(item.path)) !== item.expected) return yield* fail(`File changed during restore: ${item.path}`);
    const content = item.content;
    if (content === null) yield* attempt(() => rm(item.path));
    else if (item.expected === null) yield* attempt(() => writeFile(item.path, content, { mode: 0o600, flag: "wx" }));
    else {
      const mode = (yield* attempt(() => lstat(item.path))).mode & 0o777;
      yield* replaceFile(item.path, content, mode, "codecaine-restore");
    }
  }
  return { mode: options.write ? "write" : "preview", changes: planned.map(({ path, action }) => ({ path, action, written: !!options.write })), notes: ["Backup files and empty directories are retained. Restart clients after restoring."] };
});

/** Promise facade of the restore. It rejects with InstallError. */
export const restoreInstallation = (report: InstallResult, options: { write?: boolean } = {}) => Effect.runPromise(restoreEffect(report, options));
