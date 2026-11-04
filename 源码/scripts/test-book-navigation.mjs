import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {DOMParser} from 'linkedom';
import {installKindleDOM} from './fixtures/kindle-dom.mjs';
const output=path.resolve('.sites-runtime/book-navigation-tests');fs.mkdirSync(output,{recursive:true});
const toModule=source=>'data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText).toString('base64');
const {bookNavigation,bookLayout,annotateBook}=await import(toModule(fs.readFileSync('lib/book-content.ts','utf8')));
const leaf=(title,text)=>({id:crypto.randomUUID(),title,paragraphs:[text]});
const book={id:'navigation',title:'A Novel',author:'Example Author',format:'AZW3',chapters:[
 leaf('FROM THE PAGES OF A NOVEL','Selected passages. '.repeat(40)),
 leaf('EXAMPLE AUTHOR','Author biography. '.repeat(50)),
 leaf('Introduction','Editorial introduction remains readable. '.repeat(50)),
 leaf('PART ONE','PART ONE'),leaf('CHAPTER ONE','A story begins here.'),leaf('CHAPTER TWO','The story continues.'),
 leaf('PART TWO','PART TWO'),leaf('CHAPTER ONE','The next part begins.'),leaf('EPILOGUE','EPILOGUE'),leaf('CHAPTER ONE','The story ends.'),
 leaf('FOR FURTHER READING','Related reading is preserved.'),
]};
const original=JSON.stringify(book),layout=bookLayout(book),nav=bookNavigation(book);
assert.equal(nav.bodyCount,4);assert.deepEqual(nav.information.map(item=>item.index),[0,1]);
assert.deepEqual(nav.sections.filter(section=>!section.auxiliary).map(section=>section.index),[4,5,7,9]);
assert.deepEqual(nav.sections.filter(section=>!section.auxiliary).map(section=>section.group),['第 1 部','第 1 部','第 2 部','尾声']);
assert.equal(nav.sections.find(section=>section.index===9).title,'Chapter One','Epilogue grouping must not overwrite the actual chapter title.');
assert.equal(nav.sections.find(section=>section.index===2).group,'导读与资料');assert.equal(nav.sections.find(section=>section.index===10).group,'附录与延伸阅读');
assert.equal(JSON.stringify(book),original);assert.deepEqual(bookLayout(book),layout);const annotatedNav=bookNavigation(annotateBook(book));assert.deepEqual(annotatedNav.sections,nav.sections);assert.deepEqual(annotatedNav.information.map(item=>item.index),nav.information.map(item=>item.index));assert.equal(annotatedNav.bodyCount,nav.bodyCount);
const unstructured={id:'notes',title:'Notes',author:'Example Author',format:'TXT',chapters:[leaf('Introduction','An ordinary introduction.'),leaf('The world of magic','A narrative chapter about a fictional world.')]};
assert.equal(bookNavigation(unstructured).bodyCount,2);assert.equal(bookNavigation(unstructured).information.length,0);
const romanOnly={...book,chapters:[leaf('Introduction','A reading guide. '.repeat(30)),leaf('PART I','PART I'),leaf('I','The main story continues here. '.repeat(30)),leaf('II','Another story chapter follows. '.repeat(30))]};
assert.equal(bookNavigation(romanOnly).bodyCount,2);assert.equal(bookNavigation(romanOnly).sections.find(section=>section.index===2).group,'第 1 部');
const ui=path.join(output,'book-navigation.cjs');buildSync({entryPoints:['components/book-navigation.tsx'],outfile:ui,bundle:true,platform:'node',format:'cjs',external:['react','react-dom','react/jsx-runtime'],loader:{'.css':'empty'},logLevel:'silent'});
const require=createRequire(import.meta.url),BookNavigation=require(ui).default;
const html=renderToStaticMarkup(React.createElement(BookNavigation,{bookId:book.id,sections:nav.sections,informationCount:nav.information.length,currentChapter:7,onSelect(){},onOpenInformation(){}}));
const doc=new DOMParser().parseFromString(html,'text/html');
assert.match(doc.querySelector('.book-nav-heading').textContent,/4 节/);assert.equal(doc.querySelectorAll('[aria-current="page"]').length,1);assert.equal(doc.querySelector('[aria-current="page"]').title,'Chapter One');
const open=Array.from(doc.querySelectorAll('.book-nav-group-toggle')).filter(button=>button.getAttribute('aria-expanded')==='true');assert.equal(open.length,1);assert.match(open[0].textContent,/第 2 部/);assert.match(doc.querySelector('.book-nav-information').textContent,/书籍信息/);
const active=doc.querySelector('[aria-current="page"]');assert.equal(active.querySelector('.book-nav-number').textContent,'01','Numbering restarts under each part.');assert.ok(active.querySelector('.book-nav-title').textContent.length<30);
console.log('PASS: structured directory, readable chapter titles, independent editorial materials, stable source/classification, current-group expansion and accessible reader navigation.');
const bookArgument=process.argv.indexOf('--book');
if(bookArgument>=0){
 installKindleDOM();globalThis.fetch=async()=>{throw new Error('Network disabled during local-file regression.');};
 const helper=toModule(fs.readFileSync('lib/book-images.ts','utf8'));
 const source=fs.readFileSync('lib/kindle-book-import.ts','utf8').replace("from './book-images'",`from ${JSON.stringify(helper)}`).replace("from './vendor/foliate/mobi.js'",`from ${JSON.stringify(pathToFileURL(path.resolve('lib/vendor/foliate/mobi.js')).href)}`);
 const {loadKindleDocument}=await import(toModule(source));
 const actual=await loadKindleDocument(new File([fs.readFileSync(process.argv[bookArgument+1])],'regression.azw3'));
 const before=actual.chapters.map(chapter=>chapter.paragraphs),actualNav=bookNavigation(annotateBook(actual));
 const groups=new Map();for(const section of actualNav.sections.filter(section=>!section.auxiliary))groups.set(section.group,(groups.get(section.group)||0)+1);
 assert.equal(actualNav.bodyCount,41);assert.deepEqual([...groups.values()],[7,7,6,6,5,8,2]);assert.deepEqual(actual.chapters.map(chapter=>chapter.paragraphs),before);
 assert.ok(actualNav.information.length>=6);assert.ok(actualNav.sections.some(section=>section.auxiliary&&section.title==='Introduction'));
 console.log(JSON.stringify({actualBook:actual.title,bodyChapters:actualNav.bodyCount,information:actualNav.information.length,groups:[...groups],retainedSupplementalSections:actualNav.sections.filter(section=>section.auxiliary).length}));
}
