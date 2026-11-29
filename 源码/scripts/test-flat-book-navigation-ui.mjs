import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {DOMParser} from 'linkedom';

const output=path.resolve('.sites-runtime/book-navigation-tests');
fs.mkdirSync(output,{recursive:true});
const ui=path.join(output,'flat-book-navigation.cjs');
buildSync({entryPoints:['components/book-navigation.tsx'],outfile:ui,bundle:true,platform:'node',format:'cjs',external:['react','react-dom','react/jsx-runtime'],loader:{'.css':'empty'},logLevel:'silent'});
const BookNavigation=createRequire(import.meta.url)(ui).default;
const sections=[
  {index:2,title:'Introduction',auxiliary:true,group:'导读与资料',groupId:'reading-guide'},
  {index:10,title:'Arrival',label:'Arrival',chapterNumber:1,range:true,group:'第 1–20 章',groupId:'chapter-range-1'},
  {index:30,title:'The Visitor',label:'The Visitor',chapterNumber:21,range:true,group:'第 21–40 章',groupId:'chapter-range-21'},
  {index:31,title:'A New Morning',label:'A New Morning',chapterNumber:22,range:true,group:'第 21–40 章',groupId:'chapter-range-21'},
];
const markup=renderToStaticMarkup(React.createElement(BookNavigation,{bookId:'flat-ranges',sections,informationCount:2,currentChapter:30,onSelect(){},onOpenInformation(){}}));
const doc=new DOMParser().parseFromString(markup,'text/html');
const active=doc.querySelector('[aria-current="page"]');
assert.ok(active,'The current source chapter must still be marked active.');
assert.equal(active.querySelector('.book-nav-number').textContent,'21','A UI range beginning at chapter 21 must not reset its gutter to 01.');
assert.equal(active.getAttribute('aria-label'),'第 21 章：The Visitor');
assert.equal(active.querySelector('.book-nav-title').textContent,'The Visitor');
const second=Array.from(doc.querySelectorAll('.book-nav-chapter')).find(button=>button.title==='A New Morning');
assert.equal(second.querySelector('.book-nav-number').textContent,'22');
assert.equal(second.getAttribute('aria-label'),'第 22 章：A New Morning');
const introduction=Array.from(doc.querySelectorAll('.book-nav-chapter')).find(button=>button.title==='Introduction');
assert.equal(introduction.querySelector('.book-nav-number').textContent,'·');
assert.equal(introduction.getAttribute('aria-label'),'Introduction');
const opened=Array.from(doc.querySelectorAll('.book-nav-group-toggle')).filter(button=>button.getAttribute('aria-expanded')==='true');
assert.equal(opened.length,1);assert.match(opened[0].textContent,/第 21–40 章/);

// Books with genuine parts retain their local ordinal if no original chapter
// number was confirmed by the navigation model.
const parts=[
  {index:1,title:'Chapter One',group:'第 1 部',groupId:'part-1'},
  {index:2,title:'Chapter Two',group:'第 1 部',groupId:'part-1'},
  {index:4,title:'Chapter One',group:'第 2 部',groupId:'part-2'},
];
const partMarkup=renderToStaticMarkup(React.createElement(BookNavigation,{bookId:'real-parts',sections:parts,informationCount:0,currentChapter:4,onSelect(){},onOpenInformation(){}}));
const partDoc=new DOMParser().parseFromString(partMarkup,'text/html'),partActive=partDoc.querySelector('[aria-current="page"]');
assert.equal(partActive.querySelector('.book-nav-number').textContent,'01');
assert.equal(partActive.getAttribute('aria-label'),'第 1 节：Chapter One');
console.log('PASS: absolute chapter numbering and accessible range labels, active range expansion, unnumbered editorial material and preserved per-part fallback numbering.');
