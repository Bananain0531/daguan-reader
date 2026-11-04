import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';

// Local title-level audit only: the protected EPUB and complete prose are not
// fixtures. This file deliberately reconstructs the paragraphs with placeholders.
const argument=process.argv.indexOf('--audit');
const auditPath=path.resolve(argument>=0?process.argv[argument+1]:'.sites-runtime/monte-penguin-directory-audit.json');
assert.ok(fs.existsSync(auditPath),'Run the local Penguin directory audit first, or pass --audit <title-level audit JSON>.');
const audit=JSON.parse(fs.readFileSync(auditPath,'utf8'));
assert.equal(audit.chapters.length,131,'The exact Penguin edition contains 131 source leaves.');
assert.equal(audit.findings.body_chapter_count,117);
assert.deepEqual(audit.findings.sequence_mismatches,[]);

const source=fs.readFileSync('lib/book-content.ts','utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {bookNavigation,bookLayout,annotateBook}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const placeholder='Locally reconstructed placeholder paragraph for navigation regression. No source book prose is retained here. '.repeat(5);
const book={
  id:'penguin-directory-audit',title:audit.title,author:'Alexandre Dumas',format:audit.format,
  chapters:audit.chapters.map(leaf=>({
    id:`source-chapter-${leaf.index}`,title:leaf.title,kind:leaf.kind,
    paragraphs:Array.from({length:leaf.paragraph_count},(_,index)=>index===0?leaf.first_text:placeholder),
    // Verified against the exact stored source: its first leaf is an image-only
    // cover. Preserve that edge case without copying the original image asset.
    ...(leaf.index===0?{illustrations:[{imageId:'test-cover',beforeParagraph:0,alt:'cover'}]}:{}),
  })),
};
const before=JSON.stringify(book);
const deepFreeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);for(const item of Object.values(value))deepFreeze(item);}return value;};
deepFreeze(book);
const layoutBefore=bookLayout(book),nav=bookNavigation(book);
const body=nav.sections.filter(section=>!section.auxiliary);
const auxiliary=nav.sections.filter(section=>section.auxiliary);
const expectedBody=audit.chapters.slice(12,129);
assert.equal(nav.bodyCount,117,'Front matter and notes must not inflate the body chapter count.');
assert.deepEqual(body.map(section=>section.index),expectedBody.map(leaf=>leaf.index),'Source indices 12..128 must remain in their original order.');

const normalized=value=>value.replace(/\s+/g,' ').trim().toLowerCase();
for(const [offset,section]of body.entries()){
  const expected=expectedBody[offset];
  assert.ok(expected.display_title_suggestion,'Every audited body leaf has a verified Roman-prefix split.');
  assert.equal(normalized(section.title),normalized(expected.display_title_suggestion),`Incorrect Roman numeral separation at source index ${section.index}: ${expected.title}`);
  assert.equal(section.index,offset+12,'Display grouping must not remap saved chapter coordinates.');
}

const expectedAuxiliaryIndices=[...Array.from({length:12},(_,index)=>index),129,130];
const reachable=new Set([...nav.information.map(item=>item.index),...nav.sections.map(section=>section.index)]);
for(const index of expectedAuxiliaryIndices){
  assert.ok(reachable.has(index),`Source leaf ${index} must remain accessible as information or supplemental reading.`);
  assert.ok(!body.some(section=>section.index===index),`Source leaf ${index} is not a body chapter.`);
}
assert.equal(reachable.size,131,'Every source leaf, including the image-only cover and both tables of contents, remains reachable.');
assert.equal(new Set(body.map(section=>section.index)).size,117,'The body directory must not duplicate entries.');

const groups=[];
for(const section of body){
  const key=section.groupId||section.group;
  assert.ok(key,'Long unpartitioned novels need manageable UI ranges.');
  const last=groups.at(-1);
  if(last?.key===key)last.count++;
  else groups.push({key,count:1});
}
assert.deepEqual(groups.map(group=>group.count),[20,20,20,20,20,17],'The 117 body chapters are displayed in six ranges of at most 20 chapters.');
assert.equal(new Set(groups.map(group=>group.key)).size,6,'Each chapter range has a distinct stable group ID.');
assert.equal(JSON.stringify(book),before,'Presentation logic must leave all source titles, text, kinds and illustrations unchanged.');
assert.deepEqual(bookLayout(book),layoutBefore,'Navigation must not alter canonical layout or reading progress coordinates.');
const annotatedNav=bookNavigation(annotateBook(book));
assert.equal(annotatedNav.bodyCount,117,'Server-normalized chapter kinds must retain the same display body count.');
assert.deepEqual(annotatedNav.sections,nav.sections,'Reopening an annotated book must preserve directory titles and grouping.');
assert.deepEqual(annotatedNav.information.map(item=>item.index),nav.information.map(item=>item.index));
console.log(`PASS: exact Penguin title-level regression; 117 body chapters, 14 reachable supplemental leaves, six chapter ranges, Roman-prefix recovery and unchanged source coordinates (${auxiliary.length} supplemental reading entries).`);
