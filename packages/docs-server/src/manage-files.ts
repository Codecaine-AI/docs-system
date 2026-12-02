import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, lstat, open } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { canonicalBundleSrc } from '@codecaine-ai/docs-model/bundle-src';
import { validateDocDocument, serializeDocDocument } from '@codecaine-ai/docs-model/doc-schema';
import { rescanSources } from '@codecaine-ai/docs-index/backlinks';
import { guardWholeFolderOperation } from '@codecaine-ai/docs-index/subtree-guard';
import { checkDocsPath, docsFs, isDocsPathRefusal, type DocsFs, type DocsPreflightTarget } from '@codecaine-ai/docs-index/safe-path';
import { getBacklinksDb } from './backlinks-cache';
import { isUploadTempName } from './confine';
import { withPathLock } from './path-mutex';
import { draftLockStore } from './draft-locks';
import { AmbiguousAssetPath, extractManagedRefs, holdsManagedRefs, isDoc, resolveAssetTargetEffect } from './managed-refs';
import { referenceCache } from './reference-cache';
import { docPagePathOfFile, recordDocFileVersion, recordMovedPages } from './doc-history';
import { Cause, Data, Effect, Exit, Schema } from "effect"
import { Unanswered, attempt, attemptSync, errnoCode, originalError, parseJson, runFacade, withOrderedLocks } from './changesets/promise-boundary';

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
  const [first]=refused;
  return first!==undefined?{...failure(LINK_REFUSED(first),400),links:refused}:null;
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

/** A refusal the code before the port threw as a plain Error. Its answer text stays `Error: <message>`. */
class CorpusRefusal extends Data.TaggedError("CorpusRefusal")<{ readonly message: string }> {}
const REFERENCE_APPEARED='A reference to the moved pages appeared during the apply. Preview this operation again.';
/** Fails an apply inside its change window, so the apply rolls back like any other failure, then refuses by name. */
class ReferenceAppeared extends Data.TaggedError("ReferenceAppeared")<{ readonly paths: string[] }> {
  override get message(){return REFERENCE_APPEARED;}
}
type ManageError = CorpusRefusal | Unanswered | ReferenceAppeared | AmbiguousAssetPath;


/** `String(error)` as the code before the port gave it, where each refusal was a plain Error. */
const errorText = (error: unknown): string => {
  const e = originalError(error);
  return e instanceof CorpusRefusal || e instanceof AmbiguousAssetPath || e instanceof ReferenceAppeared ? `Error: ${e.message}` : String(e);
};
const errorMessage = (error: unknown): string => { const e = originalError(error); return e instanceof Error ? e.message : String(e); };
const refusalStatus = (error: unknown, fallback: number): number => { const e = originalError(error); return isDocsPathRefusal(e) ? e.status : fallback; };
/** Runs one Effect for a Promise caller and answers every failure, defects included, with `answer`. */
const runAnswering = <A>(effect: Effect.Effect<A, ManageError>, answer: (error: unknown) => A): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.catchCause((cause) => Effect.succeed(answer(Cause.squash(cause))))));

/** The corpus walk and refusals of tree operations (see reference-cache.ts), recording identity and size and reading no file bytes.
 * A symbolic link is recorded in `links` and never followed: a link folder is not entered, a link file not inventoried. */
const inventoryAssets = Effect.fn("inventoryAssets")(function*(root:string) {
  const entries=new Map<string,InventoryEntry>(), links=new Set<string>(), fs=docsFs(root);
  const walk=(dir:string):Effect.Effect<void,ManageError>=>Effect.gen(function*(){
    for(const entry of yield* attempt(()=>fs.readdirEntries(dir))) {
      if(!dir && ['.index','.changesets','.git'].includes(entry.name))continue;
      const p=dir?`${dir}/${entry.name}`:entry.name;
      if(entry.isSymbolicLink()){links.add(p);continue;}
      if(entry.isDirectory())yield* walk(p);
      else if(entry.isFile()){const s=yield* attempt(()=>lstat(fs.guard(p,'inspect').canonical,{bigint:true}));entries.set(p,{size:s.size,dev:s.dev,ino:s.ino});}
      else return yield* new CorpusRefusal({message:`Unsupported filesystem entry: ${p}`});
    }
  });
  yield* walk('');
  return {entries,links};
});
/** Stream one inventoried file through sha256 without following anything swapped in since the walk.
 * The docs-root chokepoint resolves and confines the path; the open refuses a final symlink and never blocks on a FIFO,
 * and the opened file must be the same regular file the walk saw. One 1 MB buffer at a time.
 */
