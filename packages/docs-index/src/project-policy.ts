import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Data, Effect, Schema } from "effect"

/**
 * Project policy shared by every host (MCP service, standalone serve, kernel
 * edit-session, CLI export): the `exclude` globs a project's
 * `codecaine.docs.json` declares. Read from disk, validated once here, so a
 * fresh process honors the policy without any discovery step.
 */

export const DOCS_PROJECT_CONFIG = "codecaine.docs.json";

/** A codecaine.docs.json that cannot be read or fails validation; the policy fails closed. */
export class DocsProjectConfigError extends Data.TaggedError("DocsProjectConfigError")<{ readonly message: string }> {}

const configError = (message: string) => new DocsProjectConfigError({ message });

/**
 * Validates codecaine.docs.json `"exclude"`: an array of relative glob
 * strings without `..` segments, returned without a leading `./`. Missing
 * means none. Anything else throws, so a malformed policy fails closed.
 */
export function validateExcludeGlobsEffect(value: unknown, configPath: string): Effect.Effect<string[], DocsProjectConfigError> {
  return Effect.suspend(() => {
    if (value === undefined) return Effect.succeed([]);
    const invalid = Effect.fail(configError(`Invalid exclude in ${configPath}: use relative glob strings without '..'`));
    if (!Array.isArray(value)) return invalid;
    const globs: string[] = [];
    for (const glob of value) {
      if (typeof glob !== "string" || glob.includes("\0") || isAbsolute(glob) || glob.startsWith("\\")) return invalid;
      const normalized = glob.replace(/^(\.\/)+/, "");
      if (!normalized || normalized.split("/").some((part) => part === "..")) return invalid;
      globs.push(normalized);
    }
    return Effect.succeed(globs);
  });
}

/** Sync facade of `validateExcludeGlobsEffect`: throws `DocsProjectConfigError`. */
export function validateExcludeGlobs(value: unknown, configPath: string): string[] {
  return Effect.runSync(validateExcludeGlobsEffect(value, configPath));
}

/** True when `path` is `ancestor` or lies below it (lexically). */
function isAtOrBelow(ancestor: string, path: string): boolean {
  if (path === ancestor) return true;
  const rel = relative(ancestor, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** A structurally valid codecaine.docs.json. */
export const DocsProjectConfig = Schema.Struct({
  /** The config's own folder. */
  folder: Schema.mutableKey(Schema.String),
  /** `docsRoot` as declared (relative to `folder`); undefined when absent. */
  docsRoot: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** The declared docs root resolved against `folder` (default `docs`); lexical. */
  docsRootPath: Schema.mutableKey(Schema.String),
  /** Validated `exclude` globs (empty when absent). */
  exclude: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  /** Validated `products` (undefined when absent). */
  products: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  /** The parsed object, for fields this validator does not own (name, repository, ...). */
  record: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)))
})
export type DocsProjectConfig = typeof DocsProjectConfig.Type

/**
 * Structural validation of a codecaine.docs.json, shared by central discovery
 * and every host's policy loader (MCP service, standalone serve, kernel
 * edit-session, CLI export), so all of them accept and refuse the same
 * configs. Fails closed: a value that is not a JSON object, invalid
 * `products`, a present non-string or empty `docsRoot`, a `docsRoot` outside
 * the config's folder, or an invalid `exclude` throws.
 */
