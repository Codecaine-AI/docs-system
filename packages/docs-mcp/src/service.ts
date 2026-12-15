import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { runWithCallTiming } from '@codecaine-ai/docs-server/call-timing';
import type { DocDocument } from '@codecaine-ai/docs-model';
import { createDocsStore, treeIndex } from '@codecaine-ai/docs-server/store';
import { setDocsRootExclude } from '@codecaine-ai/docs-index/paths';
import { createDocsRoutes } from '@codecaine-ai/docs-server/routes';
import { discoverProjects, type Discovery, type DocsProject } from './discovery';
import { createDocsTools, type DocsToolContext, type DocsToolResult } from './tools';
import { GUIDANCE_TOPICS, guidanceTopics, loadGuidance, servedText, type GuidanceSnapshot, type GuidanceTopic } from './guidance';
import { CAPABILITIES, SEQUENCE_WRITING_REFUSAL, requiredTopics } from './guidance-manifest';
import { microCardFor, renderCoreAuthoringGuideXml } from './authoring-guide';
import manifest from '../package.json';
import { implementationFingerprint } from './lifecycle';
import { textMeasureBackend, textMeasureReady, watchDocsRoot } from '@codecaine-ai/docs-server';
import { defaultJudgmentEngine, judgmentEnabled } from './jev-engine';
import type { JudgmentEngine } from './lint-feedback';
import { JudgeClient, OpenAIJudgeAdapter, type JudgeCheck } from '@codecaine-ai/docs-server/judge';
import { codecaineEnv } from './codecaine-env';
import { openBacklinksDb, rescanAll } from '@codecaine-ai/docs-index/backlinks';
import { hasBacklinksDb, primeBacklinksDb } from '@codecaine-ai/docs-server';
import { ROOT_MARKER, requiredRoots, rootAccess, writeRefusal } from './root-marker';
import { setDocsRootWriteCheck } from '@codecaine-ai/docs-index/safe-path';
import { TASK_ID_HEADER, assetUploadRequest, assetUploadKind } from './asset-upload';
import { checkCodeLinks, createCodebaseIndex, createReplicaTrees, isEntityId, isKnowledgeRoot } from '@codecaine-ai/docs-index/codebase-docs';
import { realOrResolved } from './paths';
import { existsSync } from 'node:fs';
import { Cause, Config, Data, Effect, Option } from 'effect';
import { readSetting, type Env } from './codecaine-env';
import { loadGuidanceEffect } from './guidance';

const reply = (data: Record<string,unknown>, error=false):DocsToolResult => ({content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data,...(error?{isError:true}:{})});
const schema=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const string={type:'string',minLength:1};
const MUTATION_READS = new Set(['docs_tree','docs_read','docs_check','docs_annotations','docs_component_read','docs_search','docs_backlinks','docs_assets','docs_proposals','docs_changesets','docs_changeset_read','docs_history']);
/** The refusal of a write whose task has not read a topic it needs. Each names its recovery call. */
const GATE_REFUSALS:Record<string,string>={'sequence-writing':SEQUENCE_WRITING_REFUSAL};
const GUIDANCE_INDEX_NEXT='docs_begin returns the compact authoring guide inline and unlocks editing immediately. Read any topic below for deep reference.';
const topicIndex=(topics:GuidanceTopic[])=>topics.map(({topic,covers,text})=>({topic,covers,chars:text.length}));
/** A task has read a topic when it read that topic or topic "all", which holds every topic. */
const hasRead=(task:{topicsRead:Set<string>},topic:string)=>task.topicsRead.has(topic)||task.topicsRead.has('all');
/** One docs_capabilities page stays within 4,096 bytes, call_id included. */
const CAPABILITIES_PAGE_BYTES=4096,CALL_ID_BYTES=64;
const MINUTE=60_000,HOUR=3_600_000;
const DEFAULT_TASK_IDLE_MS=30*MINUTE;
const DEFAULT_TASK_MAX_AGE_MS=12*HOUR;
const RETIRED_KEEP_MS=24*HOUR,SWEEP_EVERY_MS=MINUTE;
type RetireReason='idle'|'max-age';
type TaskCanvasBaseline=NonNullable<ReturnType<NonNullable<DocsToolContext['taskCanvasBaselines']>['get']>>;
type Task={workspace:string,snapshot:GuidanceSnapshot,createdAt:number,lastUsedAt:number,inFlight:number,topicsRead:Set<string>,cardsDelivered:Set<string>,baselines:Map<string,DocDocument|null>,canvasBaselines:Map<string,TaskCanvasBaseline>};
const plural=(n:number,unit:string)=>`${n} ${unit}${n===1?'':'s'}`;
/** A duration in the largest whole unit: 30 minutes, 12 hours. */
const span=(ms:number)=>ms%HOUR===0?plural(ms/HOUR,'hour'):ms%MINUTE===0?plural(ms/MINUTE,'minute'):plural(Math.ceil(ms/1000),'second');
/** A tool call refused before or around its tool: the reply is { ok: false, detail } with isError. */
class ToolCallRefused extends Data.TaggedError('ToolCallRefused')<{ readonly message: string }> {}
const refuse=(message:string)=>new ToolCallRefused({message});
const messageOf=(cause:unknown)=>cause instanceof Error?cause.message:String(cause);
/** One Promise step of a call. Its rejection refuses the call with the rejection's message. */
const attempt=<A>(run:()=>Promise<A>)=>Effect.tryPromise({try:run,catch:(cause)=>refuse(messageOf(cause))});
/** A setting of env (default: the process environment, then the env file), or undefined when unset. */
const optionalSetting=(name:string,env?:Env)=>Option.getOrUndefined(readSetting(Config.option(Config.String(name)),env));
/** A finite positive millisecond count from the environment, else the default with one warning. */
function durationSetting(name:string,fallback:number,env?:Env):number{
 const raw=optionalSetting(name,env);if(raw===undefined||raw.trim()==='')return fallback;
 const value=Number(raw);if(Number.isFinite(value)&&value>0)return value;
 console.error(`${name}=${JSON.stringify(raw)} is not a positive number of milliseconds. Using ${fallback}.`);return fallback;
}
const round=(ms:number)=>Math.round(ms*10)/10;
const CALL_TIMINGS_MAX_BYTES=5*1024*1024;
/** Every reply, metadata, tool or refusal, with the call_id of its call-timings line beside its other fields. */
const named=(result:DocsToolResult,callId:string):DocsToolResult=>{
 if(!result.structuredContent)return result;
 const data={...result.structuredContent,call_id:callId};
 return {...result,structuredContent:data,content:[{type:'text',text:JSON.stringify(data)},...result.content.slice(1)]};
};
/** Attach a Layer 2 XML micro-card once per task as a trailing MCP text item, keeping structuredContent pure. */
const withMicroCard=(result:DocsToolResult,task:Task|undefined,cardName:string|undefined):DocsToolResult=>{
 if(!task||!cardName||result.isError||task.cardsDelivered.has(cardName))return result;
 const card=microCardFor(cardName);
 if(!card)return result;
 task.cardsDelivered.add(cardName);
 if(cardName==='sequence')task.topicsRead.add('sequence-writing');
 return {...result,content:[...result.content,{type:'text',text:card}]};
};
/** Appends one JSON line per tool call to CODECAINE_DOCS_CALL_TIMINGS_FILE (default ~/.codecaine/call-timings.jsonl),
 * moving the file to <file>.1 once it passes 5 MB. Never fails the call it records. */
