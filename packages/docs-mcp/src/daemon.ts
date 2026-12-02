import { randomBytes } from 'node:crypto';
import { createRpcRecorder, serveRpc } from './action-record';
import { createInteractionService } from './service';
import { textMeasureReady } from '@codecaine-ai/docs-server';
import { PACKAGE_ROOT, writeDaemonState, implementationFingerprint, stateDirectory } from './lifecycle';
import { join } from 'node:path';
import { exitOnRootMarkerProblems } from './root-marker';
import { unlink, mkdir, open, readFile } from 'node:fs/promises';

// TODO(port:A-FN): runDaemon: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
export async function runDaemon(){
 // The root marker start check runs before the lock and every file write (root-marker.ts).
 exitOnRootMarkerProblems();
 await mkdir(stateDirectory(),{recursive:true,mode:0o700});
 const lockPath=join(stateDirectory(),'daemon.lock');
 let lock: Awaited<ReturnType<typeof open>>;
 try{lock=await open(lockPath,'wx',0o600);}catch(error:any){
  if(error.code!=='EEXIST')throw error;
  const owner=Number(await readFile(lockPath,'utf8').catch(()=>''));
  if(!owner)throw new Error('Docs service is starting; retry shortly.');
  let live=true;try{process.kill(owner,0);}catch(e:any){if(e.code==='ESRCH')live=false;}
  if(live)throw new Error('A Docs service already owns this state directory. Use start or mcp to connect.');
  await unlink(lockPath);lock=await open(lockPath,'wx',0o600);
 }
 await lock.writeFile(String(process.pid));
 // Layout lints measure with text-measure's exact HarfBuzz backend: load it before serving (health reports it as textMeasure).
 await textMeasureReady();
 const service=createInteractionService({globalThemesRoot:process.env.CODECAINE_DOCS_GLOBAL_THEMES||join(stateDirectory(),'themes'),codeThemesRoot:process.env.CODECAINE_DOCS_CODE_THEMES||join(stateDirectory(),'code-themes')});const token=randomBytes(32).toString('hex');const fingerprint=await implementationFingerprint();
 const startedAt=new Date().toISOString();const record=createRpcRecorder();
 // TODO(port:A-CALLBACK): fetch: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
 const server=Bun.serve({hostname:'127.0.0.1',port:0,idleTimeout:120,async fetch(request){
  const url=new URL(request.url);
  if(url.hostname!=='127.0.0.1' || (request.headers.get('origin') && request.headers.get('origin')!==url.origin))return new Response('Forbidden origin',{status:403});
  if(request.headers.get('authorization')!==`Bearer ${token}`)return new Response('Unauthorized',{status:401});
  try{
   if(url.pathname==='/health')return Response.json({service:'codecaine-docs',pid:process.pid,startedAt,packageRoot:PACKAGE_ROOT,fingerprint,...service.stats()});
   if(url.pathname==='/shutdown'&&request.method==='POST'){setTimeout(()=>{void shutdown();},100);return Response.json({stopped:true});}
   if(url.pathname==='/tools')return Response.json({tools:service.listTools()});
   if(url.pathname==='/rpc'&&request.method==='POST'){
    const body=await request.json() as any;if(typeof body.workspace!=='string'||typeof body.name!=='string')return Response.json({error:'workspace and name required'},{status:400});
    return Response.json(await serveRpc(service,record,body));
   }
   const match=url.pathname.match(/^\/projects\/([^/]+)\/api(?:\/|$)/);
   if(match)return service.uiRequest(match[1]!,request);
   return new Response('Not found',{status:404});
  }catch(error){return Response.json({error:error instanceof Error?error.message:String(error)},{status:500});}
 }});
 await writeDaemonState({url:`http://127.0.0.1:${server.port}`,token,pid:process.pid,packageRoot:PACKAGE_ROOT,startedAt});
 console.error(`Docs System service listening at http://127.0.0.1:${server.port}`);
 // TODO(port:A-CALLBACK): shutdown: it uses `server` where the rule cannot yield an Effect, and a runner must not run inside an Effect
 async function shutdown(){server.stop(true);await unlink(join(stateDirectory(),'daemon.json')).catch(()=>{});await lock.close();await unlink(lockPath).catch(()=>{});process.exit(0);}
 process.on('SIGTERM',()=>void shutdown());process.on('SIGINT',()=>void shutdown());
 return server;
}
