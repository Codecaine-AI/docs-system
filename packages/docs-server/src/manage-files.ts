import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, lstat, open } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { canonicalBundleSrc } from '@codecaine-ai/docs-model/bundle-src';
import { validateDocDocument, serializeDocDocument } from '@codecaine-ai/docs-model/doc-schema';
import { rescanSources } from '@codecaine-ai/docs-index/backlinks';
import { guardWholeFolderOperation } from '@codecaine-ai/docs-index/subtree-guard';
import { checkDocsPath, docsFs, isDocsPathRefusal, type DocsPreflightTarget } from '@codecaine-ai/docs-index/safe-path';
import { getBacklinksDb } from './backlinks-cache';
import { isUploadTempName } from './confine';
import { withPathLock } from './path-mutex';
import { draftLockStore } from './draft-locks';
import { extractManagedRefs, holdsManagedRefs, isDoc, resolveAssetTarget } from './managed-refs';
import { referenceCache } from './reference-cache';
import { docPagePathOfFile, recordDocFileVersion, recordMovedPages } from './doc-history';
import { Schema } from "effect"

export const ManageFilesInput = Schema.Struct({
  kind: Schema.mutableKey(Schema.Literals(["page", "asset", "title"])),
  path: Schema.mutableKey(Schema.String),
  to: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  title: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  expected_hash: Schema.mutableKey(Schema.String),
  preview: Schema.mutableKey(Schema.optionalKey(Schema.Boolean)),
  expected_tree_hash: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  recursive: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type ManageFilesInput = typeof ManageFilesInput.Type
const hash = (b: Uint8Array|string) => createHash('sha256').update(b).digest('hex');
/** A page's hash as docs_read and GET /api/bundle report it: the canonical serialization. Null when the bytes are not a valid doc. */
const canonicalDocHash = (bytes:Buffer) => {
  try{const valid=validateDocDocument(JSON.parse(bytes.toString()));return valid.ok?hash(serializeDocDocument(valid.document)):null;}catch{return null;}
};
const under = (file:string, dir:string) => file === dir || file.startsWith(dir+'/');
/** One path at, inside or above the other. */
const overlaps = (a:string, b:string) => under(a,b) || under(b,a);
const safe = (p:string) => p.length>0 && !p.includes('\\') && !p.includes('\0') && !p.startsWith('/') && p.split('/').every(x=>x!=='.'&&x!=='..'&&x.length>0&&!x.startsWith('.'));
const failure = (detail:string,status=409) => ({ok:false as const,status,detail});
const LINK_REFUSED = (link:string) => `Symbolic links are unsupported for corpus management: ${link}`;
/** A 403 refusal from the docs-root chokepoint (excluded lexically or on disk, or carried out of the root). */
const refused403 = (root:string,p:string) => {const c=checkDocsPath(root,p,'read');return !c.ok&&c.status===403?c:null;};
/** The refusal for the walk's symbolic links that an operation reads or changes: each link `touched` names and, with
 * `holders`, each link at a reference-file path, whose references cannot be read without following it. Null when none. */
function linkRefusal(links:Set<string>,touched:(p:string)=>boolean,holders:boolean){
  const refused=[...links].filter(p=>touched(p)||(holders&&holdsManagedRefs(p))).sort();
  return refused.length?{...failure(LINK_REFUSED(refused[0]),400),links:refused}:null;
}
/** Every target of a management mutation, before its first change. */
const preflight = (root:string,targets:DocsPreflightTarget[]) => {const r=docsFs(root).preflight(targets);return r.ok?null:{...failure(r.detail,r.status),refused:r.refused.map(x=>x.path)};};

/** The corpus walk and refusals of tree operations (see reference-cache.ts), recording identity and size and reading no file bytes.
 * A symbolic link is recorded in `links` and never followed: a link folder is not entered, a link file not inventoried. */
const InventoryEntry = Schema.Struct({
  size: Schema.mutableKey(Schema.BigInt),
  dev: Schema.mutableKey(Schema.BigInt),
  ino: Schema.mutableKey(Schema.BigInt)
})
type InventoryEntry = typeof InventoryEntry.Type
// TODO(port:A-FN): inventoryAssets: convertible: no await or throw in try, no runner in reach, no returned Promise
async function inventoryAssets(root:string) {
  const entries=new Map<string,InventoryEntry>(), links=new Set<string>(), fs=docsFs(root);
  // TODO(port:A-CALLBACK): walk: it sits inside a ported function, and a runner must not run inside an Effect
  async function walk(dir:string) {
    for(const entry of await fs.readdirEntries(dir)) {
      if(!dir && ['.index','.changesets','.git'].includes(entry.name))continue;
      const p=dir?`${dir}/${entry.name}`:entry.name;
      if(entry.isSymbolicLink()){links.add(p);continue;}
      if(entry.isDirectory())await walk(p);
      else if(entry.isFile()){const s=await lstat(fs.guard(p,'inspect').canonical,{bigint:true});entries.set(p,{size:s.size,dev:s.dev,ino:s.ino});}
      else throw Error(`Unsupported filesystem entry: ${p}`);
    }
  }
  await walk('');
  return {entries,links};
}
// TODO(port:A-FN): hashInventoried: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Stream one inventoried file through sha256 without following anything swapped in since the walk.
 * The docs-root chokepoint resolves and confines the path; the open refuses a final symlink and never blocks on a FIFO,
 * and the opened file must be the same regular file the walk saw. One 1 MB buffer at a time.
 */
async function hashInventoried(fs:ReturnType<typeof docsFs>,p:string,seen:InventoryEntry) {
  const file=fs.guard(p,'read').canonical;
  let handle;
  try{handle=await open(file,fsConstants.O_RDONLY|fsConstants.O_NOFOLLOW|fsConstants.O_NONBLOCK);}
  catch(e:any){if(e.code==='ELOOP')throw Error(`Symbolic links are unsupported for corpus management: ${p}`);throw e;}
  try{
    const s=await handle.stat({bigint:true});
    if(!s.isFile())throw Error(`Unsupported filesystem entry: ${p}`);
    if(s.dev!==seen.dev||s.ino!==seen.ino)throw Error(`Corpus changed while listing assets: ${p}`);
    const h=createHash('sha256'), buffer=Buffer.allocUnsafe(1<<20);
    for(let n;(n=(await handle.read(buffer,0,buffer.length,null)).bytesRead)>0;)h.update(buffer.subarray(0,n));
    return h.digest('hex');
  }finally{await handle.close();}
}
// TODO(port:A-FN): streamHash: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** The streamed sha256 of one corpus file, null when nothing is there; refusals as hashInventoried. */
async function streamHash(fs:ReturnType<typeof docsFs>,p:string):Promise<string|null> {
  let s;
  try{s=await lstat(fs.guard(p,'inspect').canonical,{bigint:true});}
  catch(e:any){if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e;}
  return hashInventoried(fs,p,{size:s.size,dev:s.dev,ino:s.ino});
}
// TODO(port:A-FN): copy: it returns `copyFile(fs.guard(from,'read').canonical,fs.g...`, which may be a Promise
/** A kernel copy between two guarded paths; neither file passes through memory. */
const copy=async(fs:ReturnType<typeof docsFs>,from:string,to:string)=>copyFile(fs.guard(from,'read').canonical,fs.guard(to,'write').canonical);
// TODO(port:A-FN): copyBack: it awaits inside the operand of another await
/** A rollback copy back into the corpus: a doc.json page put back records its version first. Best effort: the bytes going back matter more, and the next save records them as recovered. */
const copyBack=async(root:string,fs:ReturnType<typeof docsFs>,from:string,to:string)=>{
  // `to` is root-relative or absolute (a rollback passes join(root, file)): join would double an absolute path.
  const dest=isAbsolute(to)?to:join(root,to);
  if(docPagePathOfFile(root,dest)!==null)await recordDocFileVersion(root,dest,await fs.readFile(from),{previous:await fs.readFile(dest).catch(()=>undefined)}).catch(()=>undefined);
  await copy(fs,from,to);
};
/** One read-set file of a plan: its content hash and the hash of what the plan writes there. */
const PlanEntry = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  content: Schema.mutableKey(Schema.NullOr(Schema.String)),
  output: Schema.mutableKey(Schema.NullOr(Schema.String))
})
type PlanEntry = typeof PlanEntry.Type
// TODO(port:S-STRUCT) Plan stays a TypeScript type: it uses the generic type `Map<string,Buffer>`.
type Plan = { ok:true; hash:string; entries:PlanEntry[]; moving:string[]; children:string[]; outputs:Map<string,Buffer>; affected:Set<string> };
/** The newest previews' read sets by root and tree_hash, so an apply whose plan differs can name each path that changed. */
const previews=new Map<string,PlanEntry[]>();
function rememberPreview(root:string,plan:Plan){
  const key=`${root}\0${plan.hash}`;previews.delete(key);previews.set(key,plan.entries);
  if(previews.size>64)previews.delete(previews.keys().next().value!);
}
/** The refusal for a plan that differs from the reviewed one, with every read-set path whose content or output differs. */
function planChanged(reviewed:PlanEntry[]|undefined,current:PlanEntry[]){
  const refusal=failure('Corpus changed or preview missing. Preview this operation again.');
  if(!reviewed)return refusal;
  const state=(entries:PlanEntry[])=>new Map(entries.map(e=>[e.path,`${e.content}\0${e.output}`]));
  const a=state(reviewed),b=state(current);
  return {...refusal,changed_paths:[...new Set([...a.keys(),...b.keys()])].filter(p=>a.get(p)!==b.get(p)).sort()};
}
const REFERENCE_APPEARED='A reference to the moved pages appeared during the apply. Preview this operation again.';
/** Thrown inside an apply's change window so the apply rolls back like any other failure, then refuses by name. */
class ReferenceAppeared extends Error { constructor(readonly paths:string[]){super(REFERENCE_APPEARED);} }
// TODO(port:A-FN): staleReferrers: convertible: no await or throw in try, no runner in reach, no returned Promise
/** Files outside `written` that still reference a location the apply just emptied: a doc ref under `pages`, or an
 * asset ref with a candidate in `files`. An edit that takes only its own page's lock can add one during the apply. */
