import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import { validateInteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";
import {
  readStateShapeSource, readTableColumns, readTableRows, validateDocDocument,
  type DeltaSpan, type DocBlock, type DocDocument,
} from "@codecaine-ai/docs-model";
import { inferAssetContentType } from "@codecaine-ai/docs-server/confine";
import { SequenceDocument, validateSequenceDocument, type SequenceItem } from "@codecaine-ai/sequence/schema";

const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const hashes = Schema.Record(Schema.String, digest);
const model = Schema.Literals(["astra", "neon"]);
const sealSchema = Schema.Struct({
  pin: digest, inputs: hashes, sources: hashes, bun: Schema.NonEmptyString,
  finals: Schema.Array(Schema.Struct({
    id: Schema.String, model, history: Schema.NonEmptyArray(Schema.Unknown), final: Schema.Unknown,
  })).check(Schema.isBetweenLength(40, 40)),
});
const lintReport = Schema.Struct({
  findings: Schema.Array(Schema.Struct({
    check: Schema.String, block: Schema.String, problem: Schema.String, severity: Schema.String,
  })),
});
const lintRound = Schema.Struct({ ...lintReport.fields, round: Schema.Natural, lintSha256: digest });
const finalSchema = Schema.Struct({
  model, round: Schema.Literals([0, 1, 2]), sourceSha256: digest, bundle: Schema.String,
  readable: Schema.Literal(true), final: Schema.Literal(true), bundleSha256: hashes,
  attempt: Schema.Struct({ prompt: Schema.NonEmptyString }),
  attemptSha256: digest, promptSha256: digest, lintSha256: digest,
});
const manifestSchema = Schema.Array(Schema.Struct({
  file: Schema.String.check(Schema.isPattern(/^(0[1-9]|1[0-9]|20)\.txt$/)),
  docId: Schema.String, title: Schema.String, sha256: digest,
})).check(Schema.isBetweenLength(20, 20));

type Writer = typeof model.Type | "original";
type Page = { doc: DocDocument; assets: Record<string, unknown> };
type Files = Map<string, Buffer>;

function sha(data: Buffer | string) {
  return createHash("sha256").update(data).digest("hex");
}

function read(path: string, expected?: string) {
  if (realpathSync(path) !== path || !lstatSync(path).isFile()) throw new Error("Expected a regular corpus file");
  const data = readFileSync(path);
  if (expected !== undefined && sha(data) !== expected) throw new Error("Corpus hash mismatch");
  return data;
}

function json(bytes: Buffer): unknown {
  return JSON.parse(bytes.toString("utf8"));
}

// Walk the actual inventory. Never follow a path supplied by the seal or reread
// a file after hashing it. Added files and missing files both break the seal.
function inventory(base: string, expected: typeof hashes.Type, roots = [""]) {
  const files: Files = new Map();
  function visit(dir: string) {
    const path = join(base, dir);
    if (realpathSync(path) !== path) throw new Error("Unexpected corpus symlink");
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const name = join(dir, entry.name);
      if (entry.isDirectory()) visit(name);
      else {
        if (!Object.hasOwn(expected, name)) throw new Error("Unexpected corpus file");
        files.set(name, read(join(base, name), expected[name]));
      }
    }
  }
  roots.forEach(visit);
  if (files.size !== Object.keys(expected).length) throw new Error("Missing corpus file");
  return files;
}

function required(files: Files, path: string) {
  const data = files.get(path);
  if (!data) throw new Error("Unsealed corpus reference");
  return data;
}

// One random namespace per document or diagram. No sequence number, path,
// writer, source id or content digest is recoverable from browser ids.
function aliases() {
  const ids = new Map<string, string>();
  return (key: string) => {
    const existing = ids.get(key);
    if (existing) return existing;
    const id = "x" + randomUUID();
    ids.set(key, id);
    return id;
  };
}

function canvas(data: Buffer, alias: (key: string) => string) {
  const result = validateInteractiveCanvasDocument(json(data));
  if (!result.ok) throw new Error("Invalid corpus canvas");
  const board = result.document;
  board.id = randomUUID();
  board.annotations = [];
  for (const object of board.objects) {
    delete object.author;
    delete object.stateShapeRef;
    object.id = alias(object.id);
    if (object.parentId) object.parentId = alias(object.parentId);
    for (const row of object.rows ?? []) row.id = alias(row.id);
  }
  for (const edge of board.connections) {
    edge.id = alias(edge.id);
    for (const end of [edge.from, edge.to]) {
      end.objectId = alias(end.objectId);
      if (end.rowId) end.rowId = alias(end.rowId);
    }
  }
  return board;
}

function sequence(data: Buffer) {
  const diagram = Schema.decodeUnknownSync(SequenceDocument)(json(data));
  const alias = aliases();
  diagram.id = randomUUID();
  for (const participant of diagram.participants) participant.id = alias(participant.id);
  function visit(item: SequenceItem) {
    item.id = alias(item.id);
    if (item.kind === "message") {
      item.from = alias(item.from);
      item.to = alias(item.to);
    } else if (item.kind === "note") {
      item.anchor = alias(item.anchor);
    } else {
      for (const operand of item.operands) operand.items.forEach(visit);
    }
  }
  diagram.items.forEach(visit);
  if (!validateSequenceDocument(diagram).ok) throw new Error("Invalid corpus sequence");
  return diagram;
}

