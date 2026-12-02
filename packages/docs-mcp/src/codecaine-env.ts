// Shared Codecaine environment: one private KEY=value file every Codecaine service reads.
// Background services do not inherit the user's shell, so keys live here instead of in .zshrc.
//
// Every setting this package reads goes through Config here: the process environment first, then
// this file. Effect's default ConfigProvider copies the environment once, at its first lookup, so
// each read builds its own provider. A key added to the file, or a setting a test changes, is read
// at the next call without a restart.
import { Config, ConfigProvider, Effect, Option } from 'effect';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** A set of environment variables: the process environment, or the settings a caller such as a test passes. */
export type Env = Readonly<Record<string, string | undefined>>;

const defined = (env: Env): Record<string, string> =>
 Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));

/** env, else the process environment as it is now. An empty variable counts as unset. */
const environment = (env?: Env): ConfigProvider.ConfigProvider => ConfigProvider.fromEnv(env ? { env: defined(env) } : undefined);

/** The env file: CODECAINE_ENV_FILE overrides the location, for tests and isolated services. */
export const codecaineEnvFile = Config.String('CODECAINE_ENV_FILE').pipe(
 Config.withDefault(join(homedir(), '.config', 'codecaine', 'env')),
);

/** The path of the env file that env names. */
export const codecaineEnvPath = (env?: Env): string => Effect.runSync(codecaineEnvFile.parse(environment(env)));

/** Parse KEY=value lines. Comments, blank lines, malformed lines, and empty values are skipped. */
export function parseCodecaineEnv(text: string): Record<string, string> {
 const out: Record<string, string> = {};
 for (const raw of text.split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  const [, name, rawValue] = match ?? [];
  if (name === undefined || rawValue === undefined) continue;
  let value = rawValue.trim();
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
  if (value) out[name] = value;
 }
 return out;
}

/** The file's variables. A missing or unreadable file reads as empty. */
export function readCodecaineEnv(path = codecaineEnvPath()): Record<string, string> {
 try { return parseCodecaineEnv(readFileSync(path, 'utf8')); } catch { return {}; }
}

/**
 * The process environment over the env file, as one record: a variable that is set and not empty in the process wins.
 * Code that takes an Env (root-marker.ts, upstream-guard.ts) reads this by default, so a setting kept in the env file
 * reaches it as it did when the CLI copied the file into the process environment at startup.
 */
export const currentEnv = (): Env => {
 const own = Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '');
 return { ...readCodecaineEnv(), ...Object.fromEntries(own) };
};

/** The Config source of one read: env (default: the process environment as it is now), then the env file it names. */
export const settingsProvider = (env?: Env): ConfigProvider.ConfigProvider =>
 ConfigProvider.orElse(environment(env), ConfigProvider.fromUnknown(readCodecaineEnv(codecaineEnvPath(env))));

/** Read one setting now. A setting with no default that is missing throws its ConfigError. */
export const readSetting = <A>(config: Config.Config<A>, env?: Env): A => Effect.runSync(config.parse(settingsProvider(env)));

/** One variable, read at call time so a newly added key works without a restart. The process environment wins. */
export const codecaineEnv = (name: string, env?: Env): string | undefined =>
 Option.getOrUndefined(readSetting(Config.option(Config.String(name)), env));
