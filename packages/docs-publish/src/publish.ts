import { renderDocumentToSvg } from '@codecaine-ai/canvas/render';
import { validateInteractiveCanvasDocument } from '@codecaine-ai/canvas/schema';
import { renderSequenceSvgString } from '@codecaine-ai/sequence';
import { layoutSequence } from '@codecaine-ai/sequence/layout';
import { validateSequenceDocument, type SequenceDocument } from '@codecaine-ai/sequence/schema';
import { HtmlServer } from '@effect/ui/html';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { Cause, Data, Effect } from 'effect';
import type { DocBlockRendererHost } from '../../docs-viewer/src/render/DocBlockRenderer';
import { diagramLabel, sequenceDrawing } from '../../docs-workbench/web/src/shared/diagram';
import { projectToMarkdown } from '../../docs-model/src/project-markdown';
import { validateDocDocument, type DocDocument } from '../../docs-model/src/doc-schema';
import { useHarfBuzz } from '@codecaine-ai/text-measure/headless';
import { DiagramFigure, PublishedArticle } from './PublishedArticle';
import { embedDiagramFonts } from './svg-fonts';
// Exact text measurement (HarfBuzz over the bundled Inter and IBM Plex Mono)
// before any diagram is laid out: publishCollection lays out canvas and
// sequence text at build time, and the SVGs paint those same faces.
await useHarfBuzz();
export { search } from './search';
export { docsThemeHead, type DocsThemeHead, type DocsThemeInput } from './theme-head';

/** The collection cannot publish as given: a bad post, path, asset, diagram or document. Its message names it. */
export class PublishInputError extends Data.TaggedError('PublishInputError')<{ readonly message: string }> {}

export const escapeHtml = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export type PostInput = { path: string; slug: string; description: string; date: string; tags: string[]; draft?: boolean };
export type PublishedPost = PostInput & {title: string; url: string; html: string; text: string; diagrams: boolean; viewers: boolean};

const invalid = (message: string) => new PublishInputError({message});
const orFail = <A>(value: A | PublishInputError): Effect.Effect<A, PublishInputError> =>
  value instanceof PublishInputError ? Effect.fail(value) : Effect.succeed(value);