const hashInventoried = Effect.fn("hashInventoried")(function*(fs:DocsFs,p:string,seen:InventoryEntry) {
  const file=yield* attemptSync(()=>fs.guard(p,'read').canonical);
  const opening=attempt(()=>open(file,fsConstants.O_RDONLY|fsConstants.O_NOFOLLOW|fsConstants.O_NONBLOCK)).pipe(
    Effect.catchTag("Unanswered",(e)=>Effect.fail(errnoCode(e)==='ELOOP'?new CorpusRefusal({message:`Symbolic links are unsupported for corpus management: ${p}`}):e)));
  return yield* Effect.acquireUseRelease(opening,(handle)=>Effect.gen(function*(){
    const s=yield* attempt(()=>handle.stat({bigint:true}));
    if(!s.isFile())return yield* new CorpusRefusal({message:`Unsupported filesystem entry: ${p}`});
    if(s.dev!==seen.dev||s.ino!==seen.ino)return yield* new CorpusRefusal({message:`Corpus changed while listing assets: ${p}`});
    const h=createHash('sha256'), buffer=Buffer.allocUnsafe(1<<20);
    for(let n;(n=(yield* attempt(()=>handle.read(buffer,0,buffer.length,null))).bytesRead)>0;)h.update(buffer.subarray(0,n));
    return h.digest('hex');
  }),(handle)=>Effect.promise(()=>handle.close()));
});
/** The streamed sha256 of one corpus file, null when nothing is there; refusals as hashInventoried. */
const streamHash = Effect.fn("streamHash")(function*(fs:DocsFs,p:string):Effect.fn.Return<string|null,ManageError> {
  const s=yield* attempt(()=>lstat(fs.guard(p,'inspect').canonical,{bigint:true})).pipe(
    Effect.catchTag("Unanswered",(e)=>errnoCode(e)==='ENOENT'||errnoCode(e)==='ENOTDIR'?Effect.succeed(null):Effect.fail(e)));
  if(s===null)return null;
  return yield* hashInventoried(fs,p,{size:s.size,dev:s.dev,ino:s.ino});
});
/** A kernel copy between two guarded paths; neither file passes through memory. */
const copy=(fs:DocsFs,from:string,to:string)=>attempt(()=>copyFile(fs.guard(from,'read').canonical,fs.guard(to,'write').canonical));
/** A rollback copy back into the corpus: a doc.json page put back records its version first. Best effort: the bytes going back matter more, and the next save records them as recovered. */
const copyBack=Effect.fn("copyBack")(function*(root:string,fs:DocsFs,from:string,to:string){
  // `to` is root-relative or absolute (a rollback passes join(root, file)): join would double an absolute path.
  const dest=isAbsolute(to)?to:join(root,to);
  if(docPagePathOfFile(root,dest)!==null){
    const bytes=yield* attempt(()=>fs.readFile(from));
    const previous=yield* attempt(()=>fs.readFile(dest)).pipe(Effect.orElseSucceed(()=>undefined));
    yield* attempt(()=>recordDocFileVersion(root,dest,bytes,{previous})).pipe(Effect.ignore);
  }
  yield* copy(fs,from,to);
});
/** One read-set file of a plan: its content hash and the hash of what the plan writes there. */
const PlanEntry = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  content: Schema.mutableKey(Schema.NullOr(Schema.String)),
  output: Schema.mutableKey(Schema.NullOr(Schema.String))
})
type PlanEntry = typeof PlanEntry.Type
// Port note (S-STRUCT): Plan stays a TypeScript type: it uses the generic type `Map<string,Buffer>`.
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
/** Files outside `written` that still reference a location the apply just emptied: a doc ref under `pages`, or an
 * asset ref with a candidate in `files`. An edit that takes only its own page's lock can add one during the apply. */
const staleReferrers=Effect.fn("staleReferrers")(function*(root:string,files:Set<string>,pages:string|undefined,written:Set<string>){
  const found:string[]=[], lookup=yield* attempt(()=>referenceCache(root).lookup());
  // A link at a reference-file path is never read, so it may hold such a reference: it counts as one.
  for(const link of lookup.links)if(holdsManagedRefs(link))found.push(link);
  for(const [file,refs] of lookup.refs){
    if(written.has(file))continue;
    if(refs.some(ref=>ref.form==='doc'?pages!==undefined&&under(ref.target,pages):[ref.rel,ref.rooted].some(p=>p.includes('/assets/')&&files.has(p))))found.push(file);
  }
  return found;
});
/** The backlinks rows of every path an outcome touched: rescanned where a file now is, dropped where none is. */
const reindex=Effect.fn("reindex")(function*(root:string,paths:Iterable<string>){
  const fs=docsFs(root),changed:string[]=[],removed:string[]=[];
  for(const p of new Set(paths))((yield* attempt(()=>fs.lexists(p)))?changed:removed).push(p);
  const db=yield* attempt(()=>getBacklinksDb(root));
  yield* attempt(()=>rescanSources(root,db,changed,removed));
});
/** The first symbolic link at or above any of `paths`, up to the docs root, or null. Each path is checked one segment at
 * a time from the root with lstat, so a link is found at its own place and never followed; a missing segment ends a path. */
