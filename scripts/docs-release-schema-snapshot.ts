import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Schema } from "effect";
import { io } from "./lib/script-failure";

export const Revision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const Field = Schema.Record(Schema.String, Schema.Unknown);
const Form = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.Record(Schema.String, Field),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
  additionalProperties: Schema.optionalKey(Schema.Literal(false)),
  minProperties: Schema.optionalKey(Schema.Number),
});
export type Form = typeof Form.Type;
const Block = Schema.Struct({
  stored: Form,
  writable: Form,
  carriesText: Schema.Boolean,
  validators: Schema.NullOr(Hash),
});
const Action = Schema.Struct({
  blockType: Schema.String,
  params: Form,
  handler: Hash,
});
const Snapshot = Schema.Struct({
  format: Schema.Literal("docs-release-schema/v1"),
  revision: Revision,
  clean: Schema.Boolean,
  digest: Hash,
  validation: Hash,
  writePolicy: Hash,
  blocks: Schema.Record(Schema.String, Block),
  actions: Schema.Record(Schema.String, Action),
});
export type Snapshot = typeof Snapshot.Type;

export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) => isRecord(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireValid(ok: unknown, path: string): asserts ok {
  if (!ok) throw new Error(`Unknown or inconsistent schema at ${path}`);
}

// Validate even unchanged subtrees. An unrecognised keyword must never disappear
// in a projection or be accepted just because both sides happened to contain it.
function inspect(value: unknown, path: string, closed: boolean, ids: string[] = []): void {
  requireValid(isRecord(value), path);
  const node = value;
  const keys = new Set(["description"]);
  if ("description" in node) requireValid(typeof node.description === "string", path);
  function bounds(min: string, max: string, counts = true) {
    for (const name of [min, max]) {
      keys.add(name);
      const value = node[name];
      if (value !== undefined) {
        requireValid(typeof value === "number" && Number.isFinite(value) &&
          (!counts || (Number.isInteger(value) && value >= 0)), `${path}.${name}`);
      }
    }
    const lower = node[min], upper = node[max];
    if (typeof lower === "number" && typeof upper === "number") requireValid(lower <= upper, path);
  }
  if ("$ref" in node) {
    keys.add("$ref");
    requireValid(typeof node.$ref === "string" && ids.includes(node.$ref), `${path}.$ref`);
  } else if ("anyOf" in node) {
    keys.add("anyOf");
    requireValid(Array.isArray(node.anyOf) && node.anyOf.length > 0, path);
    node.anyOf.forEach((choice, i) => inspect(choice, `${path}.anyOf[${i}]`, closed, ids));
  } else {
    keys.add("type");
    switch (node.type) {
      case "object": {
        keys.add("properties");
        keys.add("required");
        keys.add("additionalProperties");
        bounds("minProperties", "maxProperties");
        if ("$id" in node) {
          keys.add("$id");
          requireValid(typeof node.$id === "string" && node.$id && !ids.includes(node.$id), path);
          ids = [...ids, node.$id];
        }
        const props = node.properties;
        requireValid(isRecord(props) && (node.additionalProperties === false ||
          (!closed && (node.additionalProperties === undefined || node.additionalProperties === true))),
          `${path}.properties`);
        const required = "required" in node ? node.required : [];
        requireValid(Array.isArray(required) && new Set(required).size === required.length &&
          required.every(k => typeof k === "string" && Object.hasOwn(props, k)), `${path}.required`);
        for (const [name, field] of Object.entries(props)) inspect(field, `${path}.${name}`, closed, ids);
        break;
      }
      case "array":
        keys.add("items");
        bounds("minItems", "maxItems");
        if (Array.isArray(node.items)) {
          keys.add("additionalItems");
          requireValid(node.additionalItems === false && node.minItems === node.items.length &&
            node.maxItems === node.items.length, path);
          node.items.forEach((field, i) => inspect(field, `${path}[${i}]`, closed, ids));
        } else inspect(node.items, `${path}[]`, closed, ids);
        break;
      case "string":
        bounds("minLength", "maxLength");
        if ("pattern" in node) {
          keys.add("pattern");
          requireValid(typeof node.pattern === "string", path);
          new RegExp(node.pattern, "u");
        }
        break;
      case "integer":
      case "number":
        bounds("minimum", "maximum", false);
        break;
      case "boolean":
      case "null":
        break;
      default:
        throw new Error(`Unknown schema type at ${path}`);
    }
    if ("const" in node) {
      keys.add("const");
      requireValid(node.const === null ? node.type === "null" :
        typeof node.const === node.type && typeof node.const !== "object", `${path}.const`);
    }
  }
  for (const key of Object.keys(node)) requireValid(keys.has(key), `${path}.${key}`);
}

export function decodeSnapshot(raw: unknown): Snapshot {
  const snapshot = Schema.decodeUnknownSync(Snapshot)(raw, { onExcessProperty: "error" });
  const { digest, ...body } = snapshot;
  requireValid(hash(canonical(body)) === digest, "snapshot digest");
  requireValid(Object.keys(body.blocks).length && Object.keys(body.actions).length, "registry");
  for (const [type, block] of Object.entries(body.blocks)) {
    const { stored, writable } = block;
    inspect(stored, `${type}.stored`, true);
    inspect(writable, `${type}.writable`, true);
    // checkStateWrite checks the stored form, then forbids new stored-only
    // fields. Discovery must describe that exact writable intersection.
    const { properties: storedProps, ...storedRules } = stored;
    const { properties: writableProps, ...writableRules } = writable;
    requireValid(canonical(storedRules) === canonical(writableRules), `${type}.required`);
    for (const [key, field] of Object.entries(writableProps)) {
      requireValid(canonical(field) === canonical(storedProps[key]), `${type}.writable.${key}`);
    }
  }
  for (const [name, action] of Object.entries(body.actions)) {
    requireValid(name.startsWith(action.blockType + ".") && Object.hasOwn(body.blocks, action.blockType), name);
    inspect(action.params, name, false);
  }
  return snapshot;
}

// A function's text misses captured constants and sibling helpers. Fingerprint
// the owning module plus local imports for every custom validator.
function validatorSources(src: string, entry: string): string {
  const sources = new Map<string, string>();
  const parser = new Bun.Transpiler({ loader: "ts" });
  function visit(file: string) {
    const name = relative(src, file);
    requireValid(!name.startsWith(".."), name);
    if (sources.has(name)) return;
    const source = readFileSync(file, "utf8");
    sources.set(name, source);
    for (const dep of parser.scanImports(source)) {
      if (dep.path.startsWith(".")) visit(Bun.resolveSync(dep.path, dirname(file)));
      else requireValid(["effect", "@sinclair/typebox", "@sinclair/typebox/compiler",
        "@sinclair/typebox/value"].includes(dep.path), dep.path);
    }
  }
  visit(entry);
  return canonical(Object.fromEntries(sources));
}

function revisionFor(root: string, revision?: string) {
  if (revision && !existsSync(join(root, ".git"))) {
    return { revision: Schema.decodeUnknownSync(Revision)(revision), clean: false };
  }
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  requireValid(realpathSync(git("rev-parse", "--show-toplevel")) === root, "checkout root");
  const head = git("rev-parse", "HEAD");
  if (revision && revision !== head) throw new Error("Revision does not match checkout HEAD.");
  return { revision: head, clean: git("status", "--porcelain") === "" };
}

/** Use only a trusted, dependency-linked Docs checkout, including for pre-split releases. */
export const snapshot = (directory: string, revision?: string) => io(async () => {
  const root = realpathSync(directory);
  const src = join(root, "packages/docs-model/src");
  const ref = revisionFor(root, revision);
  const components: typeof import("../packages/docs-model/src/components") =
    await import(join(src, "components/index.ts"));
  const model: typeof import("../packages/docs-model/src/doc-schema") =
    await import(join(src, "doc-schema.ts"));
  const discovery: typeof import("../packages/docs-model/src/discovery") =
    await import(join(src, "discovery.ts"));
  const catalog = discovery.buildBlocksDiscovery();
  const publishedTypes = new Map(catalog.components.flatMap(component => component.types.map(t => [t.type, t] as const)));
  const publishedActions = new Map(catalog.components.flatMap(component => component.actions.map(a => [a.action, a.params] as const)));
  requireValid(publishedTypes.size === model.DOC_BLOCK_TYPES.length &&
    publishedActions.size === components.ACTION_REGISTRY.size, "discovery");
  const source = (name: string) => readFileSync(join(src, name), "utf8");
  const blocks = Object.fromEntries(model.DOC_BLOCK_TYPES.map(type => {
    const state = components.stateFor(type);
    const owner = components.COMPONENT_BY_TYPE.get(type);
    const published = publishedTypes.get(type);
    requireValid(published && published.carriesText === state.carriesText &&
      canonical(published.state) === canonical(state.schema), `${type}.discovery`);
    requireValid(owner && Object.keys(state).every(k =>
      ["schema", "storedSchema", "carriesText", "check", "schemaIssues"].includes(k)), type);
    const validators = state.check || state.schemaIssues ? hash(canonical([
      state.check?.toString(), state.schemaIssues?.toString(),
      validatorSources(src, join(src, "components", owner.manifest.name, "state.ts")),
    ])) : null;
    return [type, {
      stored: state.storedSchema ?? state.schema,
      writable: state.schema,
      carriesText: state.carriesText,
      validators,
    }];
  }));
  const actions = Object.fromEntries(Array.from(components.ACTION_REGISTRY, ([name, action]) => {
    requireValid(canonical(publishedActions.get(name)) === canonical(action.params), `${name}.discovery`);
    return [name, {
      blockType: action.blockType,
      params: action.params,
      handler: hash("apply" in action ? action.apply.toString() : canonical(action.forward)),
    }];
  }));
  const body = {
    format: "docs-release-schema/v1",
    ...ref,
    blocks,
    actions,
    validation: hash(canonical([
      catalog.schemaVersion, catalog.ops.map(op => op.op).sort(),
      source("doc-schema.ts"), source("spectre-ref.ts"), source("annotations-schema.ts"),
      source("components/define.ts"), source("lib/invariant.ts"),
      readFileSync(Bun.resolveSync("@sinclair/typebox/package.json", src), "utf8"),
    ])),
    // The HTTP editor can carry saved props while authoring tools use the
    // strict form. Include both the selector and the actual op validators.
    writePolicy: hash([
      "components/validate.ts", "doc-ops.ts", "../../docs-server/src/routes.ts",
      "../../docs-server/src/store.ts", "../../docs-server/src/doc-ops.ts", "../../docs-server/src/proposal-ops.ts",
    ].map(source).join("")),
  };
  // Only the known TypeBox metadata can be discarded at the JSON boundary.
  const plain = JSON.stringify(body, (key, item) => {
    if (item && typeof item === "object") {
      for (const symbol of Object.getOwnPropertySymbols(item)) {
        const value = item[symbol];
        switch (Symbol.keyFor(symbol)) {
          case "TypeBox.Kind":
            requireValid(["Object", "Integer", "Boolean", "Union", "Literal", "String", "Array",
              "This", "Number", "Null", "Tuple"].includes(value), `${key}.${value}`);
            break;
          case "TypeBox.Optional": requireValid(value === "Optional", key); break;
          case "TypeBox.Hint": requireValid(value === "Recursive", key); break;
          default: throw new Error(`Unknown TypeBox metadata at ${key}: ${String(symbol)}`);
        }
      }
    }
    requireValid(!["undefined", "function", "symbol"].includes(typeof item), key);
    return item;
  });
  if (ref.clean && !revisionFor(root, ref.revision).clean) throw new Error("Checkout changed during snapshot.");
  return decodeSnapshot({ ...JSON.parse(plain), digest: hash(canonical(body)) });
});