// The frozen HTML visuals include SVG markers. Remap both definitions and
// references, including forward references, without changing the visible text.
function markup(html: string) {
  const alias = aliases();
  const ids = new Set<string>();
  const urls = (value: string) => value.replace(/url\(\s*["']?#([^\s"')]+)["']?\s*\)/g,
    (_, id) => "url(#" + alias(id) + ")");
  const clean = new HTMLRewriter()
    .onDocument({ comments(comment) { comment.remove(); } })
    .on("script, metadata, base, link, meta:not([charset])", { element(el) { el.remove(); } })
    .on("*", {
      element(el) {
        for (const [name, value] of [...el.attributes]) {
          if (name === "id") {
            ids.add(value);
            el.setAttribute(name, alias(value));
          } else if (name === "href" || name === "xlink:href") {
            if (el.tagName !== "a" && value.startsWith("#")) el.setAttribute(name, "#" + alias(value.slice(1)));
            else el.removeAttribute(name);
          } else if (name === "aria-labelledby" || name === "aria-describedby" || name === "for") {
            el.setAttribute(name, value.split(/\s+/).map(alias).join(" "));
          } else if (name.startsWith("on") || name.startsWith("data-") || name === "target") {
            el.removeAttribute(name);
          } else if (value.includes("url(")) {
            el.setAttribute(name, urls(value));
          }
        }
      },
    })
    .transform(html);
  return clean.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, start, css: string, end) => {
    const style = urls(css.replace(/\/\*[\s\S]*?\*\//g, ""));
    const selectors = style.replace(/#([\w-]+)(?=[^{}]*\{)/g, (match, id) => ids.has(id) ? "#" + alias(id) : match);
    return start + selectors + end;
  });
}

function media(path: string, data: Buffer) {
  const type = inferAssetContentType(path);
  const bytes = type === "image/svg+xml" ? Buffer.from(markup(data.toString())) : data;
  return "data:" + type + ";base64," + bytes.toString("base64");
}

function intercept(span: DeltaSpan) {
  const attrs = span.attributes;
  if (attrs?.link) attrs.link = "#";
  if (attrs?.reference) {
    const { kind, label } = attrs.reference;
    attrs.reference = { kind, path: "#", ...(label !== undefined && { label }) };
  }
}

// Keep render props only. File-tree paths, annotated code and source basenames
// are displayed content. Root props and backing reference paths are private.
const renderProps: Partial<Record<DocBlock["type"], string[]>> = {
  paragraph: [], divider: [], heading: ["level"], "list-item": ["ordered", "checked"],
  callout: ["tone", "variant", "kind", "title"], code: ["language", "annotations"],
  "file-tree": ["entries"], "structured-table": ["columns", "rows", "title", "density"],
  "state-shape": ["name", "fields", "example", "description"],
  html: ["title", "height"], canvas: ["title"], sequence: ["title"],
  chart: ["chartType", "title", "summary", "focal", "x", "y", "data"],
  image: ["alt", "caption", "maxHeight"], video: ["title", "caption"], "image-grid": ["columns"],
};
const gridImages = Schema.Array(Schema.Struct({
  src: Schema.String, heading: Schema.optionalKey(Schema.String),
  alt: Schema.optionalKey(Schema.String), caption: Schema.optionalKey(Schema.String),
}));

function blindPage(files: Files, prefix = ""): Page {
  const parsed = validateDocDocument(json(required(files, prefix + "doc.json")));
  if (!parsed.ok) throw new Error("Invalid corpus document");
  const doc = parsed.document;
  const assets: Record<string, unknown> = {};
  const refs = new Map<string, { src: string; alias: ReturnType<typeof aliases> }>();
  function asset(src: unknown) {
    if (typeof src !== "string") throw new Error("Missing asset source");
    const path = src.replace(/^\.\//, "");
    if (!path.startsWith("assets/")) throw new Error("Invalid asset source");
    const existing = refs.get(path);
    if (existing) return existing;
    const data = required(files, prefix + path);
    const alias = aliases();
    const suffix = path.endsWith(".canvas.json") ? ".canvas.json"
      : path.endsWith(".sequence.json") ? ".sequence.json" : extname(path);
    const key = "./assets/" + randomUUID() + suffix;
    if (suffix === ".canvas.json") assets[key] = canvas(data, alias);
    else if (suffix === ".sequence.json") assets[key] = sequence(data);
    else assets[key] = media(path, data);
    const ref = { src: key, alias };
    refs.set(path, ref);
    return ref;
  }

  const alias = aliases();
  const blocks: DocDocument["blocks"] = {};
  for (const block of Object.values(doc.blocks)) {
    const { type, props } = block;
    const keys = renderProps[type];
    if (!keys) throw new Error("Unsupported corpus block");
    const visible = Object.fromEntries(keys.filter(k => Object.hasOwn(props, k)).map(k => [k, props[k]]));
    block.text?.forEach(intercept);
    if (type === "structured-table") {
      const cells = [...readTableColumns(block), ...readTableRows(block).flat()];
      for (const cell of cells) if (Array.isArray(cell)) cell.forEach(intercept);
    } else if (type === "state-shape") {
      const source = readStateShapeSource(block);
      if (source) visible.source = { ...source, path: basename(source.path) };
    } else if (type === "html") {
      visible.html = markup(Schema.decodeUnknownSync(Schema.NonEmptyString)(props.html));
    } else if (type === "image-grid") {
      visible.images = Schema.decodeUnknownSync(gridImages)(props.images).map(image => ({
        ...image, src: asset(image.src).src,
      }));
    } else if (type === "canvas" || type === "sequence" || type === "image" || type === "video") {
      const ref = asset(props.src);
      visible.src = ref.src;
      if (type === "canvas" && typeof props.view === "string") visible.view = ref.alias(props.view);
      if (props.poster) visible.poster = asset(props.poster).src;
    }
    const id = alias(block.id);
    blocks[id] = { ...block, id, props: block.id === doc.root ? {} : visible, children: block.children.map(alias) };
  }
  return { doc: { schemaVersion: 1, id: randomUUID(), title: doc.title, root: alias(doc.root), blocks }, assets };
}

export function loadCorpus(base: string) {
  const root = realpathSync(base);
  const bytes = read(join(root, "private/seal/seal.json"));
  const manifestHash = sha(bytes);
  const counts = Schema.decodeUnknownSync(Schema.Struct({ sha256: digest }))(json(read(join(root, "sealed-counts.json"))));
  if (manifestHash !== counts.sha256) throw new Error("Corpus seal changed");
  const seal = Schema.decodeUnknownSync(sealSchema)(json(bytes));
  const { inputs, sources: checker, bun } = seal;
  const pins = json(read(join(root, "private/pins/pins.json"), seal.pin));
  if (!isDeepStrictEqual(pins, { inputs, sources: checker, bun }) ||
      !isDeepStrictEqual(inputs, json(read(join(root, "inputs.sha256.json"))))) {
    throw new Error("Corpus pins changed");
  }
  const originals = inventory(root, inputs, ["frozen", "originals", "rules"]);
  const manifest = Schema.decodeUnknownSync(manifestSchema)(json(required(originals, "frozen/manifest.json")));
  const pages = new Map<string, Page>();
  const histories = new Map<string, {round: number; findings: typeof lintReport.Type.findings}[]>();
  const sources = manifest.map(({ file, docId, title, sha256 }) => {
    const id = basename(file, ".txt");
    const project = /\/([^/]+)\/docs\//.exec(docId)?.[1];
    if (!project || sha256 !== inputs["frozen/" + file] || pages.has(id + "/original")) {
      throw new Error("Invalid corpus source");
    }
    const original = blindPage(originals, "originals/" + id + "/");
    if (original.doc.title !== title) throw new Error("Unexpected source title");
    pages.set(id + "/original", original);
    return { id, project };
  });

  for (const { id, model, history, final } of seal.finals) {
    const original = pages.get(id + "/original");
    const key = id + "/" + model;
    const entry = Schema.decodeUnknownSync(finalSchema)(final);
    const round = join("private/rounds", id, String(entry.round));
    const draft = join(round, "drafts", model);
    const bundle = join(draft, "bundle");
    if (!original || pages.has(key) || entry.model !== model || entry.sourceSha256 !== inputs["frozen/" + id + ".txt"] ||
        !entry.bundle.endsWith("/" + bundle) || history.length !== entry.round + 1 ||
        !isDeepStrictEqual(history.at(-1), final) || sha(entry.attempt.prompt) !== entry.promptSha256) {
      throw new Error("Invalid corpus final");
    }
    read(join(root, draft, "attempt.json"), entry.attemptSha256);
    histories.set(key, history.map((value, index) => {
      const report = Schema.decodeUnknownSync(lintRound)(value);
      const path = join(root, "private/rounds", id, String(index), "checks", model + ".json");
      const saved = Schema.decodeUnknownSync(lintReport)(json(read(path, report.lintSha256)));
      if (report.round !== index || !isDeepStrictEqual(saved.findings, report.findings)) {
        throw new Error("Lint history changed");
      }
      return { round: index, findings: saved.findings };
    }));
    const page = blindPage(inventory(join(root, bundle), entry.bundleSha256));
    if (page.doc.title !== original.doc.title) throw new Error("Unexpected final title");
    pages.set(key, page);
  }
  return {
    manifestHash, sources,
    history(source: string, writer: Exclude<Writer, "original">) {
      const history = histories.get(source + "/" + writer);
      if (!history) throw new Error("Unknown lint history");
      return structuredClone(history);
    },
    page(source: string, writer: Writer): Page {
      const page = pages.get(source + "/" + writer);
      if (!page) throw new Error("Unknown corpus page");
      return structuredClone(page);
    },
  };
}
