// Run from Bun with --no-env-file. Only the capture owner starts server children.
// const run = createPreflight(); try { ... await run.spawn(entry) ... } finally { run.close(); }
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import policy from "./environment.json";
import { checkSource, repo } from "./preflight-scan";

const deadOrigin = "http://127.0.0.1:65534";
function inside(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

// A timeout, a permission error, or a successful connection cannot prove refusal.
// TODO(port:A-FN): requireRefused: convertible: no await or throw in try, no runner in reach, no returned Promise
async function requireRefused(origin: string) {
  const target = new URL(origin);
  if (target.origin !== deadOrigin || target.href !== deadOrigin + "/") throw new Error("Unsafe dead URL");
  await new Promise<void>((accept, reject) => {
    const socket = net.createConnection({ host: target.hostname, port: Number(target.port) });
    socket.once("connect", () => { socket.destroy(); reject(new Error("Dead URL answered")); });
    socket.setTimeout(1000, () => { socket.destroy(); reject(new Error("Dead URL probe timed out")); });
    socket.once("error", error => {
      if ("code" in error && error.code === "ECONNREFUSED") accept();
      else reject(error);
    });
  });
}

function rejectLinks(dir: string) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.isSymbolicLink()) throw new Error(`Unsafe symlink: ${join(dir, item.name)}`);
    if (item.isDirectory()) rejectLinks(join(dir, item.name));
  }
}

// Paths in child arguments are absolute. Port zero asks the kernel for a free port.
// The docs CLI ignores DOCS_PORT, and defaults to a managed hub without --standalone.
function captureArgs(entry: string, args: readonly string[], root: string) {
  if (entry === join(repo, "packages/docs-cli/src/index.ts")) {
    if (args[0] !== "serve" || !args.includes("--standalone") || !args.includes("--port") || !args.includes("--root")) {
      throw new Error("Use serve --standalone --root <temp path> --port 0");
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
    throw new Error(`Unsupported or unsafe capture argument: ${arg}`);
  }
}

export function createPreflight() {
  checkSource();
  const root = mkdtempSync(join(realpathSync(tmpdir()), "docs-preflight-"));
  const rootId = lstatSync(root);
  function originalRoot() {
    const stat = lstatSync(root);
    if (stat.dev !== rootId.dev || stat.ino !== rootId.ino || realpathSync(root) !== root) {
      throw new Error("Temporary root was replaced");
    }
  }
  const close = () => { originalRoot(); rmSync(root, { recursive: true }); };
  const env: Record<string, string> = Object.create(null);
  try {
    for (const [key, name] of Object.entries({ ...policy.directory, ...policy.file })) {
      const path = resolve(root, name);
      if (!inside(root, path) || path === root) throw new Error(`Unsafe path for ${key}`);
      if (Object.hasOwn(policy.directory, key)) mkdirSync(path, { recursive: true, mode: 0o700 });
      env[key] = path;
    }
    for (const key of policy.deadUrl) env[key] = deadOrigin;
    for (const key of policy.ephemeralPort) env[key] = "0";
    Object.assign(env, policy.constant);
    for (const key of Object.keys(env)) {
      if (policy.secret.includes(key) || (key !== "TOKEN_GATEWAY_BASE_URL" && /(?:SECRET|PASSWORD|CREDENTIAL|TOKEN|API_KEY|PRIVATE_KEY)/.test(key))) {
        throw new Error(`Secret forbidden in child environment: ${key}`);
      }
    }
  } catch (error) { close(); throw error; }
  // TODO(port:A-CALLBACK): check: convertible: no await or throw in try, no runner in reach, no returned Promise
  async function check() {
    originalRoot();
    rejectLinks(root);
    for (const path of [
      env.CODECAINE_ENV_FILE,
      join(env.HOME, ".config/token-gateway/mini-macbook-key"),
      join(env.HOME, ".config/token-gateway/mini-key"),
    ]) {
      if (existsSync(path)) throw new Error("Credential or env file found in temporary configuration");
    }
    await requireRefused(deadOrigin);
  }
  // TODO(port:A-CALLBACK): spawn: it returns `Bun.spawn([process.execPath, "--no-env-file",...`, which may be a Promise
  return {
    root, close, check,
    async spawn(entry: string, args: readonly string[] = []) {
      const file = realpathSync(entry);
      if (!/\.[cm]?[jt]s$/.test(file) || !(inside(root, file) || inside(repo, file))) throw new Error("Unsafe script path");
      const childArgs = [...args];
      if (file === join(repo, "packages/docs-cli/src/index.ts") && !childArgs.includes("--themes-root")) {
        childArgs.push("--themes-root", env.CODECAINE_DOCS_GLOBAL_THEMES);
      }
      captureArgs(file, childArgs, root);
      await check();
      return Bun.spawn([process.execPath, "--no-env-file", "--no-install", file, ...childArgs], {
        cwd: root, env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
      });
    },
  };
}

if (import.meta.main) {
  const run = createPreflight();
  try {
    const [entry, ...args] = process.argv.slice(2);
    if (entry) {
      const child = await run.spawn(entry, args);
      await Promise.all([Bun.write(Bun.stdout, new Response(child.stdout)), Bun.write(Bun.stderr, new Response(child.stderr))]);
      process.exitCode = await child.exited;
    } else {
      await run.check();
      console.log("Environment reads classified and isolated. The loopback probe was refused.");
    }
  } finally { run.close(); }
}