const linkOnPaths=Effect.fn("linkOnPaths")(function*(root:string,paths:Iterable<string|undefined>):Effect.fn.Return<string|null,Unanswered> {
  const fs=docsFs(root), seen=new Set<string>();
  for(const path of paths){
    if(path===undefined)continue;
    let current='';
    for(const segment of path.split('/')){
      current=current?`${current}/${segment}`:segment;
      if(seen.has(current))continue;
      seen.add(current);
      const at=current;
      const info=yield* attempt(()=>fs.lstat(at)).pipe(
        Effect.catchTag("Unanswered",(e)=>errnoCode(e)==='ENOENT'||errnoCode(e)==='ENOTDIR'?Effect.succeed(null):Effect.fail(e)));
      if(info===null)break;
      if(info.isSymbolicLink())return current;
    }
  }
  return null;
});
/** The refusal for a symbolic link at or above a path an operation reads or writes, before it reads or writes there. */
const linkOnPathsRefusal=Effect.fn("linkOnPathsRefusal")(function*(root:string,paths:Iterable<string|undefined>){
  const link=yield* linkOnPaths(root,paths);
  return link?{...failure(LINK_REFUSED(link),400),links:[link]}:null;
});
/** Fails when a symbolic link is at or above one of `paths`: for a rollback, which must never write through a link. */
const confined=Effect.fn("confined")(function*(root:string,...paths:Array<string|undefined>) {
  const link=yield* linkOnPaths(root,paths);
  if(link)return yield* new CorpusRefusal({message:LINK_REFUSED(link)});
});
/** The answer of a reference-cache lookup: its 422 refusal, else the lookup. Any other failure stays a failure. */
const lookupReferences=(root:string)=>attempt(()=>referenceCache(root).lookup()).pipe(
  Effect.map((lookup)=>({ok:true as const,lookup})),
  Effect.catchTag("Unanswered",(e)=>{const cause=e.cause as {status?:unknown;message?:unknown}|null;
    return cause?.status===422?Effect.succeed(failure(String(cause.message),422)):Effect.fail(e);}));
const lockOrder=(p:string)=>p.endsWith('/proposals.json')?0:p.endsWith('/doc.json')?1:p.endsWith('/annotations.json')?3:2;
const draftKind=(file:string)=>isDoc(file)?'doc':file.endsWith('.canvas.json')?'canvas':file.endsWith('.sequence.json')?'sequence':null;
type Answer = Record<string,any>;

/** The parts of a management operation that its plan reads: the request, its mapping and the link rule. */
type ManageScope = { root:string; input:ManageFilesInput; isPage:boolean; sourceFile:string; map:(p:string)=>string };

/** The operation planned from its read set: the files it moves plus every file whose references reach one of them.
 * tree_hash covers each read-set path with its content hash and planned output, so a write elsewhere never changes it. */
const plan=Effect.fn("manageFiles.plan")(function*({root,input,isPage,sourceFile,map}:ManageScope):Effect.fn.Return<Plan|(Answer&{ok:false}),ManageError>{
  const looked=yield* lookupReferences(root);
  if(!looked.ok)return looked;
  const {lookup}=looked;
  const {files}=lookup, fs=docsFs(root);
  // Links are never followed. A link in the moving subtree, at the destination, above either or (for a title) at or
  // above the source file refuses, and so does, for a relocation, a link at a reference-file path anywhere.
  // Any other link stays untouched.
  const touched=(p:string)=>input.kind==='title'?under(sourceFile,p):overlaps(p,input.path)||(input.to!==undefined&&overlaps(p,input.to));
  const linked=linkRefusal(lookup.links,touched,input.kind!=='title');
  if(linked)return linked;
  if(!files.has(sourceFile))return failure('Source not found.',404);
  const sourceHash=yield* streamHash(fs,sourceFile);
  // A page accepts the raw file hash or the canonical doc hash, so a caller can pass the hash it read from either.
  if(sourceHash!==input.expected_hash && !(isDoc(sourceFile)&&canonicalDocHash(yield* attempt(()=>fs.readFile(sourceFile)))===input.expected_hash))return {...failure('Source changed. Read again.'),current_hash:sourceHash};
  const to=input.to;
  if(to){
    const taken=yield* attempt(()=>fs.lstat(to)).pipe(Effect.as(true),
      Effect.catchTag("Unanswered",(e)=>errnoCode(e)==='ENOENT'?Effect.succeed(false):Effect.fail(e)));
    if(taken)return failure('Destination already exists.');
  }
  if(input.kind==='asset' && to && (extname(input.path)!==extname(to) || ['canvas','sequence'].some(kind=>input.path.endsWith(`.${kind}.json`) && (!to.endsWith(`.${kind}.json`) || !to.includes(`/assets/${kind==='canvas'?'canvases':'sequences'}/`)))))return failure('Asset relocation must preserve its file type and component asset directory.',400);
  if(input.kind==='asset' && to){const owner=to.split('/assets/')[0];if(!files.has(owner+'/doc.json'))return failure('Destination must belong to an existing page.');}
  const moving=[...files].filter(p=>isPage?under(p,input.path):p===sourceFile), movingSet=new Set(moving);
  const children=moving.filter(p=>isDoc(p)&&p!==sourceFile);
  if(isPage&&!to&&children.length&&!input.recursive)return {...failure('Subtree deletion requires recursive:true.'),children};
  if(input.kind==='title' && (!input.title?.trim() || to))return failure('Supply a nonempty title without a destination.',400);
  const hasFile=(p:string)=>files.has(p), isMoving=(p:string)=>movingSet.has(p);
  const outputs=new Map<string,Buffer>(), affected=new Set<string>(), inbound=new Set<string>(), content=new Map<string,string|null>();
  for(const [file,cached] of lookup.refs) {
    // Only a moving file or one with a reference into the moving set can change. Every reference is still resolved,
    // so an ambiguous one anywhere refuses as before.
    let reaches=isMoving(file);
    for(const ref of reaches?[]:cached){
      reaches=ref.form==='doc'?isPage&&under(ref.target,input.path):isMoving((yield* resolveAssetTargetEffect(ref,hasFile,isMoving))?.target??'');
      if(reaches)break;
    }
    if(!reaches)continue;
    // Parse again from this read: the cached data is shared and never written through.
    const bytes=yield* attempt(()=>fs.readFile(file));content.set(file,hash(bytes));
    const parsed=parseJson(bytes.toString());
    if(!parsed)return failure(`Malformed JSON: ${file}`,422);
    const data:any=parsed.value;
    let changed=false;
    // Doc refs, then document media, attachment links, component assets and annotation canvas targets.
    for(const ref of extractManagedRefs(file,data,root)){
      if(ref.form==='doc'){
        if(!isPage||!under(ref.target,input.path))continue;
        if(!to){if(!under(file,input.path))inbound.add(file);}
        else {ref.holder[ref.key]=map(ref.target);changed=true;}
        continue;
      }
      const resolved=yield* resolveAssetTargetEffect(ref,hasFile,isMoving);
      if(!resolved)continue;
      const {target}=resolved;
      if(!to&&input.kind!=='title'&&isMoving(target)&&!isMoving(file)){inbound.add(file);continue;}
      if(!to)continue;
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
  for(const file of moving){affected.add(file);if(!content.has(file))content.set(file,yield* streamHash(fs,file));}
  const entries=[...content].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,c]):PlanEntry=>{const output=outputs.get(path);return {path,content:c,output:output?hash(output):null};});
  // The hash binds the whole request too: a preview of one destination or title never applies another.
  const request=[input.kind,input.path,input.to??null,input.title??null,input.recursive??false];
  return {ok:true,hash:hash(JSON.stringify([request,entries])),entries,moving,children,outputs,affected};
});