export const validateDocsProjectConfigEffect = Effect.fn("validateDocsProjectConfig")(function* (
  value: unknown,
  configPath: string,
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return yield* configError(`Invalid ${configPath}: expected a JSON object`);
  }
  const record = value as Record<string, unknown>;
  const folder = dirname(configPath);
  if (
    record.products !== undefined &&
    (!Array.isArray(record.products) || record.products.some((product) => typeof product !== "string"))
  ) {
    return yield* configError(`Invalid products in ${configPath}`);
  }
  const declared = record.docsRoot;
  if (declared !== undefined && (typeof declared !== "string" || declared.trim() === "" || declared.includes("\0"))) {
    return yield* configError(`Invalid docsRoot in ${configPath}`);
  }
  const docsRootPath = resolve(folder, declared ?? "docs");
  if (!isAtOrBelow(folder, docsRootPath)) return yield* configError(`docsRoot must be inside project: ${folder}`);
  const exclude = yield* validateExcludeGlobsEffect(record.exclude, configPath);
  const config: DocsProjectConfig = {
    folder,
    ...(declared !== undefined ? { docsRoot: declared } : {}),
    docsRootPath,
    exclude,
    ...(record.products !== undefined ? { products: record.products as string[] } : {}),
    record,
  };
  return config;
});

/** Sync facade of `validateDocsProjectConfigEffect`: throws `DocsProjectConfigError`. */
export function validateDocsProjectConfig(value: unknown, configPath: string): DocsProjectConfig {
  return Effect.runSync(validateDocsProjectConfigEffect(value, configPath));
}

/** Parses and validates codecaine.docs.json text; unparsable JSON fails with `Cannot read <path>`. */
export const parseDocsProjectConfigEffect = Effect.fn("parseDocsProjectConfig")(function* (raw: string, configPath: string) {
  const value: unknown = yield* Effect.try({
    try: () => JSON.parse(raw),
    catch: (error) => configError(`Cannot read ${configPath}: ${error instanceof Error ? error.message : String(error)}`),
  });
  return yield* validateDocsProjectConfigEffect(value, configPath);
});

/** Sync facade of `parseDocsProjectConfigEffect`: throws `DocsProjectConfigError`. */
export function parseDocsProjectConfig(raw: string, configPath: string): DocsProjectConfig {
  return Effect.runSync(parseDocsProjectConfigEffect(raw, configPath));
}

/** The read of a config file failed; `missing` reads as "no config". */
class ConfigReadFailed extends Data.TaggedError("ConfigReadFailed")<{ readonly cause: unknown }> {
  get code(): string | undefined {
    return (this.cause as NodeJS.ErrnoException | undefined)?.code;
  }
  get missing(): boolean {
    return this.code === "ENOENT" || this.code === "ENOTDIR";
  }
}

/**
 * Reads and validates the codecaine.docs.json at `configPath`: undefined when
 * there is none, the validated config otherwise. Any other read error, and
 * any structural error, throws. This is the one place configs are read.
 */
export const readDocsProjectConfigSyncEffect = Effect.fn("readDocsProjectConfigSync")(function* (configPath: string) {
  const raw = yield* Effect.try({
    try: (): string | undefined => readFileSync(configPath, "utf8"),
    catch: (cause) => new ConfigReadFailed({ cause }),
  }).pipe(
    Effect.catchIf((failure) => failure.missing, () => Effect.succeed(undefined)),
    Effect.mapError((failure) => configError(`Cannot read ${configPath}: ${failure.code ?? String(failure.cause)}`)),
  );
  if (raw === undefined) return undefined;
  return yield* parseDocsProjectConfigEffect(raw, configPath);
});

/** Sync facade of `readDocsProjectConfigSyncEffect`: throws `DocsProjectConfigError`. */
export function readDocsProjectConfigSync(configPath: string): DocsProjectConfig | undefined {
  return Effect.runSync(readDocsProjectConfigSyncEffect(configPath));
}

/** Async form of `readDocsProjectConfigSync` (central discovery). */
export const readDocsProjectConfigEffect = Effect.fn("readDocsProjectConfig")(function* (configPath: string) {
  const raw = yield* Effect.tryPromise({
    try: (): Promise<string | undefined> => readFile(configPath, "utf8"),
    catch: (cause) => new ConfigReadFailed({ cause }),
  }).pipe(
    Effect.catchIf((failure) => failure.missing, () => Effect.succeed(undefined)),
    Effect.mapError(({ cause }) =>
      configError(`Cannot read ${configPath}: ${cause instanceof Error ? cause.message : String(cause)}`),
    ),
  );
  if (raw === undefined) return undefined;
  return yield* parseDocsProjectConfigEffect(raw, configPath);
});

