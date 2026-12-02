import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

// TODO(port:A-FN): existing: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function existing(path: string): Promise<string | null> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error(`Refusing to replace symlink ${path}. Supply its actual target as an explicit installer path.`);
    if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`);
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

/** Preserve all unrelated TOML, including comments. Reject unmanaged name collisions. */
export function codexConfig(before: string, command: string, args: string[]): string {
  const legacyStart = before.indexOf(LEGACY_START);
  const legacyEnd = before.indexOf(LEGACY_END);
  if ((legacyStart < 0) !== (legacyEnd < 0) || (legacyStart >= 0 && legacyEnd < legacyStart)) throw new Error("Incomplete legacy managed block in Codex config");
  const supported = new Set(["command", "args", "startup_timeout_sec", "tool_timeout_sec"]);
  // The legacy block is installer-owned. Drop it, and put the renamed block in its place when there is none yet.
  if (legacyStart >= 0) {
    // Refuse custom fields, such as `enabled = false` or `env`, rather than silently discard them.
    const legacyServers = object(Bun.TOML.parse(before), "Codex config").mcp_servers as Record<string, unknown> | undefined;
    const legacy = legacyServers?.[LEGACY] === undefined ? {} : object(legacyServers[LEGACY], LEGACY);
    if (Object.keys(legacy).some((key) => !supported.has(key))) throw new Error(`The managed Codex ${LEGACY} server has custom fields. Move its configuration out of installer management before reinstalling.`);
    const rest = before.slice(legacyEnd + LEGACY_END.length);
    before = before.slice(0, legacyStart) + (before.includes(START) ? rest.replace(/^\n/, "") : `${START}\n${END}${rest}`);
  }
  const parsed = object(Bun.TOML.parse(before), "Codex config");
  const start = before.indexOf(START);
  const end = before.indexOf(END);
  if ((start < 0) !== (end < 0) || (start >= 0 && end < start)) throw new Error("Incomplete Docs System managed block in Codex config");
  const servers = parsed.mcp_servers === undefined ? {} : object(parsed.mcp_servers, "mcp_servers");
  if (start < 0 && servers[SERVER] !== undefined) {
    throw new Error(`Codex already has an unmanaged ${SERVER} server. Rename that entry or remove it before installing; other MCP servers are preserved.`);
  }
  const block = `${START}\n[mcp_servers.${SERVER}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 30\ntool_timeout_sec = 120\n${END}`;
  if (start >= 0 && servers[SERVER] !== undefined) {
    // The block is installer-owned. Refuse custom fields rather than silently discard them.
    const owned = object(servers[SERVER], SERVER);
    if (Object.keys(owned).some((key) => !supported.has(key))) throw new Error("The managed Codex server has custom fields. Move its configuration out of installer management before reinstalling.");
  }
  const after = start < 0 ? `${before}${before && !before.endsWith("\n") ? "\n" : ""}\n${block}\n` : before.slice(0, start) + block + before.slice(end + END.length);
  Bun.TOML.parse(after);
  return after;
}

/** The skill copies earlier installs wrote. Agents now read the guidance through the Docs tools. */
const RETIRED_SKILLS = [SERVER, LEGACY];
const SNAPSHOT_ID = /^sha256:[0-9a-f]{64}$/;

// TODO(port:A-FN): regularFile: it returns `stat?.isFile() ? readFile(path, "utf8") : null`, which may be a Promise
async function regularFile(path: string): Promise<string | null> {
  const stat = await lstat(path).catch(() => null);
  return stat?.isFile() ? readFile(path, "utf8") : null;
}

// TODO(port:A-FN): installedSkill: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * An earlier install wrote the skill copy at `dir` when it is a real directory, its SKILL.md frontmatter names `name`,
 * and its snapshot.json has the shape the reference generator wrote. A symlink or any other folder is not the installer's.
 */
async function installedSkill(dir: string, name: string): Promise<boolean> {
  if (!(await lstat(dir).catch(() => null))?.isDirectory()) return false;
  const skill = await regularFile(join(dir, "SKILL.md"));
  const frontmatter = skill?.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  if (frontmatter === undefined || !new RegExp(`^name: ${name}$`, "m").test(frontmatter)) return false;
  try {
    const snapshot = JSON.parse(await regularFile(join(dir, "snapshot.json")) ?? "");
    return typeof snapshot?.schemaVersion === "number" && SNAPSHOT_ID.test(snapshot.snapshotId) && Array.isArray(snapshot.sources);
  } catch {
    return false;
  }
}

// TODO(port:A-FN): generatedSkillFiles: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * The files of the skill copy at `dir` that the old reference generator wrote: references/standards.md,
 * references/components.md, references/components/<name>.md for each registered component, then snapshot.json and
 * SKILL.md last, so a retry after a partial failure still recognizes the copy. A file a user added stays.
 */
async function generatedSkillFiles(dir: string): Promise<string[]> {
  // lstat does not follow the last link, so a symlinked references or references/components folder is skipped, never entered.
  // TODO(port:A-CALLBACK): realDirectory: it sits inside a ported function, and a runner must not run inside an Effect
  const realDirectory = async (path: string) => (await lstat(path).catch(() => null))?.isDirectory() === true;
  const references = join(dir, "references");
  const inReferences = await realDirectory(references);
  const inComponents = inReferences && await realDirectory(join(references, "components"));
  // The registry docs_guidance serves components from. Loaded only when an owned copy exists.
  const { componentGuidance } = await import("../../docs-model/src/authoring-guidance");
  const candidates = [
    ...(inReferences ? ["references/standards.md", "references/components.md"] : []),
    ...(inComponents ? componentGuidance().map((component) => `references/components/${component.name}.md`) : []),
    "snapshot.json", "SKILL.md",
  ].map((file) => join(dir, file));
  const files: string[] = [];
  for (const path of candidates) if (await regularFile(path) !== null) files.push(path);
  return files;
}

// TODO(port:A-FN): managedElsewhere: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * True when another tool manages `root`: the root or a folder between `home` and the root is a symlink, as when a
 * config sync links ~/.claude/skills into its own folder. Backups written there would not survive the next sync.
 */
async function managedElsewhere(root: string, home: string): Promise<boolean> {
  const real = await realpath(root).catch(() => null);
  if (real === null) return true;
  const inside = relative(home, root);
  const expected = !inside.startsWith("..") && inside !== root
    ? join(await realpath(home), inside)
    : join(await realpath(dirname(root)), basename(root));
  return real !== expected;
}

// TODO(port:A-FN): plan: convertible: no await or throw in try, no runner in reach, no returned Promise
async function plan(options: InstallOptions) {
  const clients = [...new Set(options.clients ?? ["codex", "claude", "pi"])] as ClientName[];
  if (!clients.length || clients.some((name) => !["codex", "claude", "pi"].includes(name))) throw new Error("Choose codex, claude, pi, or all clients");
  const home = resolve(options.homeDir ?? homedir());
  // A supplied test home must never inherit real user configuration overrides.
  const useEnv = options.homeDir === undefined;
  const root = resolve(options.packageRoot ?? DEFAULT_PACKAGE_ROOT);
  const bunPath = options.bunPath ?? Bun.which("bun");
  if (!bunPath) throw new Error("Bun is required. Install Bun, then run the installer again.");
  const command = { command: resolve(bunPath), args: [join(root, "src/cli.ts"), "mcp"] };
  const files: PlannedFile[] = [];
  // TODO(port:A-CALLBACK): add: it sits inside a ported function, and a runner must not run inside an Effect
  const add = async (path: string, kind: PlannedFile["kind"], make: (before: string | null) => string) => {
    const before = await existing(path);
    files.push({ path, kind, before, after: make(before) });
  };
  // TODO(port:A-CALLBACK): retire: it sits inside a ported function, and a runner must not run inside an Effect
  /** Plan removal of a legacy file only when `owned` confirms an earlier install wrote it. */
  const retire = async (path: string, kind: PlannedFile["kind"], owned: (before: string) => boolean) => {
    const before = await existing(path);
    if (before !== null && owned(before)) files.push({ path, kind, before, after: null });
  };
  if (clients.includes("codex")) {
    const dir = options.codexDir ?? (useEnv ? process.env.CODEX_HOME : undefined) ?? join(home, ".codex");
    await add(join(dir, "config.toml"), "config", (before) => codexConfig(before ?? "", command.command, command.args));
  }
  if (clients.includes("claude")) {
    if (useEnv && process.env.CLAUDE_CONFIG_DIR && !options.claudeConfigFile) throw new Error("CLAUDE_CONFIG_DIR is customized. Supply claudeConfigFile and claudeDir explicitly to avoid changing the wrong Claude configuration.");
    await add(options.claudeConfigFile ?? join(home, ".claude.json"), "config", (before) => {
      const config = before ? object(JSON.parse(before), "Claude config") : {};
      const servers = config.mcpServers === undefined ? {} : object(config.mcpServers, "mcpServers");
      // The legacy entry is installer-owned when it runs a docs-mcp checkout's `cli.ts mcp`, the only shape install wrote.
      const legacy = servers[LEGACY];
      const legacyArgs = typeof legacy === "object" && legacy !== null ? (legacy as { args?: unknown }).args : undefined;
      const ownedLegacy = Array.isArray(legacyArgs) && legacyArgs.length === 2 && legacyArgs[1] === "mcp" && typeof legacyArgs[0] === "string" && legacyArgs[0].endsWith("docs-mcp/src/cli.ts");
      const { [LEGACY]: _legacy, ...kept } = servers;
      const remaining = ownedLegacy ? kept : servers;
      // Carry the legacy entry's options, such as env, into the renamed entry.
      const previous = servers[SERVER] !== undefined ? object(servers[SERVER], SERVER) : ownedLegacy ? object(legacy, LEGACY) : {};
      const { url: _url, headers: _headers, ...localOptions } = previous;
      const after = { ...config, mcpServers: { ...remaining, [SERVER]: { ...localOptions, type: "stdio", ...command } } };
      // Preserve formatting when no semantic change is necessary.
      return JSON.stringify(config) === JSON.stringify(after) && before ? before : JSON.stringify(after, null, 2) + "\n";
    });
  }
  if (clients.includes("pi")) {
    const dir = options.piDir ?? (useEnv ? process.env.PI_CODING_AGENT_DIR : undefined) ?? join(home, ".pi/agent");
    await retire(join(dir, `extensions/${LEGACY}.ts`), "extension", (before) => before.startsWith("// Managed by Codecaine Docs."));
    await add(join(dir, `extensions/${SERVER}.ts`), "extension", () => `// Managed by Docs System. Re-run install to update this checkout path.\nimport { createPiExtension } from ${JSON.stringify(join(root, "src/pi-extension.ts"))};\nexport default createPiExtension(${JSON.stringify(command)});\n`);
  }
  // Earlier installs wrote the docs-system skill, and before it codecaine-docs, into these roots. Retire the copies they own.
  const skillRoots = new Set<string>();
  if (clients.includes("codex") || clients.includes("pi")) skillRoots.add(join(home, ".agents/skills"));
  if (clients.includes("claude")) skillRoots.add(join(options.claudeDir ?? join(home, ".claude"), "skills"));
  for (const skillRoot of skillRoots) for (const name of RETIRED_SKILLS) {
    if (await managedElsewhere(skillRoot, home)) continue;
    const dir = join(skillRoot, name);
    if (!await installedSkill(dir, name)) continue;
    for (const path of await generatedSkillFiles(dir)) await retire(path, "skill", () => true);
  }
  return { clients, command, files };
}