async function staleReferrers(root:string,files:Set<string>,pages:string|undefined,written:Set<string>){
  const found:string[]=[], lookup=await referenceCache(root).lookup();
  // A link at a reference-file path is never read, so it may hold such a reference: it counts as one.
  for(const link of lookup.links)if(holdsManagedRefs(link))found.push(link);
  for(const [file,refs] of lookup.refs){
    if(written.has(file))continue;
    if(refs.some(ref=>ref.form==='doc'?pages!==undefined&&under(ref.target,pages):[ref.rel,ref.rooted].some(p=>p.includes('/assets/')&&files.has(p))))found.push(file);
  }
  return found;
}
// TODO(port:A-FN): reindex: it awaits inside the operand of another await
/** The backlinks rows of every path an outcome touched: rescanned where a file now is, dropped where none is. */
async function reindex(root:string,paths:Iterable<string>){
  const fs=docsFs(root),changed:string[]=[],removed:string[]=[];
  for(const p of new Set(paths))(await fs.lexists(p)?changed:removed).push(p);
  await rescanSources(root,await getBacklinksDb(root),changed,removed);
}
// TODO(port:A-FN): linkOnPaths: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** The first symbolic link at or above any of `paths`, up to the docs root, or null. Each path is checked one segment at
 * a time from the root with lstat, so a link is found at its own place and never followed; a missing segment ends a path. */