/** Promise facade of `readDocsProjectConfigEffect`: rejects with `DocsProjectConfigError`. */
export async function readDocsProjectConfig(configPath: string): Promise<DocsProjectConfig | undefined> {
  return Effect.runPromise(readDocsProjectConfigEffect(configPath));
}

/** One project's exclude globs, as they apply under a given docs root. */
export const DocsProjectExcludeScope = Schema.Struct({
  /** The codecaine.docs.json that declares the globs. */
  configPath: Schema.mutableKey(Schema.String),
  /** The project's canonical docs root (the globs are relative to it). */
  projectDocsRoot: Schema.mutableKey(Schema.String),
  /**
   * The served docs root relative to `projectDocsRoot` ("" when they are the
   * same). A path relative to the served root is matched as `prefix/path`.
   */
  prefix: Schema.mutableKey(Schema.String),
  exclude: Schema.mutableKey(Schema.Array(Schema.String))
})
export type DocsProjectExcludeScope = typeof DocsProjectExcludeScope.Type

export const DocsProjectPolicy = Schema.Struct({
  /** The canonical docs root the policy was loaded for. */
  docsRoot: Schema.mutableKey(Schema.String),
  /** Scopes whose project docs root is `docsRoot` itself or one of its ancestors, nearest first. */
  scopes: Schema.mutableKey(Schema.mutable(Schema.Array(DocsProjectExcludeScope)))
})
export type DocsProjectPolicy = typeof DocsProjectPolicy.Type

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Loads the exclude policy that governs `docsRoot`: every codecaine.docs.json
 * found at `docsRoot` or one of its ancestors whose declared docs root
 * (`docsRoot`, default `docs`, resolved against the config's folder) is
 * `docsRoot` or contains it. A knowledge base with `"docsRoot": "."` thus
 * governs both a host that serves the knowledge base and one that serves a
 * folder inside it. Fails closed: an unreadable config file, or any config on
 * the way up that fails `validateDocsProjectConfig` (unparsable JSON, a
 * non-object, a present non-string `docsRoot`, invalid `products` or
 * `exclude`), fails before any corpus access.
 */
export const loadDocsProjectPolicyEffect = Effect.fn("loadDocsProjectPolicy")(function* (docsRoot: string) {
  const served = canonical(docsRoot);
  const scopes: DocsProjectExcludeScope[] = [];
  for (let folder = served; ; folder = dirname(folder)) {
    const configPath = join(folder, DOCS_PROJECT_CONFIG);
    // Every config met is validated structurally (the same validator central
    // discovery uses): a malformed one fails closed instead of reading as "no policy".
    const config = yield* readDocsProjectConfigSyncEffect(configPath);
    if (config) {
      const projectDocsRoot = canonical(config.docsRootPath);
      // A docs root that a symbolic link carries out of its project is refused, as discovery does.
      if (!isAtOrBelow(folder, projectDocsRoot)) return yield* configError(`docsRoot symlink escapes project: ${folder}`);
      if (isAtOrBelow(projectDocsRoot, served) && config.exclude.length > 0) {
        scopes.push({
          configPath,
          projectDocsRoot,
          prefix: relative(projectDocsRoot, served).split(sep).join("/"),
          exclude: Object.freeze([...config.exclude]),
        });
      }
    }
    if (folder === dirname(folder)) break;
  }
  const policy: DocsProjectPolicy = { docsRoot: served, scopes };
  return policy;
});

/** Sync facade of `loadDocsProjectPolicyEffect`: throws `DocsProjectConfigError`. */
export function loadDocsProjectPolicy(docsRoot: string): DocsProjectPolicy {
  return Effect.runSync(loadDocsProjectPolicyEffect(docsRoot));
}