// TODO(port:A-FN): installClients: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Preview by default. Back up every changed existing file before an explicit write. */
export async function installClients(options: InstallOptions = {}): Promise<InstallResult> {
  const planned = await plan(options);
  const result: InstallResult = {
    mode: options.write ? "write" : "preview", clients: planned.clients, command: planned.command, changes: [],
    notes: ["Restart Codex and Claude Code after installation. In pi, use /reload or start a new session.", "Each connection discovers its active workspace; no fixed project is written into user configuration.", "pi uses a native extension that forwards the same MCP tools. It has no built-in MCP client.", "Verify that each client calls docs_capabilities and completes a typed edit before considering setup accepted."],
  };
  // Complete parsing and generation for all clients before changing any user file.
  for (const file of planned.files) {
    const action = file.before === file.after ? "unchanged" : file.after === null ? "remove" : file.before === null ? "create" : "update";
    const change: InstallChange = { path: file.path, kind: file.kind, action, sha256: digest(file.after ?? ""), written: false };
    if (options.write && action !== "unchanged") {
      await mkdir(dirname(file.path), { recursive: true });
      if (await existing(file.path) !== file.before) throw new Error(`Configuration changed during installation: ${file.path}. Run the installer again.`);
      let mode = 0o600;
      if (file.before !== null) {
        mode = (await lstat(file.path)).mode & 0o777;
        change.backup = `${file.path}.codecaine-backup-${Date.now()}-${randomUUID()}`;
        change.backupSha256 = digest(file.before);
        await writeFile(change.backup, file.before, { flag: "wx", mode: 0o600 });
      }
      if (file.after === null) {
        await rm(file.path);
        change.written = true;
        result.changes.push(change);
        continue;
      }
      const temp = `${file.path}.codecaine-${randomUUID()}.tmp`;
      try {
        await writeFile(temp, file.after, { flag: "wx", mode });
        await rename(temp, file.path);
      } finally {
        await rm(temp, { force: true });
      }
      change.written = true;
    }
    result.changes.push(change);
  }
  return result;
}