/** The real path of `name` inside `root`, or the reason it may not be read. */
function confine(root: string, name: string): string | PublishInputError {
  if (!name || name.includes('\\') || name.startsWith('/') || name.split('/').includes('..') || /[?#:%]/.test(name)) return invalid(`Unsafe asset/path: ${name}`);
  const base = realpathSync(root), file = realpathSync(resolve(base, name));
  if (!file.startsWith(base + sep) || !statSync(file).isFile()) return invalid(`Path leaves collection: ${name}`);
  return file;
}
/** The real path of `name` inside `root`. Throws PublishInputError for an unsafe name or a path that leaves `root`. */
export const confinedFile = (root: string, name: string): string => Effect.runSync(orFail(confine(root, name)));

function metadata(post: PostInput): PublishInputError | undefined {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(post.slug) || ['tags','assets'].includes(post.slug)) return invalid(`Invalid or reserved slug: ${post.slug}`);
  if (typeof post.description !== 'string' || !post.description.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(post.date) || new Date(post.date).toISOString().slice(0,10) !== post.date) return invalid(`Invalid metadata: ${post.slug}`);
  if (!Array.isArray(post.tags) || post.tags.some(t => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(t))) return invalid(`Invalid tags: ${post.slug}`);
  if (post.draft !== undefined && typeof post.draft !== 'boolean') return invalid(`Invalid draft: ${post.slug}`);
  return undefined;
}

// The instance markers of a server render (`<!--[path-->`, `<!--]path-->`). A
// published page is never hydrated, so they are left out. A path escapes `-`,
// so a marker holds no `-` before its end; text and attributes escape `<`.
const RENDER_MARKERS = /<!--[[\]][^-]*-->/g;

/** Renders one post's article and returns its HTML, its asset files and whether it has diagrams. */
const renderPost = Effect.fnUntraced(function* (root: string, post: PostInput, doc: DocDocument, basePath: string, files: Map<string, Uint8Array>) {
  const assets = new Map<string,string>();
  // The view calls the host below while it renders. The first failure is kept
  // here, the view draws nothing in its place, and the post fails after the render.
  let failure: PublishInputError | undefined;
  const fail = (error: PublishInputError) => { failure ??= error; };
  const asset = (src: string) => {
    const known = assets.get(src);
    if (known !== undefined) return known;
    const canonical = src.startsWith('./') ? posix.join(post.path, src) : src;
    const file = confine(root, canonical);
    if (file instanceof PublishInputError) { fail(file); return ''; }
    const bytes = readFileSync(file);
    const name = `${createHash('sha256').update(bytes).digest('hex').slice(0,16)}-${posix.basename(canonical)}`;
    const url = `${basePath}assets/${name}`;
    files.set(`assets/${name}`, bytes); assets.set(src, url); return url;
  };
  let diagrams = false;
  const diagram = <M>(h: Parameters<typeof DiagramFigure<M>>[0], kind: 'canvas' | 'sequence', {src, title, view}: {src?: string | undefined; title?: string | undefined; view?: string | undefined}) => {
    if (!src) { fail(invalid(`${post.slug}: ${kind} requires a portable sidecar src`)); return null; }
    const file = confine(root, src.startsWith('./') ? posix.join(post.path, src) : src);
    if (file instanceof PublishInputError) { fail(file); return null; }
    const sidecar = JSON.parse(readFileSync(file, 'utf8'));
    const canvas = kind === 'canvas' ? validateInteractiveCanvasDocument(sidecar) : undefined;
    if (canvas ? !canvas.ok : !validateSequenceDocument(sidecar).ok) { fail(invalid(`Invalid ${kind}: ${src}`)); return null; }
    diagrams = true;
    const label = diagramLabel(kind, title, sidecar.title);
    let rendered;
    if (canvas?.ok) {
      rendered = renderDocumentToSvg(canvas.document, {fit:'content', ...(view ? {sectionId:view} : {}), padding:24});
    } else {
      const drawing = sequenceDrawing(sidecar as SequenceDocument);
      rendered = {...layoutSequence(drawing), svg:renderSequenceSvgString(drawing)};
    }
    const svgBytes = Buffer.from(embedDiagramFonts(rendered.svg));
    const filename = `${createHash('sha256').update(svgBytes).digest('hex').slice(0,16)}-${kind}.svg`;
    const url = `${basePath}assets/${filename}`;
    files.set(`assets/${filename}`, svgBytes);
    return DiagramFigure(h, {kind, label, source: asset(src), image: url, view, width: rendered.width, height: rendered.height});
  };
  const host: DocBlockRendererHost = {
    resolveAssetSrc: asset,
    renderCanvas: (h, embed) => diagram(h, 'canvas', embed),
    renderSequence: (h, embed) => diagram(h, 'sequence', embed),
  };
  const rendered = yield* HtmlServer.renderToHtml(PublishedArticle, {document: doc, bundlePath: post.path, host}, {budget: 0});
  if (failure) return yield* failure;
  // A defect while rendering (an unreadable file, a sidecar that is not JSON) fails the post with its own error.
  const [defect] = rendered.failures;
  if (defect) return yield* Effect.die(Cause.squash(defect.cause));
  return {html: rendered.html.replace(RENDER_MARKERS, ''), diagrams};
});

const publish = Effect.fnUntraced(function* ({root, posts, basePath = '/blog/'}: {root: string; posts: PostInput[]; basePath?: string}) {
  if (!/^\/(?:[a-z0-9-]+\/)*$/.test(basePath)) return yield* invalid('basePath must be a trailing-slash pathname');
  const files = new Map<string, Uint8Array>();
  const slugs = new Set<string>();
  const result: PublishedPost[] = [];
  for (const post of posts) {
    const bad = metadata(post);
    if (bad) return yield* bad;
    if (slugs.has(post.slug)) return yield* invalid(`Duplicate slug: ${post.slug}`);
    slugs.add(post.slug);
    if (post.draft) continue;
    const file = yield* orFail(confine(root, `${post.path}/doc.json`));
    const validation = validateDocDocument(JSON.parse(readFileSync(file, 'utf8')));
    if (!validation.ok) return yield* invalid(`Invalid document ${post.path}: ${JSON.stringify(validation)}`);
    // The validated document, not the raw file: validation converts retired block types.
    const doc = validation.document;
    if (!doc.title?.trim()) return yield* invalid(`Missing title: ${post.path}`);
    const {html, diagrams} = yield* renderPost(root, post, doc, basePath, files);
    const text = projectToMarkdown(doc).replace(/<!--[^]*?-->/g, ' ').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    // viewers.js opens diagrams and expandable images; hosts load it when either is present.
    const viewers = diagrams || html.includes('data-docs-image-expand');
    result.push({...post, title: doc.title, url: `${basePath}${post.slug}/`, html, text, diagrams, viewers});
  }
  result.sort((a,b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  return {posts: result, files, searchIndex: result.map(({url,title,description,tags,text}) => ({url,title,description,tags,text}))};
});

/**
 * Explicit public allowlist. No internal-docs discovery or filesystem crawl.
 * Synchronous: it throws PublishInputError for a post, path or diagram that
 * cannot publish.
 */
export function publishCollection(input: {root: string; posts: PostInput[]; basePath?: string}) {
  return Effect.runSync(publish(input));
}
