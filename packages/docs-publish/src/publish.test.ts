import {test,expect,afterAll} from 'bun:test';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishCollection,confinedFile,docsThemeHead} from './publish';
import {DOC_SURFACE_TYPOGRAPHY_CLASSES} from '../../docs-viewer/src/render/block-classes';
import {search} from './search';
const root=mkdtempSync(join(tmpdir(),'docs-publish-'));
afterAll(()=>rmSync(root,{recursive:true,force:true}));
const post={path:'post',slug:'post',date:'2026-09-12',description:'Public description',tags:['project']};
mkdirSync(join(root,'post'));
function fixture(block:any={id:'body',type:'paragraph',props:{},text:[{insert:'The snake loads after the logo.'}],children:[]}) {
 writeFileSync(join(root,'post/doc.json'),JSON.stringify({schemaVersion:1,id:'test',title:'Snake Loading',root:'root',blocks:{root:{id:'root',type:'paragraph',props:{privateNote:'secret'},children:['body']},body:block}}));
}
test('real renderer emits article HTML and only public search entries',()=>{
 fixture(); const r=publishCollection({root,posts:[post,{...post,path:'absent',slug:'draft',draft:true}],basePath:'/project/docs/'});
 expect(r.posts[0]!.html).toContain('The snake loads after the logo.</p>');expect(r.posts[0]!.url).toBe('/project/docs/post/');expect(r.searchIndex).toHaveLength(1);expect(r.searchIndex[0]!.text).not.toContain('secret');
});
test.each([false, true])('publishes visual content without rewriting the source (legacy=%s)', legacy => {
 const cases = [
  {type:'html', props:{html:'<b>Example drawing</b>', ...(legacy ? {title:'Original name',caption:'Original note'} : {})}, content:'Example drawing'},
  {type:'video', props:{url:'https://vimeo.com/76979871',caption:'Watch this clip', ...(legacy ? {title:'Original name'} : {})}, content:'Watch this clip'},
 ];
 for (const {type,props,content} of cases) {
  fixture({id:'body',type,props,children:[]});
  const source=join(root,'post/doc.json');
  const before=readFileSync(source,'utf8');
  const {html,text}=publishCollection({root,posts:[post]}).posts[0]!;
  expect(html).toContain(content);
  const article = new DOMParser().parseFromString(html, 'text/html').body;
  expect(article.textContent?.includes('Original name')).toBe(legacy);
  expect(article.textContent?.includes('Original note')).toBe(legacy && type === 'html');
  expect(article.textContent).not.toContain('HTML diagram');
  if (type === 'html') {
   expect(article.textContent).not.toContain('sandbox');
   expect(article.querySelector('iframe')?.hasAttribute('sandbox')).toBe(true);
  } else {
   expect(article.querySelector('iframe')).toBeNull();
   expect(article.querySelector('a')?.getAttribute('href')).toBe('https://vimeo.com/76979871');
  }
  expect(text).toContain(content);
  expect(readFileSync(source,'utf8')).toBe(before);
 }
});
test('a saved HTML diagram title remains visible even when it matches the old default', () => {
 fixture({id:'body',type:'html',props:{html:'<b>Drawing</b>',title:'HTML diagram'},children:[]});
 const {html}=publishCollection({root,posts:[post]}).posts[0]!;
 const article=new DOMParser().parseFromString(html,'text/html').body;
 expect(article.textContent?.match(/HTML diagram/g)).toHaveLength(1);
});
test.each(['quote','decision'])('a retired %s block publishes with its text',(type)=>{
 fixture({id:'body',type,props:{},text:[{insert:'Kept words.'}],children:[]});
 const {html}=publishCollection({root,posts:[post]}).posts[0]!;
 expect(html).toContain('Kept words.');expect(html).not.toContain('Unknown block type');
});
test('bad dates, duplicate slugs, bad tags and invalid base paths fail',()=>{
 for (const bad of [{date:'2026-02-30'},{slug:'../escape'},{tags:['Bad Tag']}]) expect(()=>publishCollection({root,posts:[{...post,...bad}]})).toThrow();
 expect(()=>publishCollection({root,posts:[post,post]})).toThrow('Duplicate');expect(()=>publishCollection({root,posts:[],basePath:'//evil/'})).toThrow();
});
test('reject escaping paths and symlinks before reading assets',()=>{
 symlinkSync('/etc/passwd',join(root,'outside'));
 for(const path of ['../outside','/etc/passwd','outside','post/%2e%2e/key'])expect(()=>confinedFile(root,path)).toThrow();
});
test('Studio-only references cannot be published',()=>{
 fixture({id:'body',type:'canvas',props:{canvasId:'local-studio'},children:[]});expect(()=>publishCollection({root,posts:[post]})).toThrow('portable sidecar');
});
test('search preserves result order, scores, and match counts across query forms', () => {
 const entries = [
  { url: '/notes/', title: 'Notes', description: 'Cafe', tags: ['notes'], text: 'loading' },
  { url: '/z/', title: 'Café loading 東京', description: '', tags: ['project'], text: 'cafe' },
  { url: '/a/', title: 'Café loading 東京', description: '', tags: ['project'], text: '' },
  { url: '/body/', title: 'Sketch', description: '', tags: ['project'], text: 'cafe' },
 ];
 const cases = [
  { query: '', tag: '', expected: [['/notes/', 0, 0], ['/z/', 0, 0], ['/a/', 0, 0], ['/body/', 0, 0]] },
  { query: 'what was that thing about?!', tag: 'project', expected: [['/z/', 0, 0], ['/a/', 0, 0], ['/body/', 0, 0]] },
  { query: 'CAFÉ', tag: '', expected: [['/z/', 24, 1], ['/a/', 24, 1], ['/notes/', 9, 1], ['/body/', 3, 1]] },
  { query: '東京', tag: '', expected: [['/z/', 24, 1], ['/a/', 24, 1]] },
  { query: 'what was that thing about caf', tag: '', expected: [['/z/', 16, 1], ['/a/', 16, 1], ['/notes/', 6, 1], ['/body/', 2, 1]] },
  { query: 'loabing', tag: '', expected: [['/z/', 8, 1], ['/a/', 8, 1], ['/notes/', 1, 1]] },
  { query: 'café loading cafe', tag: '', expected: [['/z/', 48, 2], ['/a/', 48, 2], ['/notes/', 12, 2]] },
  { query: 'cafe loading', tag: 'notes', expected: [['/notes/', 12, 2]] },
  { query: 'project', tag: '', expected: [['/z/', 18, 1], ['/a/', 18, 1], ['/body/', 18, 1]] },
  { query: 'missing', tag: '', expected: [] },
 ];
 for (const { query, tag, expected } of cases) {
  const results = search(entries, query, tag).map(({ url, score, matched }) => [url, score, matched]);
  expect(results, JSON.stringify({ query, tag })).toEqual(expected);
 }
});