/** Everything before the apply's locks: the request checks, the whole-folder guard and the first plan. A preview ends here. */
const prepareManage=Effect.fn("manageFiles.prepare")(function*(root:string,input:ManageFilesInput):Effect.fn.Return<{answer:Answer}|{scope:ManageScope;planned:Plan},ManageError>{
  if(!safe(input.path) || (input.to!==undefined&&!safe(input.to)))return {answer:failure('Use canonical docs-root-relative paths.',400)};
  for(const p of [input.path,input.to]){const r=p===undefined?null:refused403(root,p);if(r)return {answer:failure(r.detail,403)};}
  const isPage=input.kind==='page', sourceFile=input.kind==='asset'?input.path:input.path+'/doc.json';
  if(input.kind==='asset' && !input.path.includes('/assets/'))return {answer:failure('Asset paths must be inside a bundle assets directory.',400)};
  if(input.kind==='asset' && input.to && !input.to.includes('/assets/'))return {answer:failure('Asset destination must be inside a bundle assets directory.',400)};
  if(input.to && (under(input.to,input.path)||under(input.path,input.to)))return {answer:failure('Source and destination must not overlap.',400)};
  const early=yield* linkOnPathsRefusal(root,[input.path,input.to,'.changesets','.index']);
  if(early)return {answer:early};
  // A page move, rename or delete carries the whole physical folder. Refuse before any read
  // when it holds a knowledge-base record file or an excluded path (the reference cache skips
  // excluded paths, so neither the preview nor the journal would account for them), or when
  // part of it would land on an excluded path.
  if(isPage){
    const to=input.to;
    const guard=yield* attempt(()=>guardWholeFolderOperation(root,input.path,{operation:to?'move':'delete',...(to!==undefined?{destination:to}:{})}));
    if(!guard.ok)return {answer:{...failure(guard.detail,guard.status),records:guard.findings.records,excluded:guard.findings.excluded,excluded_at_destination:guard.findings.excludedAtDestination}};
  }
  const map=(p:string)=>input.to&&(isPage?under(p,input.path):p===input.path)?input.to+p.slice(input.path.length):p;
  const scope:ManageScope={root,input,isPage,sourceFile,map};
  const planned=yield* plan(scope);
  if(!planned.ok)return {answer:planned};
  if(input.preview!==false){
    const {moving,children,outputs}=planned;
    rememberPreview(root,planned);
    return {answer:{ok:true,preview:true,path:input.path,to:input.to,tree_hash:planned.hash,files:moving,children,rewritten_sources:[...outputs.keys()].map(map),undo_available:true,undo_tool:'docs_management_restore'}};
  }
  if(input.expected_tree_hash!==planned.hash)return {answer:planChanged(previews.get(`${root}\0${input.expected_tree_hash}`),planned.entries)};
  return {scope,planned};
});

