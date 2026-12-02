/**
 * The shared Codecaine env file (~/.config/codecaine/env): KEY=value lines every Codecaine service
 * reads, because background services do not inherit the user's shell. Same format and precedence
 * as docs-mcp/src/codecaine-env.ts, which this package cannot import.
 *
 * Every read goes through Config, so a caller can provide its own ConfigProvider. The sync facades
 * read the process env as it is at call time, so a new key needs no restart.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Config, ConfigProvider, Effect, Option, Redacted } from "effect";

/**
 * Runs an env read against the process env as it is now. The default ConfigProvider snapshots the
 * env on its first read, and these keys are read at call time.
 */
export const withProcessEnv = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.provideService(effect, ConfigProvider.ConfigProvider, ConfigProvider.fromEnv());

/** CODECAINE_ENV_FILE, else ~/.config/codecaine/env. */
const envFilePath = Config.String("CODECAINE_ENV_FILE").pipe(Config.withDefault(join(homedir(), ".config", "codecaine", "env")));

/** One variable: the env of the current ConfigProvider wins, then the file. An empty value counts as unset. */
export const codecaineEnvEffect = Effect.fn("codecaineEnv")(function* (name: string) {
  const fromEnv = yield* Config.String(name).pipe(Config.option);
  if (Option.isSome(fromEnv)) return fromEnv.value;
  return readEnvFile(yield* envFilePath)[name];
});

/** One secret, as codecaineEnvEffect reads it, kept Redacted until the request that sends it. */
export const codecaineSecretEffect = Effect.fn("codecaineSecret")(function* (name: string) {
  const fromEnv = yield* Config.Redacted(name).pipe(Config.option);
  if (Option.isSome(fromEnv)) return fromEnv.value;
  const value = readEnvFile(yield* envFilePath)[name];
  return value === undefined ? undefined : Redacted.make(value);
});

/** One variable. The process env wins. The file is read at call time, so a new key needs no restart. */
export function codecaineEnv(name: string): string | undefined {
  return Effect.runSync(withProcessEnv(codecaineEnvEffect(name)));
}

/** One process env variable, with no env file fallback. Undefined when unset or empty. */
export function processEnv(name: string): string | undefined {
  return Effect.runSync(withProcessEnv(Config.String(name).pipe(Config.option, Effect.map(Option.getOrUndefined))));
}

function readEnvFile(path: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2]!.trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    if (value) values[match[1]!] = value;
  }
  return values;
}

/** Token Gateway's OpenAI-compatible base: the fleet's model endpoint (it replaced codex-lb). */
export const TOKEN_GATEWAY_DEFAULT_URL = "http://100.104.171.122:8793/v1";
/** Key files under the home directory, first existing wins: the MacBook's, then services-01's. */
const TOKEN_GATEWAY_KEY_FILES = [".config/token-gateway/mini-macbook-key", ".config/token-gateway/mini-key"];

/** The gateway's /v1 base: TOKEN_GATEWAY_BASE_URL when set (a bare origin gets /v1), else the default. */
export const tokenGatewayUrlEffect = Effect.fn("tokenGatewayUrl")(function* () {
  const configured = (yield* codecaineEnvEffect("TOKEN_GATEWAY_BASE_URL"))?.trim().replace(/\/+$/, "");
  return configured ? withV1(configured) : TOKEN_GATEWAY_DEFAULT_URL;
});

/** A bare origin gets /v1. A URL with a path, or text that is not a URL, stays as it is. */
function withV1(configured: string): string {
  try {
    return new URL(configured).pathname === "/" ? `${configured}/v1` : configured;
  } catch {
    return configured;
  }
}

/** tokenGatewayUrlEffect against the process env as it is now. */
export function tokenGatewayUrl(): string {
  return Effect.runSync(withProcessEnv(tokenGatewayUrlEffect()));
}

/** The gateway key: TOKEN_GATEWAY_API_KEY, else the first existing key file under the home directory, trimmed. */
export const tokenGatewayKeyEffect = Effect.fn("tokenGatewayKey")(function* () {
  const fromEnv = yield* codecaineSecretEffect("TOKEN_GATEWAY_API_KEY");
  const trimmed = fromEnv === undefined ? undefined : Redacted.value(fromEnv).trim();
  return trimmed || keyFromFiles();
});

/** The first key file under the home directory that holds a key, trimmed. */
function keyFromFiles(): string | undefined {
  for (const file of TOKEN_GATEWAY_KEY_FILES) {
    try {
      const key = readFileSync(join(homedir(), file), "utf8").trim();
      if (key) return key;
    } catch {
      // Missing or unreadable: try the next file.
    }
  }
  return undefined;
}

/** tokenGatewayKeyEffect against the process env as it is now. */
export function tokenGatewayKey(): string | undefined {
  return Effect.runSync(withProcessEnv(tokenGatewayKeyEffect()));
}
