import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';

const output=path.resolve('.sites-runtime/reader-word-context-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
compile('lib/favorite-context.ts','favorite-context');compile('lib/reader-word-context.ts','reader-word-context');compile('components/word-context-preview.tsx','word-context-preview');
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{readerWordContext}=await load('reader-word-context'),{default:WordContextPreview}=await load('word-context-preview');
const source='The letter was open. She kept another letter beside the first letter. Later, she left.';
const bookFor=text=>({id:'preview-test',title:'Test',author:'Test',format:'EPUB',chapters:[{id:'chapter-1',title:'One',paragraphs:[text]}]});
const anchored=(offset,length,chapter=0,paragraph=0)=>({start:{chapter,paragraph,offset},end:{chapter,paragraph,offset:offset+length}});
const at=(text,word,offset=text.indexOf(word))=>readerWordContext(bookFor(text),anchored(offset,word.length),word.toLowerCase());
let requests=0;globalThis.fetch=async()=>{requests++;throw new Error('The source sentence preview must not perform AI or network requests');};

const first=at(source,'letter'),second=at(source,'letter',source.indexOf('letter',source.indexOf('letter')+1)),last=at(source,'letter',source.lastIndexOf('letter'));
assert.equal(first.text,'The letter was open.');
assert.equal(second.text,'She kept another letter beside the first letter.');assert.equal(second.start,second.text.indexOf('letter'));
assert.equal(last.text,second.text);assert.equal(last.start,last.text.lastIndexOf('letter'));assert.notEqual(second.start,last.start,'Repeated words retain the exact anchored occurrence');
for(const [text,word,expected] of [
  ['“I think I’ve got a good idea of what’s been going on,” said Professor McGonagall. “It doesn’t take a genius to work it out.”','McGonagall','“I think I’ve got a good idea of what’s been going on,” said Professor McGonagall.'],
  ['Mr. Smith saw Dr. Jones with the letter. They left.','letter','Mr. Smith saw Dr. Jones with the letter.'],
  ['“Did you see the letter?” she asked. Mara left.','letter','“Did you see the letter?” she asked.'],
  ['She waited.   The LETTER is here!  He left.','LETTER','The LETTER is here!'],
  ['The bird 🕊️ flew away. She kept the letter.','letter','She kept the letter.'],
  ['The price was 3.14 dollars. He paid.','dollars','The price was 3.14 dollars.'],
  ['She waited. The letter','letter','The letter'],
  ["He couldn't stay. She kept the letter.",'letter','She kept the letter.'],
]){const value=at(text,word);assert.equal(value.text,expected);assert.equal(value.text.slice(value.start,value.end),word);}

const padded='She kept the letter. He left.',paddedStart=padded.indexOf('letter')-1,paddedView=readerWordContext(bookFor(padded),anchored(paddedStart,7),'letter');assert.equal(paddedView.text,'She kept the letter.');assert.equal(paddedView.text.slice(paddedView.start,paddedView.end),'letter');
const originalSegmenter=Intl.Segmenter;
try{Intl.Segmenter=undefined;assert.equal(at('Dr. Smith read the letter. He left.','letter').text,'Dr. Smith read the letter.');assert.equal(at('“Did you see the letter?” she asked. Mara left.','letter').text,'“Did you see the letter?” she asked.');}finally{Intl.Segmenter=originalSegmenter;}

const fixture=bookFor(source),valid=anchored(source.indexOf('letter'),6);
for(const anchor of [null,anchored(-1,6),anchored(0.5,6),anchored(source.length,6),anchored(0,0),anchored(0,6,1),anchored(0,6,0,1),{start:valid.start,end:{...valid.end,paragraph:1}},{start:valid.start,end:{...valid.end,chapter:1}},{start:valid.end,end:valid.start}])assert.equal(readerWordContext(fixture,anchor,'letter'),null);
assert.equal(readerWordContext(fixture,anchored(0,6),'letter'),null,'An invalid source offset never silently falls back to the first matching word');
assert.equal(readerWordContext(fixture,valid,'other'),null);assert.equal(readerWordContext(fixture,valid,''),null);assert.equal(readerWordContext(fixture,valid,'letter phrase'),null);
// Touching unrelated chapters would throw, ensuring the preview reads only the
// selected local paragraph rather than building a full-book context.
const nearbyOnly={...fixture,chapters:[fixture.chapters[0]]};Object.defineProperty(nearbyOnly.chapters,1,{get(){throw new Error('Unexpected full-book scan');}});assert.equal(readerWordContext(nearbyOnly,valid,'letter').text,first.text);
const markup=renderToStaticMarkup(WordContextPreview({book:fixture,anchor:anchored(source.lastIndexOf('letter'),6),word:'letter'}));
assert.equal(markup,'<blockquote class="dictionary-note">She kept another letter beside the first <strong>letter</strong>.</blockquote>');
assert.equal(renderToStaticMarkup(WordContextPreview({book:fixture,anchor:null,word:'letter'})),'');
assert.equal(requests,0);console.log(JSON.stringify({passed:true,requests,checks:'exact repeated occurrence, quotations and honorifics, sentence boundaries, source case, Unicode, selection whitespace, invalid anchors, no full-book scan, bold markup and no network requests'}));