/** The apply, inside every lock: plan again, journal the backups, then change the corpus, rolling back on any failure. */
const commitManage=Effect.fn("manageFiles.commit")(function*(scope:ManageScope,planned:Plan):Effect.fn.Return<Answer,ManageError>{
  const {root,input,isPage,map}=scope;
  const {moving,outputs,affected}=planned;
  const again=yield* plan(scope);
  if(!again.ok)return again;
  // The plan again inside the locks: a read-set change while waiting refuses; any other write does not.
  if(again.hash!==planned.hash)return planChanged(planned.entries,again.entries);
  // Inside the locks and before the first write: no link at or above any path the apply moves, writes or journals.
  const written=[...affected,...[...affected].map(map)];
  const linked=yield* linkOnPathsRefusal(root,['.changesets/file-management',input.path,input.to,...written]);
  if(linked)return linked;
  for(const file of affected){
    const kind=draftKind(file);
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
  yield* attempt(()=>fs.mkdir(join(journal,'backup'),{recursive:true}));
  // Streamed copies, inside the locks: the plan just checked each affected file's content.
  for(const file of affected){yield* attempt(()=>fs.mkdir(dirname(join(journal,'backup',file)),{recursive:true}));yield* copy(fs,file,join(journal,'backup',file));}
  const manifest={id,input,files:[...affected],status:'prepared'};
  yield* attempt(()=>fs.writeFile(join(journal,'manifest.json'),JSON.stringify(manifest,null,2)));
  let relocated=false;
  const apply=Effect.gen(function*():Effect.fn.Return<Answer,ManageError>{
    const to=input.to;
    // History first: the moved pages' versions at their new paths, and each rewritten page's version, before any change.
    if(to)yield* attempt(()=>recordMovedPages(root,input.path,to));
    for(const [file,bytes] of outputs){
      if(!to&&input.kind!=='title'&&moving.includes(file))continue;
      const previous=yield* attempt(()=>fs.readFile(join(root,map(file)))).pipe(Effect.orElseSucceed(()=>undefined));
      yield* attempt(()=>recordDocFileVersion(root,join(root,map(file)),bytes,{previous}));
    }
    if(to){yield* attempt(()=>fs.mkdir(dirname(join(root,to)),{recursive:true}));yield* attempt(()=>fs.rename(join(root,input.path),join(root,to)));relocated=true;}
    else if(input.kind!=='title'){yield* attempt(()=>fs.rename(join(root,input.path),join(journal,'deleted')));relocated=true;}
    for(const [file,bytes] of outputs){if(!to&&input.kind!=='title'&&moving.includes(file))continue;yield* attempt(()=>fs.atomicWrite(join(root,map(file)),bytes.toString()));}
    yield* reindex(root,[...affected,...[...affected].map(map)]);
    const after_hashes:Record<string,string|null>={};
    for(const p of new Set([...affected,...[...affected].map(map)]))after_hashes[p]=yield* streamHash(fs,p);
    // The last check before the change counts as applied: nothing outside the plan may still point at the old location.
    if(input.kind!=='title'){
      const stale=yield* staleReferrers(root,new Set(moving),isPage?input.path:undefined,new Set([...outputs.keys()].map(map)));
      if(stale.length)return yield* new ReferenceAppeared({paths:stale});
    }
    yield* attempt(()=>fs.writeFile(join(journal,'manifest.json'),JSON.stringify({...manifest,status:'applied',after_hashes},null,2)));
    return {ok:true,applied:true,path:input.to??input.path,previous_path:input.path,rewritten_sources:[...outputs.keys()].map(map),files:moving,tree_change_id:id,recovery_journal:relative(root,journal),undo_available:true,undo_tool:'docs_management_restore'};
  });
  const outcome=yield* Effect.exit(apply);
  if(Exit.isSuccess(outcome))return outcome.value;
  const error=Cause.squash(outcome.cause);
  const rollback=Effect.gen(function*():Effect.fn.Return<Answer,ManageError>{
    // A rollback never writes through a link that appeared during the apply: it stops and keeps the journal.
    yield* confined(root,input.path,input.to,...[...affected,...[...affected].map(map)]);
    const to=input.to;
    if(relocated){if(to)yield* attempt(()=>fs.rename(join(root,to),join(root,input.path)));else yield* attempt(()=>fs.rename(join(journal,'deleted'),join(root,input.path)));}
    for(const file of affected){yield* attempt(()=>fs.mkdir(dirname(join(root,file)),{recursive:true}));yield* copyBack(root,fs,join(journal,'backup',file),join(root,file));}
    yield* reindex(root,[...affected,...[...affected].map(map)]);
    yield* attempt(()=>fs.writeFile(join(journal,'manifest.json'),JSON.stringify({...manifest,status:'rolled-back'},null,2)));
    if(error instanceof ReferenceAppeared)return {...failure(REFERENCE_APPEARED,409),changed_paths:error.paths,rolled_back:true,recovery_journal:relative(root,journal)};
    return {...failure(errorText(error),refusalStatus(error,500)),rolled_back:true,recovery_journal:relative(root,journal)};
  });
  const rolled=yield* Effect.exit(rollback);
  if(Exit.isSuccess(rolled))return rolled.value;
  return {...failure(errorText(error),refusalStatus(error,500)),rolled_back:false,rollback_error:errorText(Cause.squash(rolled.cause)),recovery_journal:relative(root,journal)};
});

/** Plan and apply typed page/asset relocations. This is a store operation, not raw MCP filesystem access.
 * The reviewed tree_hash guards the read set: every moving file and every reference source that reaches one.
 * The apply locks that set and the destinations (locks shared with normal edits) and plans again inside them.
 * Rollback copies the journal's backups back; the journal remains for crash/manual recovery.
 */
export async function manageFiles(root:string,input:ManageFilesInput):Promise<Record<string,any>> {
  // The locks are Promise path mutexes: the facade runs each locked step's Effect once inside them.
  return withPathLock(join(root,'.changesets','.management-lock'),async()=>{
    const prepared=await runAnswering(prepareManage(root,input),(error):{answer:Answer}=>({answer:failure(errorMessage(error),refusalStatus(error,400))}));
    if('answer' in prepared)return prepared.answer;
    const {scope,planned}=prepared, {map}=scope;
    // Lock the read set and every destination: any of them may be the source of a concurrent edit.
    const locks=[...new Set([...planned.entries.map(e=>e.path),...planned.moving.map(map)].map(p=>join(root,p)))].sort((a,b)=>lockOrder(a)-lockOrder(b)||a.localeCompare(b));
    // A failure before the apply's rollback window rejects, as it did before the port.
    return withOrderedLocks(locks,()=>runFacade(commitManage(scope,planned)));
  });
}

/** One management journal as a restore reads it. */
type RestoreScope = { root:string; id:string; rel:string; journal:string; fs:DocsFs; manifest:any; afterHashes:Record<string,string|null>; input:ManageFilesInput; restorePaths:Array<string|undefined> };

const restoreScopeChecks=(scope:RestoreScope)=>{
  const {input,afterHashes,restorePaths}=scope;
  // A title change moves nothing: no file under its page is added to it, and no reference reaches into it.
  const inScope=(p:string)=>input.kind!=='title'&&(under(p,input.path)||(input.to!==undefined&&under(p,input.to)));
  // The restore's links rule is the apply's: a link under either path, at or above a path it restores, or at a
  // reference-file path refuses.
  const linkTouched=(p:string)=>inScope(p)||restorePaths.some(path=>path!==undefined&&under(path,p));
  return {inScope,linkTouched,afterHashes};
};

/** The three restore checks: every affected file still holds its applied bytes, nothing was added under the original
 * or moved path, and no file outside the journal now references either path. tree_hash covers what they read. */
const restoreState=Effect.fn("restoreManagedFiles.state")(function*(scope:RestoreScope):Effect.fn.Return<{ok:true;hash:string;referrers:string[]}|(Answer&{ok:false}),ManageError>{
  const {root,id,fs,input,restorePaths}=scope;
  const {inScope,linkTouched,afterHashes}=restoreScopeChecks(scope);
  // Links first: no hash, listing or read below reaches through one.
  const onPath=yield* linkOnPathsRefusal(root,restorePaths);
  if(onPath)return onPath;
  const looked=yield* lookupReferences(root);
  if(!looked.ok)return looked;
  const {lookup}=looked;
  const linked=linkRefusal(lookup.links,linkTouched,input.kind!=='title');
  if(linked)return linked;
  const current:Array<[string,string|null]>=[];
  for(const [file,expected] of Object.entries(afterHashes)){
    const now=yield* streamHash(fs,file);
    if(now!==expected)return failure(`Cannot restore after subsequent edits: ${file}`);
    current.push([file,now]);
  }
  for(const file of lookup.files)if(inScope(file)&&!(file in afterHashes))return failure(`Cannot restore after files were added: ${file}`);
  const referrers:string[]=[];
  // A title change moves nothing, so a page that links to it never blocks its restore.
  if(input.kind!=='title')for(const [file,refs] of lookup.refs){
    if(file in afterHashes)continue;
    let reaches=false;
    for(const ref of refs){
      // Nothing is moving here, so no reading is ambiguous.
      const target=ref.form==='doc'?ref.target:(yield* resolveAssetTargetEffect(ref,p=>lookup.files.has(p),()=>false))?.target;
      reaches=target!==undefined&&inScope(target);
      if(reaches)break;
    }
    if(reaches)referrers.push(file);
  }
  if(referrers.length)return {...failure('Other pages now reference the restored paths. Remove those references before restoring.'),referrers};
  return {ok:true,hash:hash(JSON.stringify([id,current,referrers])),referrers};
});

/** Everything before the restore's locks: the journal checks, the whole-folder guard and the first state. A preview ends here. */
const prepareRestore=Effect.fn("restoreManagedFiles.prepare")(function*(root:string,id:string,preview:boolean,expectedTreeHash:string|undefined):Effect.fn.Return<{answer:Answer}|{scope:RestoreScope;state:{hash:string;referrers:string[]}},ManageError>{
  if(!/^[0-9a-f-]{36}$/.test(id))return {answer:failure('Invalid management ID.',400)};
  const rel=`.changesets/file-management/${id}`,journal=join(root,rel);
  yield* confined(root,rel);
  const fs=docsFs(root);
  const text=yield* attempt(()=>fs.readFile(join(journal,'manifest.json'),'utf8'));
  const manifest=yield* attemptSync(()=>JSON.parse(text));
  if(manifest.status!=='applied'||!manifest.after_hashes)return {answer:failure('Journal is not an applied, restorable change.')};
  const afterHashes=manifest.after_hashes as Record<string,string|null>;
  for(const file of Object.keys(afterHashes)){
    if(file.startsWith('/')||file.startsWith('.')||file.split('/').some(p=>p==='..'||p==='.'||!p)||file.includes('\\'))return {answer:failure('Invalid journal path.',422)};
  }
  const input=manifest.input as ManageFilesInput;
  if(!safe(input.path)||(input.to&&!safe(input.to)))return {answer:failure('Invalid journal paths.',422)};
  for(const p of [input.path,input.to]){const r=p===undefined?null:refused403(root,p);if(r)return {answer:failure(r.detail,403)};}
  // Every path the restore reads, renames or writes: the original and moved paths (for a title, the page folder) and each
  // file the change rewrote. A link at or above one refuses before any read there, and again inside the locks.
  const restorePaths=[input.path,input.to,...Object.keys(afterHashes)];
  const early=yield* linkOnPathsRefusal(root,restorePaths);
  if(early)return {answer:early};
  // Restoring a page move renames the whole folder back: the same whole-folder guard applies.
  // Restoring a deletion puts the journaled folder back; only its landing paths are checked.
  if(input.kind==='page'){
    const to=input.to;
    const guard=to
      ?yield* attempt(()=>guardWholeFolderOperation(root,to,{operation:'restore',destination:input.path}))
      :yield* attempt(()=>guardWholeFolderOperation(root,`${rel}/deleted`,{operation:'restore',destination:input.path}));
    if(!guard.ok&&(input.to||guard.status===403))return {answer:{...failure(guard.detail,guard.status),records:guard.findings.records,excluded:guard.findings.excluded,excluded_at_destination:guard.findings.excludedAtDestination}};
  }
  if(input.kind!=='title'){
    const occupied=yield* attempt(()=>fs.lstat(input.path)).pipe(Effect.as(true),
      Effect.catchTag("Unanswered",(e)=>errnoCode(e)==='ENOENT'?Effect.succeed(false):Effect.fail(e)));
    if(occupied)return {answer:failure('Original path is occupied.')};
  }
  const scope:RestoreScope={root,id,rel,journal,fs,manifest,afterHashes,input,restorePaths};
  const state=yield* restoreState(scope);
  if(!state.ok)return {answer:state};
  if(preview)return {answer:{ok:true,preview:true,tree_hash:state.hash,files:manifest.files,restores:input.path}};
  if(expectedTreeHash!==state.hash)return {answer:failure('Corpus changed or restore preview missing. Preview again.')};
  return {scope,state};
});

/** The restore, inside every lock: check again, load every backup, then put the change back, undoing a restored move on failure. */
const commitRestore=Effect.fn("restoreManagedFiles.commit")(function*(scope:RestoreScope,state:{hash:string},ordered:string[]):Effect.fn.Return<Answer,ManageError>{
  const {root,rel,journal,fs,manifest,afterHashes,input,restorePaths}=scope;
  const again=yield* restoreState(scope);
  if(!again.ok)return again;
  if(again.hash!==state.hash)return failure('Corpus changed while waiting. Preview restore again.');
  for(const file of ordered){const kind=draftKind(file);
    if(kind&&draftLockStore.forRoot(root).checkForMutation({kind,path:kind==='doc'?file.slice(0,-9):file}).blocked)return failure(`Draft in progress: ${file}`,423);
  }
  // Load every recovery byte before changing anything.
  const backups=new Map<string,Buffer>(), undo=join(journal,'restore-undo');
  for(const file of manifest.files){if(!(file in manifest.after_hashes))return failure('Invalid backup entry.',422);yield* confined(root,`${rel}/backup/${file}`);backups.set(file,yield* attempt(()=>fs.readFile(join(journal,'backup',file))));}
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
  const linked=yield* linkOnPathsRefusal(root,[...restorePaths,...backups.keys(),...(input.to?[...backups.keys()].map(applied):[])]);
  if(linked)return linked;
  if(input.to)yield* attempt(()=>fs.rm(undo,{recursive:true,force:true}));
  if(input.to)for(const file of backups.keys())if(yield* attempt(()=>fs.lexists(applied(file)))){yield* attempt(()=>fs.mkdir(dirname(join(undo,file)),{recursive:true}));yield* copy(fs,applied(file),join(undo,file));}
  // Undo a restored move: the applied bytes back, then the folder back to where the change put it.
  // The journal keeps its applied state, so the same restore can run again.
  let renamed=false;const written:string[]=[];
  const undoRestore=Effect.gen(function*(){
    yield* confined(root,...restorePaths,...written);
    for(const file of written){if(yield* attempt(()=>fs.lexists(join(undo,file))))yield* copyBack(root,fs,join(undo,file),file);else yield* attempt(()=>fs.rm(file,{force:true}));}
    const to=input.to;
    if(renamed&&to){yield* attempt(()=>recordMovedPages(root,input.path,to)).pipe(Effect.ignore);yield* attempt(()=>fs.rename(join(root,input.path),join(root,to)));}
    yield* reindex(root,Object.keys(afterHashes));
  });
  const restore=Effect.gen(function*():Effect.fn.Return<Answer,ManageError>{
    const to=input.to;
    // History first: the pages coming back get their versions at their restored paths before the rename.
    if(to){yield* attempt(()=>recordMovedPages(root,to,input.path));yield* attempt(()=>fs.mkdir(dirname(join(root,input.path)),{recursive:true}));yield* attempt(()=>fs.rename(join(root,to),join(root,input.path)));renamed=true;}
    else if(input.kind!=='title'){yield* attempt(()=>recordMovedPages(root,join(journal,'deleted'),input.path));yield* attempt(()=>fs.mkdir(dirname(join(root,input.path)),{recursive:true}));yield* attempt(()=>fs.rename(join(journal,'deleted'),join(root,input.path)));}
    for(const [file,bytes] of backups){
      written.push(file);
      yield* attempt(()=>fs.mkdir(dirname(join(root,file)),{recursive:true}));
      const previous=yield* attempt(()=>fs.readFile(join(root,file))).pipe(Effect.orElseSucceed(()=>undefined));
      yield* attempt(()=>recordDocFileVersion(root,join(root,file),bytes,{previous}));
      yield* attempt(()=>fs.writeFile(join(root,file),bytes));
    }
    yield* reindex(root,Object.keys(afterHashes));
    // Nothing outside the restored files may still point at the location the restore emptied.
    if(to){
      const emptied=new Set(Object.keys(afterHashes).filter(p=>afterHashes[p]!==null&&under(p,to)));
      const stale=yield* staleReferrers(root,emptied,input.kind==='page'?to:undefined,new Set(backups.keys()));
      if(stale.length){yield* undoRestore;return {...failure(REFERENCE_APPEARED,409),changed_paths:stale,rolled_back:true,recovery_journal:rel};}
    }
    yield* attempt(()=>fs.writeFile(join(journal,'manifest.json'),JSON.stringify({...manifest,status:'restored'},null,2)));
    return {ok:true,restored:true,path:input.path,recovery_journal:rel};
  });
  const outcome=yield* Effect.exit(restore);
  if(Exit.isSuccess(outcome))return outcome.value;
  // A restored move that fails after its first change, its scan included, rolls back the same way.
  if(!input.to)return yield* Effect.failCause(outcome.cause);
  const error=Cause.squash(outcome.cause);
  const undone=yield* Effect.exit(undoRestore);
  if(Exit.isFailure(undone))return {...failure(`Restore failed: ${errorText(error)}. Inspect the retained journal before retrying.`,500),rolled_back:false,rollback_error:errorText(Cause.squash(undone.cause)),recovery_journal:rel};
  return {...failure(`Restore failed: ${errorText(error)}. It was rolled back and can be retried.`,500),rolled_back:true,recovery_journal:rel};
});

/** The answer to any restore failure the steps do not answer themselves. */
const restoreFailed=(error:unknown):Answer=>({...failure(errorText(error),500),detail:`Restore failed: ${errorText(error)}. Inspect the retained journal before retrying.`});

/** Restore one management journal only while every affected path still matches its applied state. */
export async function restoreManagedFiles(root:string,id:string,preview=true,expectedTreeHash?:string):Promise<Record<string,any>>{
  // The locks are Promise path mutexes: the facade runs each locked step's Effect once inside them.
  return withPathLock(join(root,'.changesets','.management-lock'),async()=>{
    const prepared=await runAnswering(prepareRestore(root,id,preview,expectedTreeHash),(error)=>({answer:restoreFailed(error)}));
    if('answer' in prepared)return prepared.answer;
    const {scope,state}=prepared, {input,afterHashes}=scope;
    const ordered=[...new Set([...Object.keys(afterHashes),input.path,...state.referrers])].sort((a,b)=>lockOrder(a)-lockOrder(b)||a.localeCompare(b));
    return withOrderedLocks(ordered.map(p=>join(root,p)),()=>runAnswering(commitRestore(scope,state,ordered),restoreFailed)).catch(restoreFailed);
  });
}

/** Asset inventory for agents, including orphaned files that no document currently embeds. */
const listManagedAssetsEffect=Effect.fn("listManagedAssets")(function*(root:string,path:string|undefined):Effect.fn.Return<Answer,ManageError>{
  if(path!==undefined&&!safe(path))return failure('Invalid page path.',400);
  const fs=docsFs(root),snapshot=yield* inventoryAssets(root);
  // Links are never listed or hashed through. A path that is a link, or lies inside a link folder, refuses.
  const link=path===undefined?undefined:[...snapshot.links].find(l=>under(path,l));
  if(link)return failure(`Symbolic links are unsupported for corpus management: ${link}`,400);
  const picked=[...snapshot.entries].filter(([p])=>p.includes('/assets/')&&!isUploadTempName(p)&&(!path||under(p,path)));
  // Hash one file at a time: listing holds one read buffer, never the corpus.
  const assets=[];for(const [p,e] of picked)assets.push({path:p,size:Number(e.size),hash:yield* hashInventoried(fs,p,e)});
  return {ok:true,assets};
});

/** Asset inventory for agents, including orphaned files that no document currently embeds. */
export async function listManagedAssets(root:string,path?:string):Promise<Record<string,any>>{
  return runAnswering(listManagedAssetsEffect(root,path),(error)=>failure(errorText(error),400));
}
