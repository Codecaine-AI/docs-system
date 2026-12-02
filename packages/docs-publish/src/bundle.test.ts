import {test,expect,afterAll} from 'bun:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bundleConfig} from './bundle';
const out=mkdtempSync(join(tmpdir(),'docs-publish-bundle-'));
afterAll(()=>rmSync(out,{recursive:true,force:true}));
// The embeds are Effect UI (canvas's CanvasViewer, sequence's SequenceDiagram): the published viewers ship no React.
test('the diagram viewer bundle carries the canvas viewer and no React',async()=>{
 const result=await Bun.build({...bundleConfig('viewers.ts','browser',out),minify:false});
 expect(result.success).toBe(true);
 const texts=await Promise.all(result.outputs.map((o)=>o.text()));
 expect(texts.some((text)=>text.includes('interactive-canvas-shell'))).toBe(true);
 expect(texts.filter((text)=>/^\/\/ .*\/react(-dom)?\/cjs\//m.test(text))).toEqual([]);
},60000);