// TODO(port:A-FN): doctorClients: it uses `installClients` where the rule cannot yield an Effect, and a runner must not run inside an Effect
export async function doctorClients(options: InstallOptions = {}) {
  const preview = await installClients({ ...options, write: false });
  const checks = preview.changes.map((change) => ({ path: change.path, kind: change.kind, status: change.action === "unchanged" ? "ok" : change.action === "create" ? "missing" : change.action === "remove" ? "leftover" : "outdated" }));
  return { ok: checks.every((check) => check.status === "ok"), checks, notes: [...preview.notes, "Doctor checks installed files against current sources. Client connection and model-driven editing require the acceptance exercises."] };
}

// TODO(port:A-FN): restoreInstallation: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Restore one saved write result. Refuse to overwrite edits made since installation. */
export async function restoreInstallation(report: InstallResult, options: { write?: boolean } = {}) {
  if (report.mode !== "write") throw new Error("Restore requires the saved result of an install --write run");
  const planned: Array<{ path: string; action: "remove-created-file" | "restore-backup"; content: string | null; expected: string | null }> = [];
  for (const change of report.changes.filter((entry) => entry.written).reverse()) {
    const current = await existing(change.path);
    if (change.action === "remove") {
      // Restore a removed legacy file from its backup, unless something has been written there since.
      const backup = change.backup ? await existing(change.backup) : null;
      if (current !== null) throw new Error(`Refusing restore because the removed file was recreated: ${change.path}`);
      if (backup === null || digest(backup) !== change.backupSha256) throw new Error(`Missing or modified installation backup: ${change.backup}`);
      planned.push({ path: change.path, action: "restore-backup", content: backup, expected: null });
      continue;
    }
    if (current === null || digest(current) !== change.sha256) throw new Error(`Refusing restore because the installed file changed: ${change.path}`);
    if (change.action === "create") planned.push({ path: change.path, action: "remove-created-file", content: null, expected: current });
    else if (change.action === "update" && change.backup && change.backupSha256) {
      const backup = await existing(change.backup);
      if (backup === null || digest(backup) !== change.backupSha256) throw new Error(`Missing or modified installation backup: ${change.backup}`);
      planned.push({ path: change.path, action: "restore-backup", content: backup, expected: current });
    } else throw new Error(`Incomplete installation restore record: ${change.path}`);
  }
  if (options.write) for (const item of planned) {
    if (await existing(item.path) !== item.expected) throw new Error(`File changed during restore: ${item.path}`);
    if (item.content === null) await rm(item.path);
    else if (item.expected === null) await writeFile(item.path, item.content, { mode: 0o600, flag: "wx" });
    else {
      const mode = (await lstat(item.path)).mode & 0o777;
      const temp = `${item.path}.codecaine-restore-${randomUUID()}.tmp`;
      try {
        await writeFile(temp, item.content, { mode, flag: "wx" });
        await rename(temp, item.path);
      } finally { await rm(temp, { force: true }); }
    }
  }
  return { mode: options.write ? "write" : "preview", changes: planned.map(({ path, action }) => ({ path, action, written: !!options.write })), notes: ["Backup files and empty directories are retained. Restart clients after restoring."] };
}