const timingWrites=new Map<string,Promise<void>>();
// It stays async: one Promise chain per file orders the appends, and it never rejects.
async function recordCallTiming(line:Record<string,unknown>,env?:Env){
 const file=optionalSetting('CODECAINE_DOCS_CALL_TIMINGS_FILE',env)||join(homedir(),'.codecaine','call-timings.jsonl');
 // One chain per file: a rotation never runs between another call's size check and its append.
 const write=(timingWrites.get(file)??Promise.resolve()).then(async()=>{
  try{
   await mkdir(dirname(file),{recursive:true});
   if(((await stat(file).catch(()=>undefined))?.size??0)>CALL_TIMINGS_MAX_BYTES)await rename(file,`${file}.1`);
   await appendFile(file,JSON.stringify(line)+'\n');
  }catch(error){console.error(`call-timings: ${error instanceof Error?error.message:String(error)}`);}
 });
 timingWrites.set(file,write);
 await write;
}
/** globalThemesRoot: the shared global theme folder every project's theme API serves (reserved id `global`). codeThemesRoot: the central code-theme folder (`/api/code-themes`). */
/** judgmentEngine: Jev by default. It reads CODECAINE_DOCS_JUDGMENT on every call, so =off disables it without a restart. Pass null for none. */
/** registryFile: the supervisor's projects.json. A rewrite that no longer lists a cached workspace's projects unchanged, or lists a project under it that its discovery lacks, drops that workspace's discovery (see the discovery cache rule). */
/** Tasks expire after taskIdleMs without a call naming them (CODECAINE_DOCS_TASK_IDLE_MS, default 30 min) or taskMaxAgeMs after docs_begin (CODECAINE_DOCS_TASK_MAX_AGE_MS, default 12 h); a task inside a call never expires. now, maxTasks and maxRetired (tombstones kept, default 5,000) are for tests. */
/** env: the settings the service reads (task limits, build id, call-timings file, root marker settings). Defaults to the process environment, then the env file. */
export function createInteractionService(options: { env?: Env; managed?: boolean; projectIds?: Map<string, string>; registryFile?: string; watchFs?: boolean; globalThemesRoot?: string; codeThemesRoot?: string; judgmentEngine?: JudgmentEngine | null; judgeClient?: JudgeClient | null; judgeChecks?: readonly JudgeCheck[]; now?: () => number; taskIdleMs?: number; taskMaxAgeMs?: number; maxTasks?: number; maxRetired?: number } = {}) {
 // Each write through docsFs checks the root again at the write itself: with listed roots no write reaches a lost or
 // changed root (503), and no write lands once a write fence appears, even one that passed the entry check before it.
 const env=options.env;
 const listedRoots=requiredRoots(env).length>0;
 setDocsRootWriteCheck(docsRoot=>{
  const access=rootAccess(docsRoot,env);const refused=writeRefusal(access,env);
  if(!refused)return null;
  // The fence answers 403 at the write, as at the entry check.
  if(access.open&&access.reason==='fence')return {status:403,detail:refused.detail};
  return listedRoots&&refused.status===503?refused.detail:null;
 });
 const build=optionalSetting('CODECAINE_DOCS_BUILD',env);
 const startupFingerprint=options.managed && build ? Promise.resolve(build) : implementationFingerprint();
 const projects=new Map<string,DocsProject>();
 const workspaces=new Map<string,Set<string>>();
 const routes=new Map<string,ReturnType<typeof createDocsRoutes>>();
 const tasks=new Map<string,Task>();
 let pendingTaskStarts=0;
 const now=options.now??Date.now;
 const idleMs=options.taskIdleMs??durationSetting('CODECAINE_DOCS_TASK_IDLE_MS',DEFAULT_TASK_IDLE_MS,env);
 const maxAgeMs=options.taskMaxAgeMs??durationSetting('CODECAINE_DOCS_TASK_MAX_AGE_MS',DEFAULT_TASK_MAX_AGE_MS,env);
 const maxTasks=options.maxTasks??1000;
 const maxRetired=options.maxRetired??5000;
 // Retired task ids, so a call with one gets the reason instead of "Unknown task". Answered only in the task's own workspace.
 const retired=new Map<string,{workspace:string,reason:RetireReason,at:number}>();
 const RETIRED_MESSAGE:Record<RetireReason,(id:string)=>string>={
  'max-age':id=>`Task ${id} reached the ${maxAgeMs%HOUR===0?`${maxAgeMs/HOUR}-hour`:span(maxAgeMs)} limit and was closed. Your saved edits are kept. Call docs_begin again to continue editing.`,
  idle:id=>`Task ${id} expired after ${span(idleMs)} without a docs call. Your saved edits are kept. Call docs_begin again to continue editing.`,
 };
 // Tasks on the same guidance share one snapshot object, refcounted by snapshotId.
 const snapshots=new Map<string,{snapshot:GuidanceSnapshot,refs:number}>();
 function internSnapshot(snapshot:GuidanceSnapshot){
  const held=snapshots.get(snapshot.snapshotId);if(held){held.refs++;return held.snapshot;}
  snapshots.set(snapshot.snapshotId,{snapshot,refs:1});return snapshot;
 }
 function releaseSnapshot(snapshot:GuidanceSnapshot){
  const held=snapshots.get(snapshot.snapshotId);if(held&&--held.refs<=0)snapshots.delete(snapshot.snapshotId);
 }
 function retire(id:string,reason:RetireReason){
  const task=tasks.get(id);if(!task)return;
  tasks.delete(id);releaseSnapshot(task.snapshot);
  retired.delete(id);retired.set(id,{workspace:task.workspace,reason,at:now()});trimRetired();
 }
 /** Keep at most maxRetired tombstones, none older than RETIRED_KEEP_MS. Insertion order is retirement order, so the oldest lead. */
 function trimRetired(){
  const cutoff=now()-RETIRED_KEEP_MS;
  for(const [key,entry] of retired){if(retired.size<=maxRetired&&entry.at>=cutoff)break;retired.delete(key);}
 }
 /** Retire idle and over-age tasks. A task inside a call is never retired. */
 function sweep(){
  const t0=now();
  for(const [id,task] of tasks){
   if(task.inFlight>0)continue;
   if(t0-task.lastUsedAt>idleMs)retire(id,'idle');else if(t0-task.createdAt>maxAgeMs)retire(id,'max-age');
  }
  trimRetired();
 }
 /** The live task with this id in this workspace, refreshed. undefined for a missing, retired or foreign id. */
 function liveTask(id:unknown,workspace:string):Task|undefined{
  if(typeof id!=='string')return undefined;
  const task=tasks.get(id);
  if(!task||task.workspace!==workspace)return undefined;
  task.lastUsedAt=now();return task;
 }
 /** liveTask, refused with the retirement reason for an id retired in this workspace. */
 const liveTaskOrRetired=(id:unknown,workspace:string)=>{
  const gone=typeof id==='string'&&!tasks.has(id)?retired.get(id):undefined;
  return gone&&gone.workspace===workspace?Effect.fail(refuse(RETIRED_MESSAGE[gone.reason](id as string))):Effect.succeed(liveTask(id,workspace));
 };
 const sweeper=setInterval(sweep,SWEEP_EVERY_MS);sweeper.unref?.();
 const watchers=new Map<string,ReturnType<typeof watchDocsRoot>>();
 const treeWatches=new Map<string,()=>void>();
 // The Codebase entity files of each knowledge root (codebase-docs.ts): reused while unchanged, dropped on each rescan.
 const codebases=createCodebaseIndex();
 const replicaTrees=createReplicaTrees();
 const projectById=(id:string)=>{const project=projects.get(id);return project?Effect.succeed(project):Effect.fail(refuse('Unknown project. Call docs_capabilities for the active workspace first.'));};
 const judgmentEngine=options.judgmentEngine===null?undefined:options.judgmentEngine??defaultJudgmentEngine();
 const judgeDisabled=options.judgeClient===null||(options.judgeClient===undefined&&options.judgmentEngine===null);
 const defaultJudgeKey=!judgeDisabled&&judgmentEnabled(env)&&process.env.NODE_ENV!=='test'?codecaineEnv('OPENAI_API_KEY',env):undefined;
 const judgeClient=judgeDisabled?undefined:options.judgeClient??(defaultJudgeKey?new JudgeClient({adapter:new OpenAIJudgeAdapter({apiKey:defaultJudgeKey})}):undefined);
 const tools=createDocsTools({resolveProject:(id)=>Effect.runPromise(projectById(id)),
 // First-touch documents per task, freed when the task expires. undefined: not captured yet. null: the doc did not exist at first touch.
 taskBaselines:{get:(taskId:string,key:string)=>tasks.get(taskId)?.baselines.get(key),set:(taskId:string,key:string,doc:DocDocument|null)=>{tasks.get(taskId)?.baselines.set(key,doc);}},
 // First-touch Canvas sidecars per task, freed with the task: docs_check marks these boards touched_by_task.
 taskCanvasBaselines:{get:(taskId:string,key:string)=>tasks.get(taskId)?.canvasBaselines.get(key),set:(taskId:string,key:string,board:TaskCanvasBaseline)=>{tasks.get(taskId)?.canvasBaselines.set(key,board);}},
 ...(judgmentEngine?{judgmentEngine}:{}),
 ...(judgeClient?{judgeClient}:{}),
 ...(options.judgeChecks?{judgeChecks:options.judgeChecks}:{}),
 // A page in a Codebase's docs folder: its code links resolve against the replica of the Codebase's repo.
 codeLinks:(docsRoot,pagePath,links)=>checkCodeLinks(codebases,replicaTrees,docsRoot,pagePath,links)});
 /**
  * The discovery cache rule. A workspace's discovery is reused while the files it was read from
  * (members.json and package.json at the workspace, codecaine.docs.json at each folder in
  * Discovery.folders) and those folders themselves (the workspace, each declared and glob-matched folder
  * and its ancestors, each glob's static prefix such as packages/, and each folder that a shorter prefix
  * of a glob with segments after its first wildcard matches) are unchanged, and while the registry, each
  * time it is rewritten, still lists each of its projects unchanged and lists no project under the
  * workspace that it lacks. A new folder under a glob or a manifest added to a matched folder changes a
  * folder's mtime, and an edit to a manifest that enables docs changes the manifest. Each path is signed
  * after the scan, and one whose mtime is 50 ms before the scan's start or later is signed
  * changed-during-scan, so a change the scan may have missed rescans once on the next call. The first page of
  * docs_capabilities always rescans, since a first doc.json inside an existing docs folder changes no signed
  * path. A workspace never seen is scanned on first use, calls that arrive during a scan share
  * it, and concurrent calls that find one stale entry share one rescan. Nothing else scans: one
  * discoverProjects on the knowledge base costs 4 s of CPU, and it used to run on every tool call. A call
  * stats each signed file and folder once, 47 for 20 projects under packages/*.
  */
 const WORKSPACE_MANIFESTS=['members.json','package.json'];
 /** Coarse mtimes round down, so a change just before the scan's start may have been missed. */
 const MTIME_MARGIN_MS=50;
 const memoryBacklinks=new Set<string>();
 /** Project id to the 503 refusal of a project the last scan refused because its root marker is missing or not valid. */
 const closedProjects=new Map<string,string>();
 /** A read-only root keeps its backlinks index in memory (a fenced root keeps a file index it already opened, and opens none while fenced), so a read writes no .index/backlinks.db below it. Checked at discovery and before each backlinks read, since a root can turn read-only later. */
 /** Roots whose in-memory index stands in only while a write fence holds: once the fence goes, the file index takes over again, rebuilt, since the rewrite changed pages behind it. */
 const fenceMemory=new Set<string>();
 const memoryBacklinksIfReadOnly=(docsRoot:string)=>{
  const access=rootAccess(docsRoot,env);
  if(fenceMemory.has(docsRoot)&&access.open&&!access.readOnly){
   fenceMemory.delete(docsRoot);memoryBacklinks.delete(docsRoot);
   primeBacklinksDb(docsRoot,openBacklinksDb(docsRoot).then(async db=>{await rescanAll(docsRoot,db);return db;}));
   return;
  }
  if((!access.open||(access.readOnly&&(access.reason!=='fence'||!hasBacklinksDb(docsRoot))))&&!memoryBacklinks.has(docsRoot)){
   memoryBacklinks.add(docsRoot);if(access.open&&access.reason==='fence')fenceMemory.add(docsRoot);
   primeBacklinksDb(docsRoot,openBacklinksDb(':memory:').then(async db=>{await rescanAll(docsRoot,db);return db;}));
  }
 };
 type CachedDiscovery={discovery:Discovery,signatures:Map<string,string>};
 /** next: the one rescan queued behind a running scan, shared by every rescan that arrives while it waits. */
 type Entry={pending:Promise<CachedDiscovery>,settled?:CachedDiscovery,next?:Promise<Discovery>};
 const discoveries=new Map<string,Entry>();
 /** Each scan's generation. A docs_capabilities cursor names it, so a page set never mixes two scans. A workspace keeps its generation while its ordered projects and warnings stay the same. */
 const generations=new WeakMap<Discovery,number>();let generation=0;
 const listings=new Map<string,{listing:string,generation:number}>();
 /** mtime and size, or missing: a rewrite, an appearance and a removal all change it. A folder's mtime changes when an entry in it is added, removed or renamed. since: an mtime at or after it signs changed-during-scan. */
 const signature=async(file:string,since=Infinity)=>{try{const s=await stat(file);return s.mtimeMs>=since?'changed-during-scan':`${s.mtimeMs}:${s.size}`;}catch{return 'missing';}};
 const projectKey=(p:DocsProject)=>JSON.stringify([p.id,p.root,p.docsRoot,p.products,p.exclude??[]]);
 let registrySignature:string|undefined;
 /** On a registry rewrite, drop every settled discovery the registry no longer lists unchanged, and every one that lacks a project the registry lists under its workspace. The supervisor rewrites it after each docs_capabilities with that scan's projects as reported, so a workspace's own rescan never drops it, and a lasting disagreement costs one rescan per rewrite, never one per call. */
 async function dropDisowned(){
  if(!options.registryFile)return;
  const current=await signature(options.registryFile);
  if(current===registrySignature)return;
  registrySignature=current;
  const listed=new Map<string,string>();
  try{for(const p of (JSON.parse(await readFile(options.registryFile,'utf8')).projects??[]) as DocsProject[])listed.set(p.docsRoot,projectKey(p));}catch{return;}
  for(const [key,entry] of discoveries){
   if(!entry.settled)continue;
   const {workspace,projects:cached}=entry.settled.discovery;const have=new Set(cached.map(p=>p.docsRoot));
   const under=(docsRoot:string)=>{const path=relative(workspace,docsRoot);return path!==''&&!path.startsWith('..')&&!isAbsolute(path);};
   if(!cached.every(p=>listed.get(p.docsRoot)===projectKey(p))||[...listed.keys()].some(docsRoot=>!have.has(docsRoot)&&under(docsRoot)))discoveries.delete(key);
  }
 }
 async function fresh(entry:CachedDiscovery){
  for(const [file,sig] of entry.signatures)if(await signature(file)!==sig)return false;
  return true;
 }
 /** The project roots the registry lists. A registered project whose root holds the workspace, or sits below it, is part of the workspace (discoverProjects). An unreadable registry lists none. */
 async function registeredRoots():Promise<string[]>{
  if(!options.registryFile)return [];
  try{return ((JSON.parse(await readFile(options.registryFile,'utf8')).projects??[]) as DocsProject[]).map(p=>p.root).filter(root=>typeof root==='string');}catch{return [];}
 }
 /** One scan, then its signatures (see the discovery cache rule). */
 async function scan(workspace:string):Promise<CachedDiscovery>{
  const since=Date.now()-MTIME_MARGIN_MS;
  const discovery=await discoverProjects(workspace,{registered:await registeredRoots()});
  // The root marker and the read-only guard (root-marker.ts): a refused root never opens, and a read-only root keeps its backlinks index in memory, so nothing is written below it.
  const markers=new Set([discovery.workspace,...requiredRoots(env)].map(folder=>join(folder,ROOT_MARKER)));
  discovery.projects=discovery.projects.filter(project=>{
   markers.add(join(project.docsRoot,ROOT_MARKER));
   const access=rootAccess(project.docsRoot,env);
   const id=options.projectIds?.get(project.docsRoot)??project.id;
   if(!access.open){discovery.warnings.push(`Refused ${project.name}: ${access.reason}`);closedProjects.set(id,writeRefusal(access,env)?.detail??access.reason);return false;}
   closedProjects.delete(id);
   memoryBacklinksIfReadOnly(project.docsRoot);
   return true;
  });
  for (const project of discovery.projects) project.id = options.projectIds?.get(project.docsRoot) ?? project.id;
  // A rescan reads each knowledge root's Codebase entity files again on its next lookup.
  for (const project of discovery.projects) if (isKnowledgeRoot(project.docsRoot)) codebases.invalidate(project.docsRoot);
  // Every store, watcher and resolver of a docs root honors its project's exclude globs.
  for(const project of discovery.projects)setDocsRootExclude(project.docsRoot,project.exclude);
  // Listed before the watchers open: the loop below yields, and another scan's release pass must see these roots as live.
  workspaces.set(discovery.workspace,new Set(discovery.projects.map(p=>p.id)));
  for(const project of discovery.projects){
   const opens=options.watchFs&&!watchers.has(project.docsRoot);
   if(opens){
    const store=createDocsStore(project.docsRoot,{exclude:project.exclude??[]});
    watchers.set(project.docsRoot,watchDocsRoot(project.docsRoot,event=>store.publishChange(event)));
    treeWatches.set(project.docsRoot,treeIndex.watch(project.docsRoot));
   }
   // A project is served only after its watcher is open.
   projects.set(project.id,project);
   // Opening a recursive watcher is synchronous and took 0.2 s to 6 s a root on 2026-11-26. Yield, so a scan of many roots lets requests through.
   if(opens)await new Promise(resolve=>setImmediate(resolve));
  }
  // A root that no workspace lists any more (a project removed or renamed since its last scan) releases its watcher and its tree index.
  if(options.watchFs){
   const live=new Set<string>();
   for(const ids of workspaces.values())for(const id of ids){const root=projects.get(id)?.docsRoot;if(root)live.add(root);}
   for(const [root,watcher] of watchers)if(!live.has(root)){watcher.close();watchers.delete(root);treeWatches.get(root)?.();treeWatches.delete(root);}
  }
  // A marker that appears, changes or goes away changes the result too.
  const paths=new Set([...markers,...WORKSPACE_MANIFESTS.map(name=>join(discovery.workspace,name)),...discovery.folders.map(folder=>join(folder,'codecaine.docs.json')),...discovery.folders]);
  const signatures=new Map<string,string>();
  for(const path of paths)signatures.set(path,await signature(path,since));
  const listing=JSON.stringify([discovery.projects.map(p=>[p.id,p.name]),discovery.warnings]);const last=listings.get(discovery.workspace);
  const kept=last?.listing===listing?last.generation:++generation;listings.set(discovery.workspace,{listing,generation:kept});generations.set(discovery,kept);
  return {discovery,signatures};
 }
 /**
  * The workspace's discovery: cached under the rule above, scanned on first use, after a change, or when rescan is set (the first docs_capabilities page).
  * The discovery cache stays Promise code: concurrent calls share one in-flight scan through its entry.
  */
 async function discover(workspace:string,rescan=false):Promise<Discovery>{
  const key=resolve(workspace);
  await dropDisowned();
  const current=discoveries.get(key);
  // A rescan that arrives while a scan of this workspace runs queues one scan after it, since the running scan may predate the caller's change. Two parallel scans of one workspace would race to commit its workspace set and its watchers.
  if(rescan&&current&&!current.settled)return current.next??=current.pending.then(()=>{},()=>{}).then(()=>discover(workspace,true));
  const cached=rescan?undefined:current;
  if(cached){
   try{
    if(!cached.settled)return (await cached.pending).discovery;
    if(await fresh(cached.settled))return cached.settled.discovery;
   }catch{/* The failed scan was dropped; scan again. */}
   // Another call found the same entry stale first and replaced it: share its rescan.
   const replaced=discoveries.get(key);
   if(replaced&&replaced!==cached)return (await replaced.pending).discovery;
  }
  const entry:Entry={pending:scan(workspace)};
  discoveries.set(key,entry);
  // A failed scan leaves no entry, so the next call scans again. The rejection reaches the caller unchanged.
  return entry.pending.then(settled=>{entry.settled=settled;return settled.discovery;},error=>{if(discoveries.get(key)===entry)discoveries.delete(key);return Promise.reject(error);});
 }
 const metadataTools=[
  {name:'docs_capabilities',description:'The capabilities index: the project ids and names of the workspace, discovery warnings, versions, the guidance snapshot, the tool order, and each guidance topic with its size and the writes it unlocks. Call first, and use a returned project ID. A page holds at most 4,096 bytes. Pass next_cursor as cursor for the next page. Pass codebase, a Codebase ent_ id, to get the project and the folder of its docs.',inputSchema:schema({workspace:{...string,description:'Absolute active workspace path. Defaults to the connected client workspace.'},cursor:{...string,description:'next_cursor from the previous page.'},codebase:{...string,description:'A Codebase ent_ id. The reply adds codebase: the knowledge base project and the folder that hold its docs. In remote mode the call goes to the central server.'}})},
  {name:'docs_begin',description:'Begin documentation authoring. Pins the current guidance snapshot, returns task_id, snapshot_id, topics_read, and the compact <docs_authoring_guide> inline, and unlocks editing immediately. No background agent starts.',inputSchema:schema({thread_id:{...string,description:'Your T3 thread id, when the harness does not pass T3CODE_THREAD_ID. Binds this server run to that thread in the action log.'},project:{...string,description:'Optional. The project id you will edit. In remote mode the client uses it to pick the server of the task.'}})},
  {name:'docs_guidance',description:'Read maintained guidance one topic at a time. Supply task_id to read the task\'s pinned snapshot. Without topic or component it lists topics and sizes. Topic "style" is optional deep reference since docs_begin returns the compact authoring guide inline. Pass component for one component\'s full reference.',inputSchema:schema({task_id:string,topic:{type:'string',enum:[...GUIDANCE_TOPICS,'standards'],description:'Guidance topic. "standards" lists the per-page standards topics. "all" is the full unsplit text.'},component:string})},
 ];
 function listTools(){return [...metadataTools,...tools.map(({name,description,inputSchema,outputSchema})=>{
  const properties=inputSchema.properties as object;
  const out=outputSchema?{outputSchema}:{};
  if(name==='docs_check')return {name,description:`${description} Include task_id to block on style violations this task introduced.`,inputSchema:{...inputSchema,properties:{...properties,task_id:string}},...out};
  if(name==='docs_component_read')return {name,description:`${description} Include task_id to receive the component's XML micro-card once per task and unlock sequence writes for a sequence block.`,inputSchema:{...inputSchema,properties:{...properties,task_id:string}},...out};
  const mutation=!MUTATION_READS.has(name);
  const sequence=requiredTopics(name).includes('sequence-writing')?' A sequence write also requires reading docs_guidance topic "sequence-writing" or receiving the sequence micro-card (via docs_component_read with task_id, or inline on a first write refusal).':'';
  return {name,description:mutation?`${description} Call docs_begin first and include task_id.${sequence}`:description,inputSchema:mutation?{...inputSchema,properties:{...properties,task_id:string},required:[...(inputSchema.required as string[]??[]),'task_id']}:inputSchema,...out};
 })];}
 /**
  * One page of the capabilities index. Scalar fields repeat on every page. The lists topics, projects and warnings
  * continue across pages in that order, and next_cursor is the offset of the next item, or null on the last page.
  * A page holds at least one item, so paging always ends.
  */
 /**
  * The docs folder of a Codebase, by its ent_ id: the knowledge base project whose Codebase entity file holds the id,
  * and the entity's docs/ folder in it. Several knowledge roots hold the id (the live root and a test copy): the one
  * CODECAINE_DOCS_REQUIRED_ROOTS lists wins. An id that no Codebase entity file holds is refused by name.
  */
 const codebaseDocs=(discovery:Discovery,id:unknown)=>Effect.gen(function*(){
  if(!isEntityId(id))return yield* refuse(`codebase must be a Codebase ent_ id, not ${JSON.stringify(id)}.`);
  const roots=discovery.projects.filter(p=>isKnowledgeRoot(p.docsRoot));
  if(!roots.length)return yield* refuse(`Workspace ${discovery.workspace} has no knowledge base project, so Codebase ${id} cannot be found here. Call docs_capabilities with codebase on the central docs server.`);
  const found=roots.flatMap(project=>{const docs=codebases.lookup(project.docsRoot,id);return docs?[{project,docs}]:[];});
  if(!found.length)return yield* refuse(`${id} is not a Codebase: no Codebase entity file in ${roots.map(p=>p.id).join(', ')} holds it.`);
  const required=new Set(requiredRoots(env));
  const listed=found.filter(f=>required.has(realOrResolved(f.project.docsRoot)));
  const pick=listed.length===1?listed[0]:found.length===1?found[0]:undefined;
  if(!pick)return yield* refuse(`Codebase ${id} is in ${found.length} knowledge base projects (${found.map(f=>f.project.id).join(', ')}), and CODECAINE_DOCS_REQUIRED_ROOTS names none of them alone.`);
  const {project,docs}=pick;
  return {id:docs.id,title:docs.title,project:project.id,folder:docs.docsFolder,exists:existsSync(join(project.docsRoot,docs.docsFolder)),
   repo:{path:docs.repoPath,default_branch:docs.defaultBranch,url:docs.repoUrl},
   // A git-owned Codebase: its docs still live in the repo until they move.
   ...(docs.docsRoot&&docs.repoPath?{repo_docs:`${docs.repoPath}/${docs.docsRoot}`,note:'The docs of this Codebase still live in its repo (repo_docs). Edit them there until they move to folder.'}:{})};
 });
 const capabilities=Effect.fn('docs.service.capabilities')(function*(discovery:Discovery,cursor:unknown,codebase?:Record<string,unknown>){
  const snapshot=yield* loadGuidanceEffect();const listed=listTools();
  const writes=listed.map(t=>t.name).filter(name=>!MUTATION_READS.has(name)&&!metadataTools.some(t=>t.name===name));
  const items:(readonly ['topics'|'projects'|'warnings',unknown])[]=[
   ...guidanceTopics(snapshot).map(t=>['topics',{id:t.topic,title:t.title,bytes:Buffer.byteLength(t.text),required_for:writes.filter(w=>requiredTopics(w).includes(t.topic))}] as const),
   ...discovery.projects.map(p=>['projects',{id:p.id,name:p.name}] as const),
   ...discovery.warnings.map(w=>['warnings',w] as const),
  ];
  const gen=generations.get(discovery)??0;const parsed=typeof cursor==='string'?/^(\d+):(\d+)$/.exec(cursor):null;
  if(parsed&&Number(parsed[1])!==gen)return yield* refuse('The project list changed. Call docs_capabilities without a cursor for the first page.');
  const offset=cursor===undefined?0:parsed?Number(parsed[2]):-1;
  if(offset<0||offset>=items.length)return yield* refuse('Unknown cursor. Call docs_capabilities without a cursor for the first page.');
  const page=(end:number,next_cursor:string|null)=>{
   const pick=(list:string)=>items.slice(offset,end).filter(([name])=>name===list).map(([,value])=>value);
   return {ok:true,...(codebase?{codebase}:{}),protocol_version:'1',server_version:manifest.version,tool_contract_hash:`sha256:${createHash('sha256').update(JSON.stringify(listed)).digest('hex')}`,guidance_snapshot:snapshot.snapshotId,scope:{workspace:discovery.workspace},guidance_tool:CAPABILITIES.guidance_tool,entry_tool:CAPABILITIES.entry_tool,completion_tools:CAPABILITIES.completion_tools,operations:CAPABILITIES.operations,topics:pick('topics'),discovery_tools:CAPABILITIES.discovery_tools,projects:pick('projects'),warnings:pick('warnings'),next_cursor};
  };
  // Measure with the widest cursor, so the page still fits once next_cursor is set.
  const fits=(end:number)=>Buffer.byteLength(JSON.stringify(page(end,`${gen}:${items.length}`)))+CALL_ID_BYTES<=CAPABILITIES_PAGE_BYTES;
  let end=offset+1;while(end<items.length&&fits(end+1))end++;
  return page(end,end<items.length?`${gen}:${end}`:null);
 });
 /** One tool call inside its own timing context, then one call-timings line for it. */
 function call(workspace:string,name:string,args:Record<string,unknown>={}):Promise<DocsToolResult>{
  const started=performance.now();
  return runWithCallTiming(randomUUID(),timing=>{
   let result:DocsToolResult|undefined;
   const record=Effect.tryPromise(()=>recordCallTiming({ts:new Date().toISOString(),tool:name,call_id:timing.callId,total_ms:round(performance.now()-started),store_lock_wait_ms:round(timing.storeLockWaitMs),jev_span_ms:round(timing.jevSpanMs),ok:result!==undefined&&result.isError!==true},env)).pipe(Effect.ignore);
   return Effect.runPromise(dispatch(workspace,name,args).pipe(
    Effect.tap(done=>Effect.sync(()=>{result=done;})),
    Effect.map(done=>named(done,timing.callId)),
    Effect.ensuring(record),
   ));
  });
 }
 /** The implementation of this checkout changed since the service started. A managed runtime never checks it. */
 const implementationChanged=Effect.suspend(()=>options.managed?Effect.succeed(false):attempt(async()=>await startupFingerprint!==await implementationFingerprint()));
 /** One tool call. Every refusal and failure is a reply with isError, so it never fails. */
 const dispatch=Effect.fn('docs.service.dispatch')(function*(workspace:string,name:string,args:Record<string,unknown>={}){
  // The task this call resolved, pinned against expiry until the call returns.
  let pinned:Task|undefined;
  const pin=(task:Task|undefined)=>{if(task){task.inFlight++;pinned=task;}return task;};
  return yield* Effect.gen(function*(){
   sweep();
   // Layout lints measure text with the exact HarfBuzz backend; hosts start it at launch, and this waits for it.
   yield* attempt(()=>textMeasureReady());
   // The first docs_capabilities page rescans. A later page keeps the scan of its first page, so one page set stays consistent.
   const discovery=yield* attempt(()=>discover(name==='docs_capabilities' && typeof args.workspace==='string'?args.workspace:workspace,name==='docs_capabilities'&&args.cursor===undefined));
   if(name==='docs_capabilities')return reply(yield* capabilities(discovery,args.cursor,args.codebase===undefined?undefined:yield* codebaseDocs(discovery,args.codebase)));
   if(name==='docs_begin'){
    if(yield* implementationChanged)return yield* refuse('Implementation changed. Stop and restart the Docs service before beginning a new task.');
    const occupiedSlots=tasks.size+pendingTaskStarts;
    if(occupiedSlots>=maxTasks){
     const t0=now();const idlest=Math.max(0,...[...tasks.values()].map(t=>t.inFlight>0?0:t0-t.lastUsedAt));
     return yield* refuse(`Too many open authoring activities (${occupiedSlots}). The longest-idle one has been idle ${idlest<MINUTE?'under a minute':span(Math.floor(idlest/MINUTE)*MINUTE)}; tasks expire after ${span(idleMs)} without a docs call.`);
    }
    // Reserve a slot before guidance loads. Only fully initialized tasks enter the live map.
    pendingTaskStarts++;
    return yield* Effect.gen(function*(){
     const guidance=yield* loadGuidanceEffect();
     const id=randomUUID();const t0=now();
     const snapshot=internSnapshot(guidance);
     tasks.set(id,{workspace:discovery.workspace,snapshot,createdAt:t0,lastUsedAt:t0,inFlight:0,topicsRead:new Set(),cardsDelivered:new Set(['core']),baselines:new Map(),canvasBaselines:new Map()});
     return reply({ok:true,task_id:id,snapshot_id:snapshot.snapshotId,topics_read:[],authoring_guide:renderCoreAuthoringGuideXml()});
    }).pipe(Effect.ensuring(Effect.sync(()=>{pendingTaskStarts--;})));
   }
   if(name==='docs_guidance'){
    const task=pin(yield* liveTaskOrRetired(args.task_id,discovery.workspace));
    if(args.task_id && !task)return yield* refuse('Unknown task for this workspace.');
    if(args.topic!==undefined&&args.component!==undefined)return yield* refuse('Pass topic or component, not both.');
    const snapshot=task?.snapshot??(yield* loadGuidanceEffect());
    if(typeof args.component==='string'){
     const component=snapshot.components.find((c:any)=>c.name===args.component||c.ownedTypes?.includes(args.component));
     if(!component)return yield* refuse(`Unknown component ${args.component}`);
     const reference=reply({ok:true,snapshot_id:snapshot.snapshotId,component,reference:servedText(snapshot.componentReferences[component.name]!)});
     return withMicroCard(reference,task,args.component);
    }
    const topics=guidanceTopics(snapshot);
    if(args.topic===undefined)return reply({ok:true,snapshot_id:snapshot.snapshotId,topics:topicIndex(topics),next:GUIDANCE_INDEX_NEXT});
    if(args.topic==='standards')return reply({ok:true,snapshot_id:snapshot.snapshotId,topic:'standards',topics:topicIndex(topics.filter(t=>t.topic.startsWith('standards-'))),next:'The standards are split by page. Read the topics you need.'});
    const topic=topics.find(t=>t.topic===args.topic);if(!topic)return yield* refuse(`Unknown topic ${String(args.topic)}. Call docs_guidance without a topic for the index.`);
    task?.topicsRead.add(topic.topic);
    return reply({ok:true,snapshot_id:snapshot.snapshotId,topic:topic.topic,covers:topic.covers,chars:topic.text.length,guidance:topic.text,...(topic.topic==='all'?{components:snapshot.components,sources:snapshot.sources.map(({path,sha256})=>({path,sha256}))}:{})});
   }
   const tool=tools.find(t=>t.name===name);if(!tool)return yield* refuse(`Unknown tool ${name}`);
   const project=args.project;
   // A write to a project whose root marker went away or changed answers 503, not "not in this workspace".
   const closed=typeof project==='string'&&!MUTATION_READS.has(name)?closedProjects.get(project):undefined;
   if(closed&&typeof project==='string'&&!workspaces.get(discovery.workspace)?.has(project))return reply({ok:false,status:503,detail:closed},true);
   if(typeof project!=='string'||!workspaces.get(discovery.workspace)?.has(project))return yield* refuse('Project is not in this workspace. Call docs_capabilities and use a returned project ID.');
   const {task_id,...toolArgs}=args;
   const taskId=typeof task_id==='string'?task_id:'';
   const docsRoot=projects.get(project)?.docsRoot;
   if(!MUTATION_READS.has(name)){
    const refused=docsRoot===undefined?null:writeRefusal(rootAccess(docsRoot,env),env);
    if(refused)return reply({ok:false,...refused},true);
    const task=pin(yield* liveTaskOrRetired(task_id,discovery.workspace));
    if(!task)return yield* refuse(task_id===undefined?'Call docs_begin in this workspace before editing, then include task_id.':'Unknown or ended task_id for this workspace. Call docs_begin in this workspace before editing and use its task_id.');
    if(yield* implementationChanged)return yield* refuse('Implementation changed during this task. Restart the Docs service and begin a new task before further edits.');
    const unread=requiredTopics(name,toolArgs).find(topic=>!hasRead(task,topic));
    if(unread==='sequence-writing'){
     task.topicsRead.add('sequence-writing');
     task.cardsDelivered.add('sequence');
     return yield* refuse(`${SEQUENCE_WRITING_REFUSAL}\n\n${microCardFor('sequence')!}`);
    }
    if(unread)return yield* refuse(GATE_REFUSALS[unread]??SEQUENCE_WRITING_REFUSAL);
    const executed=yield* attempt(()=>tool.execute(toolArgs,{taskId}));
    // The batch tool is the preferred full-page write. Deliver each new block's
    // card once in insertion order, after the envelope and any inline renders.
    if(name==='docs_apply_ops'&&Array.isArray(toolArgs.ops)){
     let result=executed;
     for(const op of toolArgs.ops){
      if(op?.type==='insertBlock'&&typeof op.blockType==='string')result=withMicroCard(result,task,op.blockType);
     }
     return result;
    }
    const cardName=name==='docs_insert'&&typeof toolArgs.type==='string'?toolArgs.type
      :name==='docs_component_create'&&typeof toolArgs.component==='string'?toolArgs.component
      :undefined;
    return withMicroCard(executed,task,cardName);
   }
   // docs_check with task_id blocks on style violations this task introduced.
   if(name==='docs_check'&&task_id!==undefined){
    if(!pin(yield* liveTaskOrRetired(task_id,discovery.workspace)))return yield* refuse('Unknown task for this workspace.');
    return yield* attempt(()=>tool.execute(toolArgs,{taskId}));
   }
   // docs_component_read with optional task_id pushes that component's XML micro-card once per task.
   if(name==='docs_component_read'&&task_id!==undefined){
    const task=pin(yield* liveTaskOrRetired(task_id,discovery.workspace));
    const readRes=yield* attempt(()=>tool.execute(toolArgs));
    const kind=typeof readRes.structuredContent?.type==='string'?readRes.structuredContent.type:undefined;
    return withMicroCard(readRes,task,kind);
   }
   if(name==='docs_backlinks'&&docsRoot!==undefined)memoryBacklinksIfReadOnly(docsRoot);
   return yield* attempt(()=>tool.execute(toolArgs));
  }).pipe(
   Effect.catchCause(cause=>Effect.succeed(reply({ok:false,detail:messageOf(Cause.squash(cause))},true))),
   Effect.ensuring(Effect.sync(()=>{if(pinned){pinned.inFlight--;pinned.lastUsedAt=now();}})),
  );
 });
 /** Live tasks after a sweep, and ms since the most recent call naming one (0 while one is in a call; null with no tasks). */
 function stats(){
  sweep();const t0=now();
  const newestTaskUseMs=tasks.size?Math.min(...[...tasks.values()].map(t=>t.inFlight>0?0:t0-t.lastUsedAt)):null;
  return {projects:projects.size,workspaces:workspaces.size,discoveries:discoveries.size,tasks:tasks.size,newestTaskUseMs,textMeasure:textMeasureBackend(),drafts:[...projects.values()].reduce((count,p)=>count+createDocsStore(p.docsRoot).locks.activeCount(),0)};
 }
 async function uiRequest(projectId:string,request:Request){
  const project=projects.get(projectId);
  if(!project){
   // A write to a project whose root marker went away or changed answers 503, as a tool write does.
   const closed=['GET','HEAD','OPTIONS'].includes(request.method)?undefined:closedProjects.get(projectId);
   return closed?Response.json({error:closed,detail:closed},{status:503}):Response.json({error:'Unknown project. Discover it first.'},{status:404});
  }
  // Under the read-only guard only GET, HEAD and an OPTIONS preflight pass. The one POST read, export-pdf, is answered before this by the managed runtime.
  if(new URL(request.url).pathname.endsWith('/api/backlinks'))memoryBacklinksIfReadOnly(project.docsRoot);
  if(!['GET','HEAD','OPTIONS'].includes(request.method)){const refused=writeRefusal(rootAccess(project.docsRoot,env),env);if(refused)return Response.json({error:refused.detail,detail:refused.detail},{status:refused.status});}
  // An agent upload (asset-upload.ts) carries its task in a header and its bytes as the raw body. A Docs Workbench upload is multipart with no task, and passes as before.
  const upload=assetUploadKind(request);
  if(upload&&(request.headers.has(TASK_ID_HEADER)||!/^multipart\/form-data/i.test(request.headers.get('content-type')??'')))return agentAssetUpload(projectId,project,request,upload);
  let app=routes.get(projectId);if(!app){app=createDocsRoutes(createDocsStore(project.docsRoot,{exclude:project.exclude??[]}),{...(options.globalThemesRoot===undefined?{}:{globalThemesRoot:options.globalThemesRoot}),...(options.codeThemesRoot===undefined?{}:{codeThemesRoot:options.codeThemesRoot})});app.compile();routes.set(projectId,app);}
  const url=new URL(request.url);url.pathname=url.pathname.replace(`/projects/${projectId}`,'');
  return app.handle(new Request(url,request));
 }
 /**
  * One agent asset upload. It takes the gates of a docs_asset_upload call: a live task_id whose workspace holds the project,
  * an unchanged implementation, and each guidance topic the write needs read in the task. Then it streams the body to disk.
  */
 async function agentAssetUpload(projectId:string,project:DocsProject,request:Request,kind:'asset'|'video'){
  const refuse=(detail:string,status=400)=>Response.json({ok:false,detail},{status});
  sweep();
  const taskId=request.headers.get(TASK_ID_HEADER)?.trim()||undefined;
  if(!taskId)return refuse('Call docs_begin in this workspace before editing, then include task_id.');
  const unknown='Unknown or ended task_id for this workspace. Call docs_begin in this workspace before editing and use its task_id.';
  const held=tasks.get(taskId);
  if(!held){const gone=retired.get(taskId);return refuse(gone?RETIRED_MESSAGE[gone.reason](taskId):unknown);}
  if(!workspaces.get(held.workspace)?.has(projectId))return refuse(unknown);
  const task=liveTask(taskId,held.workspace)!;
  task.inFlight++;
  try{
   if(!options.managed && await startupFingerprint!==await implementationFingerprint())return refuse('Implementation changed during this task. Restart the Docs service and begin a new task before further edits.');
   const unread=requiredTopics('docs_asset_upload').find(topic=>!hasRead(task,topic));
   if(unread)return refuse(GATE_REFUSALS[unread]!);
   const input=assetUploadRequest(request);
   if(!input.ok)return refuse(input.detail);
   const store=createDocsStore(project.docsRoot,{exclude:project.exclude??[]});
   const result=kind==='video'?await store.uploadVideoAsset(input.value):await store.uploadAsset(input.value);
   return result.ok?Response.json(result.response,{status:201}):Response.json({ok:false,detail:result.detail},{status:result.status});
  }finally{task.inFlight--;task.lastUsedAt=now();}
 }
 return {discover,listTools,call,uiRequest,globalThemesRoot:options.globalThemesRoot,project:(id:string)=>projects.get(id),stats,close:()=>{clearInterval(sweeper);for(const watcher of watchers.values())watcher.close();watchers.clear();for(const unwatch of treeWatches.values())unwatch();treeWatches.clear();}};
}
