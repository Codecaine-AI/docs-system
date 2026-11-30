import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {embedDiagramFonts,matchWeight} from './svg-fonts';
const faces=(svg:string)=>[...svg.matchAll(/font-family:"([^"]+)";font-style:normal;font-weight:(\d+)/g)].map(m=>`${m[1]} ${m[2]}`);
test('embeds the bundled faces an SVG paints, by CSS font matching',()=>{
 const svg=embedDiagramFonts('<svg xmlns="http://www.w3.org/2000/svg"><text font-weight="620">A</text><text style="font-weight: 500">B</text></svg>');
 expect(faces(svg)).toEqual(['Inter 400','Inter 500','Inter 700']);
 expect(svg).toContain(':root{--seq-font-family:Inter, ui-sans-serif');
 expect(faces(embedDiagramFonts('<svg><text font-family="IBM Plex Mono" font-weight="700">x</text></svg>'))).toEqual(['Inter 400','Inter 700','IBM Plex Mono 400','IBM Plex Mono 600']);
 expect(matchWeight(450,[400,500,600])).toBe(500);
 expect(embedDiagramFonts('not svg')).toBe('not svg');
});

test('embeds the measured font bytes in CSS face order', () => {
  const svg = embedDiagramFonts(
    '<svg><text font-family="IBM Plex Mono" font-weight="700">A</text>' +
    '<text style="font-weight:600">B</text><text font-weight="450">C</text></svg>',
  );
  const payloads = [...svg.matchAll(/src:url\(data:font\/woff2;base64,([^)]*)\)/g)]
    .map(([, base64]) => Buffer.from(base64, 'base64'));
  const fonts = join(dirname(Bun.resolveSync('@codecaine-ai/text-measure/fonts.css', import.meta.dir)), 'fonts');
  const paintedFaces = [
    'Inter-Regular', 'Inter-Medium', 'Inter-SemiBold', 'Inter-Bold',
    'IBMPlexMono-Regular', 'IBMPlexMono-Medium', 'IBMPlexMono-SemiBold',
  ];
  expect(payloads).toEqual(paintedFaces.map(face => readFileSync(join(fonts, `${face}.woff2`))));
});