async function linkOnPaths(root:string,paths:Iterable<string|undefined>):Promise<string|null> {
  const fs=docsFs(root), seen=new Set<string>();
  for(const path of paths){
    if(path===undefined)continue;
    let current='';
    for(const segment of path.split('/')){
      current=current?`${current}/${segment}`:segment;
      if(seen.has(current))continue;
      seen.add(current);
      try{if((await fs.lstat(current)).isSymbolicLink())return current;}
      catch(e:any){if(e.code==='ENOENT'||e.code==='ENOTDIR')break;throw e;}
    }
  }
  return null;
}
// TODO(port:A-FN): linkOnPathsRefusal: convertible: no await or throw in try, no runner in reach, no returned Promise
/** The refusal for a symbolic link at or above a path an operation reads or writes, before it reads or writes there. */
async function linkOnPathsRefusal(root:string,paths:Iterable<string|undefined>){
  const link=await linkOnPaths(root,paths);
  return link?{...failure(LINK_REFUSED(link),400),links:[link]}:null;
}
// TODO(port:A-FN): confined: convertible: no await or throw in try, no runner in reach, no returned Promise
/** Throws when a symbolic link is at or above one of `paths`: for a rollback, which must never write through a link. */
async function confined(root:string,...paths:Array<string|undefined>) {
  const link=await linkOnPaths(root,paths);
  if(link)throw Error(LINK_REFUSED(link));
}

// TODO(port:A-FN): manageFiles: it returns `withPathLock(join(root,'.changesets','.manage...`, which may be a Promise
/** Plan and apply typed page/asset relocations. This is a store operation, not raw MCP filesystem access.
 * The reviewed tree_hash guards the read set: every moving file and every reference source that reaches one.
 * The apply locks that set and the destinations (locks shared with normal edits) and plans again inside them.
 * Rollback copies the journal's backups back; the journal remains for crash/manual recovery.
 */