test('search requires at most the first twenty distinct terms', () => {
 const text = Array.from({ length: 20 }, (_, index) => `term${index}`).join(' ');
 const entry = { url: '/terms/', title: '', description: '', tags: [], text };
 expect(search([entry], `term0 ${text} missing`)).toEqual([{ ...entry, score: 60, matched: 20 }]);
});

test('diagrams publish as fitted images without a source-download placeholder',()=>{
 writeFileSync(join(root,'post/canvas.json'),JSON.stringify({schemaVersion:1,id:'canvas',mode:'diagram',objects:[{id:'box',type:'rectangle',text:'Public diagram',geometry:{x:10,y:10,width:180,height:80}}],connections:[]}));
 fixture({id:'body',type:'canvas',props:{src:'./canvas.json',title:'Public diagram'},children:[]});
 const result=publishCollection({root,posts:[post]});
 expect(result.posts[0]!.html).toContain('docs-diagram-preview');
 const figure=new DOMParser().parseFromString(result.posts[0]!.html,'text/html').querySelector('figure[data-docs-diagram="canvas"]')!;
 const link=figure.querySelector('a')!;
 expect(figure.querySelector('figcaption')).toBeNull();
 expect(link.getAttribute('aria-label')).toBe('Enlarge Public diagram');
 expect(link.getAttribute('href')).toBe(link.querySelector('img')!.getAttribute('src'));
 expect(link.querySelector('.docs-diagram-expand[aria-hidden] svg')).toBeTruthy();
 expect(result.posts[0]!.html).toContain('<img');
 expect(result.posts[0]!.html).not.toContain('Download diagram source');
 expect([...result.files.keys()]).toHaveLength(2);
 expect([...result.files.keys()][0]).toEndWith('.svg');
 expect(new TextDecoder().decode([...result.files.values()][0])).toContain('Public diagram');
 // The <img> SVG cannot load page fonts: it carries the measured faces it paints.
 const svg=new TextDecoder().decode([...result.files.values()][0]);
 expect(svg).toMatch(/<style>@font-face\{font-family:"Inter";font-style:normal;font-weight:400;src:url\(data:font\/woff2;base64,/);
});

test('a canvas view keeps its section label in the drawing and crops away other sections',()=>{
 const sidecar=readFileSync(new URL('../../../e2e/fixtures/corpus/40-embeds/assets/canvases/interaction-surfaces.canvas.json',import.meta.url),'utf8');
 writeFileSync(join(root,'post/canvas.json'),sidecar);
 fixture({id:'body',type:'canvas',props:{src:'./canvas.json',view:'human-surface'},children:[]});
 const result=publishCollection({root,posts:[post]});
 const figure=new DOMParser().parseFromString(result.posts[0]!.html,'text/html').querySelector('figure[data-docs-diagram="canvas"]')!;
 const link=figure.querySelector('a')!;
 const image=link.querySelector('img')!;
 expect(image.hasAttribute('data-visual-surface')).toBe(true);
 expect(figure.hasAttribute('data-visual-surface')).toBe(false);
 expect(figure.getAttribute('data-view')).toBe('human-surface');
 expect(figure.textContent?.trim()).toBe('');
 expect(link.getAttribute('aria-label')).toBe('Enlarge One state, two readers');
 expect(link.getAttribute('href')).toBe(image.getAttribute('src'));
 const file=(url:string)=>new TextDecoder().decode(result.files.get(url.replace(/^\/blog\//,'')));
 expect(file(figure.getAttribute('data-src')!)).toBe(sidecar);
 const svg=new DOMParser().parseFromString(file(image.getAttribute('src')!),'image/svg+xml');
 const labels=Array.from(svg.querySelectorAll('text'),node=>node.textContent);
 expect(labels.filter(label=>label==='HUMAN SURFACE')).toHaveLength(1);
 expect(labels).toContain('Direct manipulation');
 expect(labels).not.toContain('AGENT SURFACE');
 expect(labels).not.toContain('ONE STATE, TWO READERS');
});

test.each([
 {blockTitle:'Sign in', sidecarTitle:'Login flow', label:'Sign in'},
 {blockTitle:undefined, sidecarTitle:'Login flow', label:'Login flow'},
 {blockTitle:undefined, sidecarTitle:undefined, label:'Sequence diagram'},
])('sequence links name the drawing without a title row ($label)',({blockTitle,sidecarTitle,label})=>{
 const sequence = {
  version:1, id:'internal-id', title:sidecarTitle, style:{},
  participants:[{id:'a',kind:'actor',name:'Reader'},{id:'b',kind:'participant',name:'Server'}],
  items:[{kind:'message',id:'m1',from:'a',to:'b',line:'sync',text:'Request access'}],
 };
 writeFileSync(join(root,'post/flow.sequence.json'),JSON.stringify(sequence));
 fixture({id:'body',type:'sequence',props:{src:'./flow.sequence.json',title:blockTitle},children:[]});
 const result=publishCollection({root,posts:[post]});
 const figure=new DOMParser().parseFromString(result.posts[0]!.html,'text/html').querySelector('figure[data-docs-diagram="sequence"]')!;
 const link=figure.querySelector('a')!;
 const image=link.querySelector('img')!;
 expect(image.hasAttribute('data-visual-surface')).toBe(true);
 expect(figure.hasAttribute('data-visual-surface')).toBe(false);
 expect(link.getAttribute('aria-label')).toBe(`Enlarge ${label}`);
 expect(image.getAttribute('alt')).toBe(label);
 expect(link.getAttribute('href')).toBe(image.getAttribute('src'));
 expect(figure.textContent?.trim()).toBe('');
 const file=(url:string)=>new TextDecoder().decode(result.files.get(url.replace(/^\/blog\//,'')));
 const svg=file(image.getAttribute('src')!);
 expect(svg).not.toContain('seq-title');
 expect(svg).toContain('Reader');
 expect(svg).toContain('Server');
 expect(svg).toContain('Request access');
 expect(JSON.parse(file(figure.getAttribute('data-src')!)).title).toBe(sidecarTitle);
});

test('image grids bundle every image and index headings, captions and alt text',()=>{
 const images=Array.from({length:6},(_,i)=>{writeFileSync(join(root,`post/grid-${i}.png`),`image-${i}`);return {src:`./grid-${i}.png`,heading:`Stage ${i}`,alt:`Variant ${i}`,caption:`Caption ${i}`};});
 fixture({id:'body',type:'image-grid',props:{images,columns:3},children:[]});
 const result=publishCollection({root,posts:[post],basePath:'/project/docs/'});
 expect(result.files.size).toBe(6);
 expect(result.posts[0]!.html.match(/<img /g)).toHaveLength(6);
 const grid = new DOMParser().parseFromString(result.posts[0]!.html, 'text/html').body;
 expect(grid.querySelectorAll('button[data-docs-image-expand]')).toHaveLength(6);
 expect(grid.textContent).toContain('Stage 5');
 expect(grid.textContent).toContain('Caption 5');
 expect(grid.textContent).not.toContain('grid-5.png');
 expect(result.posts[0]!.html).toContain('/project/docs/assets/');
 expect(result.posts[0]!.html).not.toContain('src="./');
 for(const label of ['Stage 5','Variant 5','Caption 5'])expect(result.searchIndex[0]!.text).toContain(label);
 fixture({id:'body',type:'image-grid',props:{images:[{src:'../outside.txt'}]},children:[]});
 expect(()=>publishCollection({root,posts:[post]})).toThrow();
});

test('images publish as expand buttons and mark the post as needing viewers.js',()=>{
 writeFileSync(join(root,'post/photo.png'),'photo');
 fixture({id:'body',type:'image',props:{src:'./photo.png',alt:'A photo',caption:'Photo caption'},children:[]});
 const [published]=publishCollection({root,posts:[post]}).posts;
 expect(published!.html).toContain('data-docs-image-expand');
 const image = new DOMParser().parseFromString(published!.html, 'text/html').body;
 expect(image.querySelector('button[data-docs-image-expand] img')?.getAttribute('alt')).toBe('A photo');
 expect(image.textContent?.trim()).toBe('Photo caption');
 expect(published!.diagrams).toBe(false);
 expect(published!.viewers).toBe(true);
 fixture();
 expect(publishCollection({root,posts:[post]}).posts[0]!.viewers).toBe(false);
});

test('docsThemeHead is the Default theme as a static head, and articles carry the workbench doc surface',()=>{
 const head=docsThemeHead();
 expect(head.htmlAttributes).toEqual({'data-code-panels':'dark'});
 expect(head.css).toContain(':root {');
 expect(head.css).toContain('[data-doc-lane][data-doc-block-type="state-shape"] { max-width: 1120px; --docs-pane-split: 52%; }');
 fixture(); expect(publishCollection({root,posts:[post]}).posts[0]!.html).toStartWith(`<div class="${DOC_SURFACE_TYPOGRAPHY_CLASSES}">`);
});
