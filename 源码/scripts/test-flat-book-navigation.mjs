import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';

// This checks the directory as a presentation model, independently of source
// classification, import parsing, UI state, or a particular ebook title.
const source=fs.readFileSync('lib/book-content.ts','utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {bookNavigation,bookLayout,annotateBook}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
let leafNumber=0;
const leaf=(title,text,extra={})=>({id:`flat-leaf-${++leafNumber}`,title,paragraphs:[text],...extra});
const story=(topic='The scene')=>`${topic} unfolds along the harbour. The traveller follows the road, uncertain what the next morning will bring. `.repeat(3);
const makeBook=(chapters,extra={})=>({id:'flat-directory-regression',title:'The Amber Ship',author:'Alex Example',format:'EPUB',chapters,...extra});
const isNarrative=section=>!section.auxiliary;
const allReachableIndices=nav=>new Set([...nav.sections.map(section=>section.index),...nav.information.map(item=>item.index)]);

const variants=[
  'I MARSEILLE – ARRIVAL',
  'IIFATHER AND SON',
  'III. THE CATALANS',
  'IV—CONSPIRACY',
  'V-THE BETROTHAL',
];
const frontMatter=[
  leaf('第 1 节','The Amber Ship'),
  leaf('Chronology','1844 — Publication began. This chronology describes the author’s life. '.repeat(4)),
  leaf('Introduction','This editorial introduction discusses the novel’s publication and historical setting. '.repeat(7)),
  leaf('Further Reading','Other editions and critical studies are listed for interested readers. '.repeat(5)),
  leaf('A Note on the Text','This note explains the original edition and translation used for this text. '.repeat(6)),
  leaf('The Amber Ship','The Amber Ship'),
];
const chapters=[...frontMatter,...variants.map((title,index)=>leaf(title,story(`Scene ${index+1}`)))];
const book=makeBook(chapters),original=structuredClone(book),classification=bookLayout(book);
const nav=bookNavigation(book),bodyIndices=chapters.slice(frontMatter.length).map((_,index)=>frontMatter.length+index);
assert.equal(nav.bodyCount,variants.length,'Editorial front matter must not inflate a flat EPUB’s narrative chapter count.');
assert.deepEqual(nav.sections.filter(isNarrative).map(section=>section.index),bodyIndices,'Roman narrative chapters must be recognized even without Part or Book divisions.');
const reachable=allReachableIndices(nav);
for(let index=0;index<frontMatter.length;index++)assert.ok(reachable.has(index),`Preliminary leaf ${index} must remain accessible as book information or reading-guide material.`);
for(const section of nav.sections.filter(section=>section.index<frontMatter.length)){
  assert.equal(section.auxiliary,true,'A front-matter item remaining in the directory belongs to a supplemental group.');
  assert.ok(section.group,'Editorial material in the directory needs a visible group heading.');
}
const father=nav.sections.find(section=>section.index===frontMatter.length+1);
assert.match(father.label||father.title,/Father and Son/i,'A glued Roman numeral must not break word separation in the visible chapter label.');
assert.doesNotMatch(father.label||father.title,/^IIFather/i,'The imported Roman numeral and first word must not remain glued together.');
assert.deepEqual(book,original,'Building a cleaner directory must never rewrite source chapters, IDs, or paragraphs.');
assert.deepEqual(bookLayout(book),classification,'Navigation presentation must not change source reading classifications.');

// A previous import may already have persisted broad `content` kinds. New
// presentation rules must work on that saved book too, without a re-import.
const saved=makeBook(chapters.map(chapter=>({...chapter,kind:'content'})));
const savedBefore=structuredClone(saved),savedLayout=bookLayout(saved),savedNav=bookNavigation(saved);
assert.equal(savedNav.bodyCount,variants.length,'Legacy stored content kinds must not force editorial material into the narrative directory.');
assert.deepEqual(savedNav.sections.filter(isNarrative).map(section=>section.index),bodyIndices);
assert.deepEqual(saved,savedBefore);assert.deepEqual(bookLayout(saved),savedLayout);
const annotatedNav=bookNavigation(annotateBook(book));
assert.equal(annotatedNav.bodyCount,nav.bodyCount);
assert.deepEqual(annotatedNav.sections.filter(isNarrative).map(section=>section.index),bodyIndices);

// Number-like prefixes are insufficient on their own: English words can begin
// with Roman letters. There is no confirmed increasing chapter sequence here.
const ordinaryTitles=['Introduction','Inside','IVORY','The Garden','Prologue'];
const ordinary=makeBook(ordinaryTitles.map(title=>leaf(title,story(title))));
const ordinaryNav=bookNavigation(ordinary);
assert.equal(ordinaryNav.bodyCount,ordinaryTitles.length,'An unnumbered story collection must retain all of its ordinary narrative sections.');
assert.deepEqual(ordinaryNav.sections.map(section=>section.index),ordinaryTitles.map((_,index)=>index));
assert.ok(ordinaryNav.sections.every(isNarrative),'Roman-looking words alone must not create a reading-guide boundary.');

// A real prologue is story content even when the novel then starts at I.
const prologue=makeBook([
  leaf('Prologue',story('At midnight a stranger arrived')),
  leaf('I THE LETTER',story('The letter')),
  leaf('II THE JOURNEY',story('The journey')),
  leaf('III THE RETURN',story('The return')),
]);
const prologueNav=bookNavigation(prologue);
assert.equal(prologueNav.bodyCount,4,'A real narrative prologue must not be hidden with editorial front matter.');
assert.equal(prologueNav.sections.find(section=>section.index===0)?.auxiliary,undefined);

// TXT chapter names are author/user-provided, not publisher navigation leaves.
const text=makeBook([
  leaf('Introduction',story('An introductory scene')),
  leaf('Further Reading',story('The character reads another letter')),
  leaf('I THE FIRST STORY',story('One story')),
  leaf('II THE SECOND STORY',story('Another story')),
],{format:'TXT'});
const textNav=bookNavigation(text);
assert.equal(textNav.bodyCount,4);assert.deepEqual(textNav.sections.map(section=>section.index),[0,1,2,3]);
assert.ok(textNav.sections.every(isNarrative),'TXT contents must not be recategorized by publisher front-matter heuristics.');

// Prefixes with no separators require a whole rising series to be trusted.
// A lone all-caps English title is preserved, not split at an accidental numeral.
const ambiguous=makeBook([
  leaf('Introduction',story('A fictional introduction')),
  leaf('IVORY',story('An ivory carving')),
  leaf('Inside',story('A room inside the house')),
]);
const ambiguousNav=bookNavigation(ambiguous);
assert.equal(ambiguousNav.bodyCount,3);
assert.equal(ambiguousNav.sections.find(section=>section.index===1)?.title,'Ivory');
assert.ok(ambiguousNav.sections.every(isNarrative));

// Explicit chapter names above twenty retain their role at the story boundary.
const spelled=makeBook([
  leaf('Introduction',story('Editorial material')),
  leaf('CHAPTER TWENTY',story('A scene')),
  leaf('CHAPTER TWENTY-ONE',story('Another scene')),
  leaf('CHAPTER TWENTY-NINE',story('A further scene')),
  leaf('CHAPTER THIRTY',story('A later scene')),
  leaf('CHAPTER THIRTY ONE',story('The next scene')),
  leaf('CHAPTER FORTY',story('A late scene')),
  leaf('Notes',story('Editorial notes')),
]);
const spelledNav=bookNavigation(spelled);
assert.equal(spelledNav.bodyCount,6);
assert.deepEqual(spelledNav.sections.filter(isNarrative).map(section=>section.chapterNumber),[20,21,29,30,31,40]);
assert.equal(spelledNav.sections.find(section=>section.index===7)?.auxiliary,true);

// Some EPUBs store the chapter heading and its prose in separate source leaves.
// Directory entries belong to the prose indices that the canonical layout
// already exposes, including the final chapter after the final heading leaf.
for(const headingTitles of [['Chapter 1','Chapter 2','Chapter 3'],['I','II','III']]){
  const split=makeBook(headingTitles.flatMap((title,index)=>[
    leaf(title,title),
    leaf(`第 ${index*2+2} 节`,story(`Separate chapter ${index+1}`)),
  ]));
  const splitBefore=structuredClone(split),splitLayout=bookLayout(split),splitNav=bookNavigation(split);
  assert.deepEqual(splitLayout.kinds,['heading','content','heading','content','heading','content']);
  assert.equal(splitNav.bodyCount,3,'A separate last chapter heading must not make its prose appear in the appendix.');
  assert.deepEqual(splitNav.sections.filter(isNarrative).map(section=>section.index),[1,3,5],'Navigation must target original prose leaves, not their detached heading leaves.');
  assert.deepEqual(splitNav.sections.map(section=>section.chapterNumber),[1,2,3]);
  assert.deepEqual(splitNav.sections.map(section=>section.label||section.title),headingTitles);
  assert.deepEqual(split,splitBefore,'Resolving detached headings must not rewrite source leaves or saved positions.');
  assert.deepEqual(bookLayout(split),splitLayout,'Detached heading resolution must leave canonical source classification intact.');
  const savedSplitNav=bookNavigation(annotateBook(split));
  assert.deepEqual(savedSplitNav.sections,splitNav.sections,'Persisted heading kinds must retain the same prose indices, labels and chapter numbers.');
}

const detachedPrologue=makeBook([
  leaf('Prologue','Prologue'),leaf('第 2 节',story('An opening scene')),
  leaf('I','I'),leaf('第 4 节',story('First scene')),
  leaf('II','II'),leaf('第 6 节',story('Second scene')),
  leaf('III','III'),leaf('第 8 节',story('Third scene')),
]);
const detachedPrologueNav=bookNavigation(detachedPrologue);
assert.equal(detachedPrologueNav.bodyCount,4);
assert.deepEqual(detachedPrologueNav.sections.filter(isNarrative).map(section=>section.index),[1,3,5,7]);
assert.equal(detachedPrologueNav.sections.find(section=>section.index===1)?.title,'Prologue');

console.log('PASS: flat EPUB editorial separation, rising Roman chapter titles, no false matches, legacy saved books, narrative prologues, TXT preservation and immutable source coordinates.');
