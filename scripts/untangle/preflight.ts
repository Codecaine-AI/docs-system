// Run from Bun with --no-env-file. Only the capture owner starts server children.
// const run = createPreflight(); try { ... await run.spawn(entry) ... } finally { run.close(); }
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { Console, Effect } from "effect";
import policy from "./environment.json";
import { checkSourceEffect, PreflightFailure, repo } from "./preflight-scan";
import { io, runScript, ScriptFailure } from "../lib/script-failure.ts";

const deadOrigin = "http://127.0.0.1:65534";
function inside(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

// A timeout, a permission error, or a successful connection cannot prove refusal.
const requireRefused = Effect.fn("requireRefused")(function* (origin: string) {
  const target = new URL(origin);
  if (target.origin !== deadOrigin || target.href !== deadOrigin + "/") return yield* new PreflightFailure({ message: "Unsafe dead URL" });
  yield* Effect.tryPromise({
    try: () => new Promise<void>((accept, reject) => {
      const socket = net.createConnection({ host: target.hostname, port: Number(target.port) });
      socket.once("connect", () => { socket.destroy(); reject(new Error("Dead URL answered")); });
      socket.setTimeout(1000, () => { socket.destroy(); reject(new Error("Dead URL probe timed out")); });
      socket.once("error", error => {
        if ("code" in error && error.code === "ECONNREFUSED") accept();
        else reject(error);
      });
    }),
    catch: (cause) => new PreflightFailure({ message: cause instanceof Error ? cause.message : String(cause) }),
  });
});

const rejectLinks = Effect.fn("rejectLinks")(function* (dir: string) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.isSymbolicLink()) return yield* new PreflightFailure({ message: `Unsafe symlink: ${join(dir, item.name)}` });
    if (item.isDirectory()) yield* rejectLinks(join(dir, item.name));
  }
});

// Paths in child arguments are absolute. Port zero asks the kernel for a free port.
// The docs CLI ignores DOCS_PORT, and defaults to a managed hub without --standalone.
const captureArgs = Effect.fn("captureArgs")(function* (entry: string, args: readonly string[], root: string) {
  if (entry === join(repo, "packages/docs-cli/src/index.ts")) {
    if (args[0] !== "serve" || !args.includes("--standalone") || !args.includes("--port") || !args.includes("--root")) {
      return yield* new PreflightFailure({ message: "Use serve --standalone --root <temp path> --port 0" });
    }
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if ((i === 0 && arg === "serve") || arg === "--standalone") continue;
    if (arg === "--host" && args[++i] === "127.0.0.1") continue;
    if ((arg === "--port" || arg === "--ui-port") && args[++i] === "0") continue;
    if (["--root", "--themes-root", "--workspace"].includes(arg)) {
      const path = args[++i];
      if (path && isAbsolute(path) && inside(root, resolve(path)) && resolve(path) === path) continue;
    }
    return yield* new PreflightFailure({ message: `Unsupported or unsafe capture argument: ${arg}` });
  }
});

export const createPreflightEffect = Effect.fn("createPreflight")(function* () {
  yield* checkSourceEffect();
  const root = mkdtempSync(join(realpathSync(tmpdir()), "docs-preflight-"));
  const rootId = lstatSync(root);
  const originalRoot = Effect.fn("originalRoot")(function* () {
    const stat = lstatSync(root);
    if (stat.dev !== rootId.dev || stat.ino !== rootId.ino || realpathSync(root) !== root) {
      return yield* new PreflightFailure({ message: "Temporary root was replaced" });
    }
  });
  const closeEffect = Effect.fn("close")(function* () { yield* originalRoot(); rmSync(root, { recursive: true }); });
  const env: Record<string, string> = Object.create(null);
  yield* Effect.gen(function* () {
    for (const [key, name] of Object.entries({ ...policy.directory, ...policy.file })) {
      const path = resolve(root, name);
      if (!inside(root, path) || path === root) return yield* new PreflightFailure({ message: `Unsafe path for ${key}` });
      if (Object.hasOwn(policy.directory, key)) mkdirSync(path, { recursive: true, mode: 0o700 });
      env[key] = path;
    }
    for (const key of policy.deadUrl) env[key] = deadOrigin;
    for (const key of policy.ephemeralPort) env[key] = "0";
    Object.assign(env, policy.constant);
    for (const key of Object.keys(env)) {
      if (policy.secret.includes(key) || (key !== "TOKEN_GATEWAY_BASE_URL" && /(?:SECRET|PASSWORD|CREDENTIAL|TOKEN|API_KEY|PRIVATE_KEY)/.test(key))) {
        return yield* new PreflightFailure({ message: `Secret forbidden in child environment: ${key}` });
      }
    }
  }).pipe(Effect.tapError(() => closeEffect()));
  const checkEffect = Effect.fn("check")(function* () {
    yield* originalRoot();
    yield* rejectLinks(root);
    for (const path of [
      env.CODECAINE_ENV_FILE,
      join(env.HOME, ".config/token-gateway/mini-macbook-key"),
      join(env.HOME, ".config/token-gateway/mini-key"),
    ]) {
      if (existsSync(path)) return yield* new PreflightFailure({ message: "Credential or env file found in temporary configuration" });
    }
    yield* requireRefused(deadOrigin);
  });
  const spawnEffect = Effect.fn("spawn")(function* (entry: string, args: readonly string[] = []) {
    const file = realpathSync(entry);
    if (!/\.[cm]?[jt]s$/.test(file) || !(inside(root, file) || inside(repo, file))) return yield* new PreflightFailure({ message: "Unsafe script path" });
    const childArgs = [...args];
    if (file === join(repo, "packages/docs-cli/src/index.ts") && !childArgs.includes("--themes-root")) {
      childArgs.push("--themes-root", env.CODECAINE_DOCS_GLOBAL_THEMES);
    }
    yield* captureArgs(file, childArgs, root);
    yield* checkEffect();
    return Bun.spawn([process.execPath, "--no-env-file", "--no-install", file, ...childArgs], {
      cwd: root, env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
  });
  return { root, closeEffect, checkEffect, spawnEffect };
});

/** The Promise and sync facade of createPreflightEffect: close and check and spawn throw the PreflightFailure. */
export function createPreflight() {
  const run = Effect.runSync(createPreflightEffect());
  return {
    root: run.root,
    close: () => Effect.runSync(run.closeEffect()),
    check: () => Effect.runPromise(run.checkEffect()),
    spawn: (entry: string, args: readonly string[] = []) => Effect.runPromise(run.spawnEffect(entry, args)),
  };
}

const main = Effect.gen(function* () {
  const run = yield* createPreflightEffect();
  return yield* Effect.gen(function* () {
    const [entry, ...args] = process.argv.slice(2);
    if (entry) {
      const child = yield* run.spawnEffect(entry, args);
      yield* io(() => Promise.all([Bun.write(Bun.stdout, new Response(child.stdout)), Bun.write(Bun.stderr, new Response(child.stderr))]));
      process.exitCode = yield* io(() => child.exited);
    } else {
      yield* run.checkEffect();
      yield* Console.log("Environment reads classified and isolated. The loopback probe was refused.");
    }
  }).pipe(Effect.ensuring(run.closeEffect().pipe(Effect.orDie)));
});

if (import.meta.main) {
  await runScript(main.pipe(Effect.mapError((error) => new ScriptFailure({ message: error.message }))));
}