export async function manageFiles(root:string,input:ManageFilesInput):Promise<Record<string,any>> {
 // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
 return withPathLock(join(root,'.changesets','.management-lock'),async()=>{
  try {
    if(!safe(input.path) || (input.to!==undefined&&!safe(input.to)))return failure('Use canonical docs-root-relative paths.',400);
    for(const p of [input.path,input.to]){const r=p===undefined?null:refused403(root,p);if(r)return failure(r.detail,403);}
    const isPage=input.kind==='page', sourceFile=input.kind==='asset'?input.path:input.path+'/doc.json';
    if(input.kind==='asset' && !input.path.includes('/assets/'))return failure('Asset paths must be inside a bundle assets directory.',400);
    if(input.kind==='asset' && input.to && !input.to.includes('/assets/'))return failure('Asset destination must be inside a bundle assets directory.',400);
    if(input.to && (under(input.to,input.path)||under(input.path,input.to)))return failure('Source and destination must not overlap.',400);
    const early=await linkOnPathsRefusal(root,[input.path,input.to,'.changesets','.index']);
    if(early)return early;
    // A page move, rename or delete carries the whole physical folder. Refuse before any read
    // when it holds a knowledge-base record file or an excluded path (the reference cache skips
    // excluded paths, so neither the preview nor the journal would account for them), or when
    // part of it would land on an excluded path.
    if(isPage){
      const guard=await guardWholeFolderOperation(root,input.path,{operation:input.to?'move':'delete',destination:input.to});
      if(!guard.ok)return {...failure(guard.detail,guard.status),records:guard.findings.records,excluded:guard.findings.excluded,excluded_at_destination:guard.findings.excludedAtDestination};
    }
    const map=(p:string)=>input.to&&(isPage?under(p,input.path):p===input.path)?input.to+p.slice(input.path.length):p;
    // TODO(port:A-CALLBACK): plan: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
    /** The operation planned from its read set: the files it moves plus every file whose references reach one of them.
     * tree_hash covers each read-set path with its content hash and planned output, so a write elsewhere never changes it. */
    async function plan():Promise<Plan|(Record<string,any>&{ok:false})>{
      let lookup;
      try{lookup=await referenceCache(root).lookup();}catch(e:any){if(e?.status===422)return failure(e.message,422);throw e;}
      const {files}=lookup, fs=docsFs(root);
      // Links are never followed. A link in the moving subtree, at the destination, above either or (for a title) at or
      // above the source file refuses, and so does, for a relocation, a link at a reference-file path anywhere.
      // Any other link stays untouched.
      const touched=(p:string)=>input.kind==='title'?under(sourceFile,p):overlaps(p,input.path)||(input.to!==undefined&&overlaps(p,input.to));
      const linked=linkRefusal(lookup.links,touched,input.kind!=='title');
      if(linked)return linked;
      if(!files.has(sourceFile))return failure('Source not found.',404);
      const sourceHash=await streamHash(fs,sourceFile);
      // A page accepts the raw file hash or the canonical doc hash, so a caller can pass the hash it read from either.
      if(sourceHash!==input.expected_hash && !(isDoc(sourceFile)&&canonicalDocHash(await fs.readFile(sourceFile))===input.expected_hash))return {...failure('Source changed. Read again.'),current_hash:sourceHash};
      if(input.to){try {await fs.lstat(input.to);return failure('Destination already exists.');}catch(e:any){if(e.code!=='ENOENT')throw e;}}
      if(input.kind==='asset' && input.to && (extname(input.path)!==extname(input.to) || ['canvas','sequence'].some(kind=>input.path.endsWith(`.${kind}.json`) && (!input.to!.endsWith(`.${kind}.json`) || !input.to!.includes(`/assets/${kind==='canvas'?'canvases':'sequences'}/`)))))return failure('Asset relocation must preserve its file type and component asset directory.',400);
      if(input.kind==='asset' && input.to){const owner=input.to.split('/assets/')[0];if(!files.has(owner+'/doc.json'))return failure('Destination must belong to an existing page.');}
      const moving=[...files].filter(p=>isPage?under(p,input.path):p===sourceFile), movingSet=new Set(moving);
      const children=moving.filter(p=>isDoc(p)&&p!==sourceFile);
      if(isPage&&!input.to&&children.length&&!input.recursive)return {...failure('Subtree deletion requires recursive:true.'),children};
      if(input.kind==='title' && (!input.title?.trim() || input.to))return failure('Supply a nonempty title without a destination.',400);
      const hasFile=(p:string)=>files.has(p), isMoving=(p:string)=>movingSet.has(p);
      const outputs=new Map<string,Buffer>(), affected=new Set<string>(), inbound=new Set<string>(), content=new Map<string,string|null>();
      for(const [file,cached] of lookup.refs) {
        // Only a moving file or one with a reference into the moving set can change. Every reference is still resolved,
        // so an ambiguous one anywhere refuses as before.
        if(!isMoving(file)&&!cached.some(ref=>ref.form==='doc'?isPage&&under(ref.target,input.path):isMoving(resolveAssetTarget(ref,hasFile,isMoving)?.target??'')))continue;
        // Parse again from this read: the cached data is shared and never written through.
        const bytes=await fs.readFile(file);content.set(file,hash(bytes));
        let data:any;try{data=JSON.parse(bytes.toString());}catch{return failure(`Malformed JSON: ${file}`,422);}
        let changed=false;
        // Doc refs, then document media, attachment links, component assets and annotation canvas targets.
        for(const ref of extractManagedRefs(file,data,root)){
          if(ref.form==='doc'){
            if(!isPage||!under(ref.target,input.path))continue;
            if(!input.to){if(!under(file,input.path))inbound.add(file);}
            else {ref.holder[ref.key]=map(ref.target);changed=true;}
            continue;
          }
          const resolved=resolveAssetTarget(ref,hasFile,isMoving);
          if(!resolved)continue;
          const {target}=resolved;
          if(!input.to&&input.kind!=='title'&&isMoving(target)&&!isMoving(file)){inbound.add(file);continue;}
          if(!input.to)continue;
          const nextTarget=map(target),nextFile=map(file);
          if(target===nextTarget&&file===nextFile)continue;
          ref.holder[ref.key]=(resolved.relative?canonicalBundleSrc(relative(dirname(nextFile),nextTarget).split(sep).join('/')):nextTarget)+ref.suffix;changed=true;
        }
        if(input.kind==='title'&&file===sourceFile){data.title=input.title;changed=true;}
        if(changed){
          if(isDoc(file)){const valid=validateDocDocument(data);if(!valid.ok)return {...failure(`Invalid rewritten document: ${file}`,422),issues:valid.issues};outputs.set(file,Buffer.from(serializeDocDocument(valid.document)));}
          else outputs.set(file,Buffer.from(JSON.stringify(data,null,2)+'\n'));
          affected.add(file);
        }
      }
      if(inbound.size)return {...failure('Other pages still reference the page or its assets. Relocate assets or repair links first.'),inbound:[...inbound]};
      for(const file of moving){affected.add(file);if(!content.has(file))content.set(file,await streamHash(fs,file));}
      const entries=[...content].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,c]):PlanEntry=>({path,content:c,output:outputs.has(path)?hash(outputs.get(path)!):null}));
      // The hash binds the whole request too: a preview of one destination or title never applies another.
      const request=[input.kind,input.path,input.to??null,input.title??null,input.recursive??false];
      return {ok:true,hash:hash(JSON.stringify([request,entries])),entries,moving,children,outputs,affected};
    }
    const planned=await plan();
    if(!planned.ok)return planned;
    const {moving,children,outputs,affected}=planned;
    const preview={ok:true,preview:true,path:input.path,to:input.to,tree_hash:planned.hash,files:moving,children,rewritten_sources:[...outputs.keys()].map(map),undo_available:true,undo_tool:'docs_management_restore'};
    if(input.preview!==false){rememberPreview(root,planned);return preview;}
    if(input.expected_tree_hash!==planned.hash)return planChanged(previews.get(`${root}\0${input.expected_tree_hash}`),planned.entries);
    // Lock the read set and every destination: any of them may be the source of a concurrent edit.
    const lockOrder=(p:string)=>p.endsWith('/proposals.json')?0:p.endsWith('/doc.json')?1:p.endsWith('/annotations.json')?3:2;
    const locks=[...new Set([...planned.entries.map(e=>e.path),...moving.map(map)].map(p=>join(root,p)))].sort((a,b)=>lockOrder(a)-lockOrder(b)||a.localeCompare(b));
    const acquire=(n:number):Promise<Record<string,any>>=>n===locks.length?commit():withPathLock(locks[n],()=>acquire(n+1));
    // TODO(port:A-CALLBACK): commit: it returns `planChanged(planned.entries,again.entries)`, which may be a Promise
    async function commit():Promise<Record<string,any>>{
      const again=await plan();
      if(!again.ok)return again;
      // The plan again inside the locks: a read-set change while waiting refuses; any other write does not.
      if(again.hash!==planned.hash)return planChanged(planned.entries,again.entries);
      // Inside the locks and before the first write: no link at or above any path the apply moves, writes or journals.
      const written=[...affected,...[...affected].map(map)];
      const linked=await linkOnPathsRefusal(root,['.changesets/file-management',input.path,input.to,...written]);
      if(linked)return linked;
      for(const file of affected){
        const kind=isDoc(file)?'doc':file.endsWith('.canvas.json')?'canvas':file.endsWith('.sequence.json')?'sequence':null;
        if(kind){const locked=draftLockStore.forRoot(root).checkForMutation({kind,path:kind==='doc'?file.slice(0,-9):file});if(locked.blocked)return {...failure(`Draft in progress: ${file}`,423),held_by:locked.heldBy};}
      }
      const id=randomUUID(), journal=join(root,'.changesets','file-management',id), fs=docsFs(root);
      // Every journal file, the relocation and every rewritten output, inside the locks and before the first change.
      const blocked=preflight(root,[
        {path:join(journal,'backup'),intent:'mkdir'},
        {path:join(journal,'manifest.json'),intent:'write'},
        ...[...affected].map(file=>({path:join(journal,'backup',file),intent:'write' as const})),
        ...(input.to?[{path:input.path,intent:'rename-from' as const},{path:input.to,intent:'rename-to' as const},{path:dirname(input.to),intent:'mkdir' as const}]
          :input.kind!=='title'?[{path:input.path,intent:'rename-from' as const},{path:join(journal,'deleted'),intent:'rename-to' as const}]:[]),
        ...[...outputs.keys()].filter(file=>!(!input.to&&input.kind!=='title'&&moving.includes(file))).map(file=>({path:map(file),intent:'write' as const})),
      ]);
      if(blocked)return blocked;
      await fs.mkdir(join(journal,'backup'),{recursive:true});
      // Streamed copies, inside the locks: the plan just checked each affected file's content.
      for(const file of affected){await fs.mkdir(dirname(join(journal,'backup',file)),{recursive:true});await copy(fs,file,join(journal,'backup',file));}
      const manifest={id,input,files:[...affected],status:'prepared'};
      await fs.writeFile(join(journal,'manifest.json'),JSON.stringify(manifest,null,2));
      let relocated=false;
      try{
        // History first: the moved pages' versions at their new paths, and each rewritten page's version, before any change.
        if(input.to)await recordMovedPages(root,input.path,input.to);
        for(const [file,bytes] of outputs){if(!input.to&&input.kind!=='title'&&moving.includes(file))continue;await recordDocFileVersion(root,join(root,map(file)),bytes,{previous:await fs.readFile(join(root,map(file))).catch(()=>undefined)});}
        if(input.to){await fs.mkdir(dirname(join(root,input.to)),{recursive:true});await fs.rename(join(root,input.path),join(root,input.to));relocated=true;}
        else if(input.kind!=='title'){await fs.rename(join(root,input.path),join(journal,'deleted'));relocated=true;}
        for(const [file,bytes] of outputs){if(!input.to&&input.kind!=='title'&&moving.includes(file))continue;await fs.atomicWrite(join(root,map(file)),bytes.toString());}
        await reindex(root,[...affected,...[...affected].map(map)]);
        const after_hashes:Record<string,string|null>={};
        for(const p of new Set([...affected,...[...affected].map(map)]))after_hashes[p]=await streamHash(fs,p);
        // The last check before the change counts as applied: nothing outside the plan may still point at the old location.
        if(input.kind!=='title'){
          const stale=await staleReferrers(root,new Set(moving),isPage?input.path:undefined,new Set([...outputs.keys()].map(map)));
          if(stale.length)throw new ReferenceAppeared(stale);
        }
        await fs.writeFile(join(journal,'manifest.json'),JSON.stringify({...manifest,status:'applied',after_hashes},null,2));
        return {ok:true,applied:true,path:input.to??input.path,previous_path:input.path,rewritten_sources:[...outputs.keys()].map(map),files:moving,tree_change_id:id,recovery_journal:relative(root,journal),undo_available:true,undo_tool:'docs_management_restore'};
      }catch(error){
        try{
          // A rollback never writes through a link that appeared during the apply: it stops and keeps the journal.
          await confined(root,input.path,input.to,...[...affected,...[...affected].map(map)]);
          if(relocated){if(input.to)await fs.rename(join(root,input.to),join(root,input.path));else await fs.rename(join(journal,'deleted'),join(root,input.path));}
          for(const file of affected){await fs.mkdir(dirname(join(root,file)),{recursive:true});await copyBack(root,fs,join(journal,'backup',file),join(root,file));}
          await reindex(root,[...affected,...[...affected].map(map)]);
          await fs.writeFile(join(journal,'manifest.json'),JSON.stringify({...manifest,status:'rolled-back'},null,2));
          if(error instanceof ReferenceAppeared)return {...failure(REFERENCE_APPEARED,409),changed_paths:error.paths,rolled_back:true,recovery_journal:relative(root,journal)};
          return {...failure(String(error),isDocsPathRefusal(error)?error.status:500),rolled_back:true,recovery_journal:relative(root,journal)};
        }catch(rollback){return {...failure(String(error),isDocsPathRefusal(error)?error.status:500),rolled_back:false,rollback_error:String(rollback),recovery_journal:relative(root,journal)};}
      }
    }
    return acquire(0);
  }catch(error){return failure(error instanceof Error?error.message:String(error),isDocsPathRefusal(error)?error.status:400);}
 });
}

