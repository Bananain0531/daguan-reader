import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {installKindleDOM} from './fixtures/kindle-dom.mjs';
const output=path.resolve('.sites-runtime/book-image-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-images','book-content'])fs.writeFileSync(path.join(output,name+'.mjs'),ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {createBookImageCollector,validateBookImages,rasterImageInfo,MAX_BOOK_IMAGE_BYTES}=await import(pathToFileURL(path.join(output,'book-images.mjs')));
const {bookLayout}=await import(pathToFileURL(path.join(output,'book-content.mjs')));
installKindleDOM();
const originalCreate=document.createElement.bind(document);
document.createElement=(tag,...args)=>tag==='canvas'?createCanvas(1,1):originalCreate(tag,...args);
globalThis.createImageBitmap=async blob=>{const image=await loadImage(Buffer.from(await blob.arrayBuffer()));image.close=()=>{};return image;};
let network=0;globalThis.fetch=async()=>{network++;throw new Error('Image import must stay local.');};
const canvas=createCanvas(80,40),context=canvas.getContext('2d');context.fillStyle='#315d50';context.fillRect(0,0,80,40);
const png=canvas.toBuffer('image/png'),jpeg=canvas.toBuffer('image/jpeg');
const collector=createBookImageCollector();
const first=await collector.add(png,'image/png','first');
assert.ok(first);assert.equal(first.width,80);assert.equal(first.height,40);assert.equal(first.data,`data:image/png;base64,${png.toString('base64')}`);
assert.equal(await collector.add(png,'image/png','duplicate'),first);assert.equal(await collector.add(png,'image/png','first'),first);assert.equal(collector.assets.length,1);
assert.equal(rasterImageInfo(jpeg).mime,'image/jpeg');assert.ok(await collector.add(jpeg));
assert.ok(await collector.add(canvas.toBuffer('image/webp')));
assert.equal(await collector.add(new TextEncoder().encode('<html><script>bad</script></html>'),'text/html'),undefined);
const large=createCanvas(2400,1200),largeContext=large.getContext('2d');largeContext.fillStyle='#e0f0ec';largeContext.fillRect(0,0,2400,1200);
const resized=await collector.add(large.toBuffer('image/png'));
assert.equal(resized.width,1600);assert.equal(resized.height,800);assert.ok(Buffer.from(resized.data.split(',')[1],'base64').length<=768000);
const hostileSVG=new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><script>fetch("https://bad.invalid")</script><foreignObject>bad</foreignObject><image href="https://bad.invalid/picture.png"/><rect width="240" height="120" fill="#315d50" onclick="alert(1)"/></svg>');
const rasterSVG=await collector.add(hostileSVG,'image/svg+xml');assert.ok(rasterSVG);assert.match(rasterSVG.data,/^data:image\/jpeg;base64,/);assert.equal(network,0);
const input={chapters:[{id:'one',title:'One',paragraphs:['First.','Second.'],illustrations:[{imageId:first.id,beforeParagraph:1,alt:'A local illustration'}]},{id:'image-only',title:'Illustration',paragraphs:[],illustrations:[{imageId:first.id,beforeParagraph:0}]}],assets:[first]};
const validated=validateBookImages(input,input.chapters);assert.deepEqual(validated.assets,[first]);assert.equal(validated.illustrations[0][0].beforeParagraph,1);
const invalid=[
 {...input,assets:[{...first,data:'https://example.invalid/a.jpg'}]},
 {...input,assets:[{...first,data:'data:image/svg+xml;base64,PHN2Zy8+'}]},
 {...input,assets:[{...first,width:999}]},
 {...input,assets:[first,first]},
 {...input,assets:[]},
 {...input,chapters:[{...input.chapters[0],illustrations:[{imageId:first.id,beforeParagraph:3}]}]},
 {...input,chapters:[{...input.chapters[0],illustrations:[{imageId:first.id,beforeParagraph:-1}]}]},
];
for(const value of invalid)assert.throws(()=>validateBookImages(value,value.chapters),/插图/);
const imageBook={id:'images',title:'Illustrated Book',author:'Example',format:'EPUB',...input};
assert.ok(bookLayout(imageBook).sections.some(section=>section.index===1),'Image-only leaves must remain reachable.');
const illustratedHeading={...imageBook,chapters:[{id:'title-leaf',title:'1',paragraphs:['1'],illustrations:[{imageId:first.id,beforeParagraph:1}]}]};
assert.equal(bookLayout(illustratedHeading).kinds[0],'content');assert.equal(bookLayout(illustratedHeading).sections.length,1,'Short title leaves with illustrations must not disappear as folded headings.');
const budget=createBookImageCollector();let limited=false;
for(let index=0;index<20;index++){
 const padded=Buffer.alloc(767000);png.copy(padded);padded[padded.length-1]=index;
 try{await budget.add(padded);}catch(error){assert.match(error.message,/插图总大小/);limited=true;break;}
}
assert.ok(limited,'Excess image data must produce a useful error rather than silently omit pictures.');
assert.ok(budget.assets.reduce((sum,asset)=>sum+Buffer.from(asset.data.split(',')[1],'base64').length,0)<=MAX_BOOK_IMAGE_BYTES);
const ui=path.join(output,'book-illustrations.cjs');buildSync({entryPoints:['components/book-illustrations.tsx'],outfile:ui,bundle:true,platform:'node',format:'cjs',external:['react','react-dom','react/jsx-runtime'],logLevel:'silent'});
const require=createRequire(import.meta.url),BookIllustrations=require(ui).default;
const html=renderToStaticMarkup(React.createElement(BookIllustrations,{book:imageBook,chapter:0,beforeParagraph:1}));
assert.match(html,/data:image\/png;base64,/);assert.match(html,/放大插图/);assert.match(html,/A local illustration/);
assert.equal(renderToStaticMarkup(React.createElement(BookIllustrations,{book:imageBook,chapter:0,beforeParagraph:0})), '');
assert.match(renderToStaticMarkup(React.createElement(BookIllustrations,{book:imageBook,chapter:1,beforeParagraph:0})),/<figure/);
assert.equal(renderToStaticMarkup(React.createElement(BookIllustrations,{book:{...imageBook,assets:[{...first,data:'javascript:alert(1)'}]},chapter:0,beforeParagraph:1})), '');
console.log('PASS: raster/SVG handling, local-only resize, deduplication, storage validation, image-only navigation, image budgets and real reader rendering.');
