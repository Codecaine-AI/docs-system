// What a refused call should have named: the real page paths near a missing one, and the registered
// actions near an unknown one. Built only on the error path of docs_read and docs_apply_ops.
import { ACTION_REGISTRY, type ComponentAction, type DocBlock } from "@codecaine-ai/docs-model";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import { normalizeBundlePath } from "@codecaine-ai/docs-server/bundle";

const MAX_SUGGESTIONS = 5;
/** Page checks per folder, so a folder full of plain folders stays cheap. */
const MAX_PAGE_CHECKS = 20;
const CLOSE_ENOUGH = 0.4;
const byName = new Intl.Collator("en", { numeric: true });

/** `02-Set_up` and `setup` compare equal: no number prefix, case or punctuation. */
const plainName = (name: string) => name.replace(/^\d+[-_. ]+/, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** 1 for the same plain name, else the share of common letter pairs, at least 0.5 when one name holds the other. */
function closeness(left: string, right: string): number {
  const a = plainName(left);
  const b = plainName(right);
  if (a === b) return 1;
  const pairs = (value: string) => new Set(Array.from({ length: Math.max(0, value.length - 1) }, (_, i) => value.slice(i, i + 2)));
  const ofA = pairs(a);
  const ofB = pairs(b);
  const shared = [...ofA].filter((pair) => ofB.has(pair)).length;
  const score = shared === 0 ? 0 : (2 * shared) / (ofA.size + ofB.size);
  const holds = Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a));
  return holds ? Math.max(score, 0.5) : score;
}

/** The docs tree never lists these folders, so no suggestion names one. */
const isUnlisted = (name: string) => name.startsWith(".") || name === "node_modules" || name === "assets";

/**
 * Up to 5 pages near the missing `path`: the child pages of its deepest existing folder, best name
 * match first. When a folder there differs from the wanted name only by its number prefix, its child
 * pages come first. Lists at most two folders. `isPage` says whether the caller can read a page there.
 */
async function nearbyPages(docsRoot: string, path: string, isPage: (path: string) => Promise<boolean>): Promise<string[]> {
  const segments = normalizeBundlePath(path).split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.some(isUnlisted)) return [];
  const fs = docsFs(docsRoot);
  const isFolder = (folder: string) => fs.stat(folder).then((stat) => stat.isDirectory(), () => false);
  let parent = "";
  let depth = 0;
  while (depth < segments.length) {
    const next = segments.slice(0, depth + 1).join("/");
    if (!await isFolder(next)) break;
    parent = next;
    depth += 1;
  }

  const walk = fs.listingWalk();
  const childPages = async (folder: string, wanted: string | undefined) => {
    const listed = await walk.list(folder);
    // A folder reached through a link is not in the docs tree, and the link can lead to a hidden folder.
    if (listed.rel !== listed.canonicalRel) return { pages: [], same: undefined };
    const names = listed.entries.filter((entry) => entry.isDirectory() && !isUnlisted(entry.name)).map((entry) => entry.name);
    const ranked = names
      .map((name) => ({ name, path: folder ? `${folder}/${name}` : name, score: wanted === undefined ? 1 : closeness(wanted, name) }))
      .filter((child) => child.score >= CLOSE_ENOUGH)
      .sort((a, b) => b.score - a.score || byName.compare(a.name, b.name));
    const pages: string[] = [];
    for (const child of ranked.slice(0, MAX_PAGE_CHECKS)) {
      if (pages.length === MAX_SUGGESTIONS) break;
      if (await isPage(child.path)) pages.push(child.path);
    }
    return { pages, same: wanted === undefined ? undefined : ranked.find((child) => child.score === 1)?.path };
  };

  const first = await childPages(parent, segments[depth]);
  // The wanted folder under its real name: look inside when more was asked for, or when it is no page itself.
  if (first.same !== undefined && (depth + 1 < segments.length || !first.pages.includes(first.same))) {
    const inside = await childPages(first.same, segments[depth + 1]);
    return [...new Set([...inside.pages, ...first.pages])].slice(0, MAX_SUGGESTIONS);
  }
  return first.pages;
}

/** The sentence docs_read adds to its 404. It never fails: with no folder to read, it names the discovery tools. */
export async function missingPageHint(docsRoot: string, path: string, isPage: (path: string) => Promise<boolean>): Promise<string> {
  const pages = await nearbyPages(docsRoot, path, isPage).catch(() => []);
  return pages.length > 0
    ? `Closest pages: ${pages.map((page) => JSON.stringify(page)).join(", ")}.`
    : "No page has a close path. Find it with docs_tree or docs_search.";
}

/** The typed tool of one registered action, such as docs_structured_table_update_cell. */
export const actionToolName = (action: string): string =>
  `docs_${action.replaceAll("-", "_").replace(".", "_").replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;

/** The sentence docs_apply_ops adds to an unknown component action, for the block that the op targets. */
export function unknownActionHint(blockId: string, block: DocBlock | undefined, name: string): string {
  if (!block) return `componentAction target "${blockId}" does not exist.`;
  const verb = (action: string) => action.slice(action.lastIndexOf(".") + 1);
  const actions: ComponentAction[] = [...ACTION_REGISTRY.values()]
    .filter((action) => action.blockType === block.type)
    .map((action) => ({ action, score: closeness(verb(name), verb(action.action)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ action }) => action);
  if (actions.length === 0) return `"${blockId}" is a "${block.type}", which has no component actions.`;
  const quoted = (names: string[]) => names.map((entry) => `"${entry}"`).join(", ");
  // A sidecar action cannot run in a batch, so name the tool that runs it.
  return actions.some((action) => "forward" in action)
    ? `"${blockId}" is a "${block.type}", edited through its own tools: ${quoted(actions.map((action) => actionToolName(action.action)))}.`
    : `Closest actions for "${block.type}": ${quoted(actions.map((action) => action.action))}.`;
}