// TODO(port:A-FN): restoreManagedFiles: it returns `withPathLock(join(root,'.changesets','.manage...`, which may be a Promise
/** Restore one management journal only while every affected path still matches its applied state. */
export async function restoreManagedFiles(root:string,id:string,preview=true,expectedTreeHash?:string):Promise<Record<string,any>>{
 // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
 return withPathLock(join(root,'.changesets','.management-lock'),async()=>{
  try{
   if(!/^[0-9a-f-]{36}$/.test(id))return failure('Invalid management ID.',400);
   const rel=`.changesets/file-management/${id}`,journal=join(root,rel);
   await confined(root,rel);
   const fs=docsFs(root);
   const manifest=JSON.parse(await fs.readFile(join(journal,'manifest.json'),'utf8'));
   if(manifest.status!=='applied'||!manifest.after_hashes)return failure('Journal is not an applied, restorable change.');
   const afterHashes=manifest.after_hashes as Record<string,string|null>;
   for(const file of Object.keys(afterHashes)){
    if(file.startsWith('/')||file.split('/')[0].startsWith('.')||file.split('/').some(p=>p==='..'||p==='.'||!p)||file.includes('\\'))return failure('Invalid journal path.',422);
   }
   const input=manifest.input as ManageFilesInput;
   if(!safe(input.path)||(input.to&&!safe(input.to)))return failure('Invalid journal paths.',422);
   for(const p of [input.path,input.to]){const r=p===undefined?null:refused403(root,p);if(r)return failure(r.detail,403);}
   // Every path the restore reads, renames or writes: the original and moved paths (for a title, the page folder) and each
   // file the change rewrote. A link at or above one refuses before any read there, and again inside the locks.
   const restorePaths=[input.path,input.to,...Object.keys(afterHashes)];
   const early=await linkOnPathsRefusal(root,restorePaths);
   if(early)return early;
   // Restoring a page move renames the whole folder back: the same whole-folder guard applies.
   // Restoring a deletion puts the journaled folder back; only its landing paths are checked.
   if(input.kind==='page'){
    const guard=input.to
      ?await guardWholeFolderOperation(root,input.to,{operation:'restore',destination:input.path})
      :await guardWholeFolderOperation(root,`${rel}/deleted`,{operation:'restore',destination:input.path});
    if(!guard.ok&&(input.to||guard.status===403))return {...failure(guard.detail,guard.status),records:guard.findings.records,excluded:guard.findings.excluded,excluded_at_destination:guard.findings.excludedAtDestination};
   }
   if(input.kind!=='title'){try{await fs.lstat(input.path);return failure('Original path is occupied.');}catch(error:any){if(error.code!=='ENOENT')throw error;}}
   // A title change moves nothing: no file under its page is added to it, and no reference reaches into it.
   const inScope=(p:string)=>input.kind!=='title'&&(under(p,input.path)||(input.to!==undefined&&under(p,input.to)));
   // The restore's links rule is the apply's: a link under either path, at or above a path it restores, or at a
   // reference-file path refuses.
   const linkTouched=(p:string)=>inScope(p)||restorePaths.some(path=>path!==undefined&&under(path,p));
   // TODO(port:A-CALLBACK): restoreState: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
   /** The three restore checks: every affected file still holds its applied bytes, nothing was added under the original
    * or moved path, and no file outside the journal now references either path. tree_hash covers what they read. */
   async function restoreState():Promise<{ok:true;hash:string;referrers:string[]}|(Record<string,any>&{ok:false})>{
    // Links first: no hash, listing or read below reaches through one.
    const onPath=await linkOnPathsRefusal(root,restorePaths);
    if(onPath)return onPath;
    let lookup;
    try{lookup=await referenceCache(root).lookup();}catch(e:any){if(e?.status===422)return failure(e.message,422);throw e;}
    const linked=linkRefusal(lookup.links,linkTouched,input.kind!=='title');
    if(linked)return linked;
    const current:Array<[string,string|null]>=[];
    for(const [file,expected] of Object.entries(afterHashes)){
     const now=await streamHash(fs,file);
     if(now!==expected)return failure(`Cannot restore after subsequent edits: ${file}`);
     current.push([file,now]);
    }
    for(const file of lookup.files)if(inScope(file)&&!(file in afterHashes))return failure(`Cannot restore after files were added: ${file}`);
    const referrers:string[]=[];
    // A title change moves nothing, so a page that links to it never blocks its restore.
    if(input.kind!=='title')for(const [file,refs] of lookup.refs){
     if(file in afterHashes)continue;
     const reaches=refs.some(ref=>{const target=ref.form==='doc'?ref.target:resolveAssetTarget(ref,p=>lookup.files.has(p),()=>false)?.target;return target!==undefined&&inScope(target);});
     if(reaches)referrers.push(file);
    }
    if(referrers.length)return {...failure('Other pages now reference the restored paths. Remove those references before restoring.'),referrers};
    return {ok:true,hash:hash(JSON.stringify([id,current,referrers])),referrers};
   }
   const state=await restoreState();
   if(!state.ok)return state;
   if(preview)return {ok:true,preview:true,tree_hash:state.hash,files:manifest.files,restores:input.path};
   if(expectedTreeHash!==state.hash)return failure('Corpus changed or restore preview missing. Preview again.');
   const lockOrder=(p:string)=>p.endsWith('/proposals.json')?0:p.endsWith('/doc.json')?1:p.endsWith('/annotations.json')?3:2;
   const ordered=[...new Set([...Object.keys(afterHashes),input.path,...state.referrers])].sort((a,b)=>lockOrder(a)-lockOrder(b)||a.localeCompare(b));
   const acquire=(n:number):Promise<Record<string,any>>=>n===ordered.length?commit():withPathLock(join(root,ordered[n]),()=>acquire(n+1));
   // TODO(port:A-CALLBACK): commit: it returns `failure('Corpus changed while waiting. Previe...`, which may be a Promise
   async function commit(){
    const again=await restoreState();
    if(!again.ok)return again;
    if(again.hash!==state.hash)return failure('Corpus changed while waiting. Preview restore again.');
    for(const file of ordered){const kind=isDoc(file)?'doc':file.endsWith('.canvas.json')?'canvas':file.endsWith('.sequence.json')?'sequence':null;
     if(kind&&draftLockStore.forRoot(root).checkForMutation({kind,path:kind==='doc'?file.slice(0,-9):file}).blocked)return failure(`Draft in progress: ${file}`,423);
    }
    // Load every recovery byte before changing anything.
    const backups=new Map<string,Buffer>(), undo=join(journal,'restore-undo');
    for(const file of manifest.files){if(!(file in manifest.after_hashes))return failure('Invalid backup entry.',422);await confined(root,`${rel}/backup/${file}`);backups.set(file,await fs.readFile(join(journal,'backup',file)));}
    // Every target the restore changes, inside the locks and before the first change.
    const blocked=preflight(root,[
     ...(input.to?[{path:input.to,intent:'rename-from' as const},{path:input.path,intent:'rename-to' as const},{path:dirname(input.path),intent:'mkdir' as const}]
       :input.kind!=='title'?[{path:join(journal,'deleted'),intent:'rename-from' as const},{path:input.path,intent:'rename-to' as const},{path:dirname(input.path),intent:'mkdir' as const}]:[]),
     ...[...backups.keys()].map(file=>({path:file,intent:'write' as const})),
     ...(input.to?[...backups.keys()].map(file=>({path:join(undo,file),intent:'write' as const})):[]),
     {path:join(journal,'manifest.json'),intent:'write'},
    ]);
    if(blocked)return blocked;
    // Restoring a move: keep each file the restore overwrites in its applied form, for the post-restore check's rollback.
    const applied=(file:string)=>under(file,input.path)?input.to+file.slice(input.path.length):file;
    // The last check before the first change: no link at or above any path the restore renames or writes.
    const linked=await linkOnPathsRefusal(root,[...restorePaths,...backups.keys(),...(input.to?[...backups.keys()].map(applied):[])]);
    if(linked)return linked;
    if(input.to)await fs.rm(undo,{recursive:true,force:true});
    if(input.to)for(const file of backups.keys())if(await fs.lexists(applied(file))){await fs.mkdir(dirname(join(undo,file)),{recursive:true});await copy(fs,applied(file),join(undo,file));}
    // Undo a restored move: the applied bytes back, then the folder back to where the change put it.
    // The journal keeps its applied state, so the same restore can run again.
    let renamed=false;const written:string[]=[];
    // TODO(port:A-CALLBACK): undoRestore: convertible: no await or throw in try, no runner in reach, no returned Promise
    const undoRestore=async()=>{
     await confined(root,...restorePaths,...written);
     for(const file of written){if(await fs.lexists(join(undo,file)))await copyBack(root,fs,join(undo,file),file);else await fs.rm(file,{force:true});}
     if(renamed){await recordMovedPages(root,input.path,input.to!).catch(()=>undefined);await fs.rename(join(root,input.path),join(root,input.to!));}
     await reindex(root,Object.keys(afterHashes));
    };
    try{
     // History first: the pages coming back get their versions at their restored paths before the rename.
     if(input.to){await recordMovedPages(root,input.to,input.path);await fs.mkdir(dirname(join(root,input.path)),{recursive:true});await fs.rename(join(root,input.to),join(root,input.path));renamed=true;}
     else if(input.kind!=='title'){await recordMovedPages(root,join(journal,'deleted'),input.path);await fs.mkdir(dirname(join(root,input.path)),{recursive:true});await fs.rename(join(journal,'deleted'),join(root,input.path));}
     for(const [file,bytes] of backups){written.push(file);await fs.mkdir(dirname(join(root,file)),{recursive:true});await recordDocFileVersion(root,join(root,file),bytes,{previous:await fs.readFile(join(root,file)).catch(()=>undefined)});await fs.writeFile(join(root,file),bytes);}
     await reindex(root,Object.keys(afterHashes));
     // Nothing outside the restored files may still point at the location the restore emptied.
     if(input.to){
      const emptied=new Set(Object.keys(afterHashes).filter(p=>afterHashes[p]!==null&&under(p,input.to!)));
      const stale=await staleReferrers(root,emptied,input.kind==='page'?input.to:undefined,new Set(backups.keys()));
      if(stale.length){await undoRestore();return {...failure(REFERENCE_APPEARED,409),changed_paths:stale,rolled_back:true,recovery_journal:rel};}
     }
     await fs.writeFile(join(journal,'manifest.json'),JSON.stringify({...manifest,status:'restored'},null,2));
     return {ok:true,restored:true,path:input.path,recovery_journal:rel};
    }catch(error){
     // A restored move that fails after its first change, its scan included, rolls back the same way.
     if(!input.to)throw error;
     try{await undoRestore();}catch(rollback){return {...failure(`Restore failed: ${String(error)}. Inspect the retained journal before retrying.`,500),rolled_back:false,rollback_error:String(rollback),recovery_journal:rel};}
     return {...failure(`Restore failed: ${String(error)}. It was rolled back and can be retried.`,500),rolled_back:true,recovery_journal:rel};
    }
   }
   return await acquire(0);
  }catch(error){return {...failure(String(error),500),detail:`Restore failed: ${String(error)}. Inspect the retained journal before retrying.`};}
 });
}

// TODO(port:A-FN): listManagedAssets: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Asset inventory for agents, including orphaned files that no document currently embeds. */
export async function listManagedAssets(root:string,path?:string):Promise<Record<string,any>>{
 try{if(path!==undefined&&!safe(path))return failure('Invalid page path.',400);const fs=docsFs(root),snapshot=await inventoryAssets(root);
 // Links are never listed or hashed through. A path that is a link, or lies inside a link folder, refuses.
 const link=path===undefined?undefined:[...snapshot.links].find(l=>under(path,l));
 if(link)return failure(`Symbolic links are unsupported for corpus management: ${link}`,400);
 const picked=[...snapshot.entries].filter(([p])=>p.includes('/assets/')&&!isUploadTempName(p)&&(!path||under(p,path)));
 // Hash one file at a time: listing holds one read buffer, never the corpus.
 const assets=[];for(const [p,e] of picked)assets.push({path:p,size:Number(e.size),hash:await hashInventoried(fs,p,e)});
 return {ok:true,assets};
 }catch(error){return failure(String(error),400);}
}
