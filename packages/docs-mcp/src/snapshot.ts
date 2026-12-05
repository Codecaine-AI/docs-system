import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { Data, Effect } from 'effect';
import { PACKAGE_ROOT } from './lifecycle';
import { loadGuidance } from './guidance';

const docsRoot=resolve(PACKAGE_ROOT,'../..');
const coreRoot=resolve(PACKAGE_ROOT,'../../..');
const packagePaths=['docs-system/packages/docs-mcp','docs-system/packages/docs-model','docs-system/packages/docs-server','docs-system/packages/docs-index','docs-system/packages/docs-workbench','canvas/packages/canvas','sequence/packages/sequence','annotations'];
const LINKED_MEMBERS:Record<string,string>={'canvas/packages/canvas':'canvas','sequence/packages/sequence':'sequence','annotations':'annotations'};

function resolvePackageRoot(path:string):string{
 if(path.startsWith('docs-system/'))return join(docsRoot,path.slice('docs-system/'.length));
 const direct=join(coreRoot,path);
 if(existsSync(join(direct,'package.json')))return direct;
 const member=LINKED_MEMBERS[path];
 if(member){
  const linked=join(docsRoot,'node_modules','@codecaine-ai',member);
  if(existsSync(linked))return realpathSync(linked);
 }
 return direct;
}

/** A runtime file, a guidance source or git could not be read. */
class SnapshotReadFailed extends Data.TaggedError('SnapshotReadFailed')<{ readonly message: string }> {}
const attempt=<A>(run:()=>Promise<A>)=>Effect.tryPromise({try:run,catch:(cause)=>new SnapshotReadFailed({message:cause instanceof Error?cause.message:String(cause)})});

/** git's trimmed output, or null when it exits non-zero. */
const git=(root:string,args:string[])=>Effect.gen(function*(){
 const run=Bun.spawn(['git','-C',root,...args],{stdout:'pipe',stderr:'pipe'});
 const text=yield* attempt(()=>new Response(run.stdout).text());
 return (yield* attempt(()=>run.exited))===0?text.trim():null;
});

const runtimePackage=(path:string)=>Effect.gen(function*(){
 const root=resolvePackageRoot(path);const manifest=JSON.parse(yield* attempt(()=>readFile(join(root,'package.json'),'utf8')));
 const hash=createHash('sha256');hash.update(yield* attempt(()=>readFile(join(root,'package.json'))));
 const sources=[...new Bun.Glob('src/**/*.{ts,tsx,json}').scanSync({cwd:root,onlyFiles:true})].filter(f=>!f.includes('__tests__')&&!f.includes('__fixtures__')&&!f.endsWith('.test.ts')&&!f.endsWith('.test.tsx')).sort();
 for(const file of sources)hash.update(file).update(yield* attempt(()=>readFile(join(root,file))));
 return {name:manifest.name,version:manifest.version,path,sourceHash:hash.digest('hex'),dependencies:manifest.dependencies??{}};
});
/** Each runtime package with the hash of its manifest and sources. */
const runtimePackages=Effect.forEach(packagePaths,runtimePackage,{concurrency:'unbounded'});

/** Promise facade: the hash of every runtime package. */
export const runtimeHash=()=>Effect.runPromise(runtimePackages.pipe(Effect.map(packages=>createHash('sha256').update(JSON.stringify(packages)).digest('hex'))));

/** Promise facade: the development snapshot of this checkout, its sibling repos and the guidance it serves. */
export const createDevelopmentSnapshot=(toolContract?:unknown)=>Effect.runPromise(Effect.gen(function*(){
 const guidance=yield* attempt(()=>loadGuidance());const packages=yield* runtimePackages;
 const repositories=yield* Effect.forEach(['docs-system','canvas','sequence','annotations','agent-kernel','prompt-kit'],name=>Effect.gen(function*(){
  return {name,commit:yield* git(join(coreRoot,name),['rev-parse','HEAD']),dirty:!!(yield* git(join(coreRoot,name),['status','--porcelain','--untracked-files=normal']))};
 }),{concurrency:'unbounded'});
 const body={schemaVersion:1,kind:'local-development',packages,repositories,guidanceSnapshot:guidance.snapshotId,guidanceSources:guidance.sources,toolContractHash:toolContract?createHash('sha256').update(JSON.stringify(toolContract)).digest('hex'):null,clients:['codex','claude','pi']};
 return {...body,snapshotId:createHash('sha256').update(JSON.stringify(body)).digest('hex'),createdAt:new Date().toISOString()};
}));
