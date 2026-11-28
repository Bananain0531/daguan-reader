import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'../..'),out=path.join(root,'native-app/test-results/research-reflow-presentation');
fs.mkdirSync(out,{recursive:true});const generated=path.join(out,'presentation.mjs');
fs.writeFileSync(generated,ts.transpileModule(fs.readFileSync(path.join(root,'lib/research-reflow-presentation.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {researchReflowPresentation}=await import(pathToFileURL(generated));
const block=(id,text,kind,x,y,height,width=.2)=>({id,text,kind,page:1,translation:'translation '+id,rects:[{x,y,height,width}]});
const source=[
 block('title-a','A detailed study of continuous reading','heading',.05,.06,.025,.8),
 block('title-b','and aligned source evidence','heading',.05,.09,.025,.7),
 block('author-a','First Author','heading',.05,.135,.017),
 block('affiliation-a','First Institute','paragraph',.05,.16,.012),
 block('abstract','Abstract '+('The source and result retain their evidence. '.repeat(8)),'paragraph',.05,.20,.012,.42),
 block('author-b','Second Author','heading',.55,.135,.017),
 block('affiliation-b','Second Institute','paragraph',.55,.16,.012),
 block('caption','Figure 1: This label is part of a figure.','paragraph',.55,.18,.012),
];
const original=structuredClone(source),presented=researchReflowPresentation(source);
assert.deepEqual(source,original,'presentation cannot mutate canonical source');
assert.deepEqual(presented.map(b=>b.id),['title-a','title-b','author-a','author-b','affiliation-a','affiliation-b','abstract','caption']);
assert.deepEqual(presented.filter(b=>b.presentation==='metadata').map(b=>b.id),['author-a','author-b','affiliation-a','affiliation-b']);
assert.equal(presented[1].continuesTitle,true);
for(const b of presented){const before=source.find(s=>s.id===b.id);assert.equal(b.text,before.text);assert.equal(b.translation,before.translation);assert.deepEqual(b.rects,before.rects);}
const second=source.map(b=>({...b,page:2}));assert.deepEqual(researchReflowPresentation(second).map(b=>b.id),second.map(b=>b.id));assert.ok(researchReflowPresentation(second).every(b=>b.presentation==='body'));
assert.ok(researchReflowPresentation([source[0],source[2]]).every(b=>b.presentation==='body'),'insufficient body-font evidence must leave the layout unchanged');
const notice=[
 block('permission-a','Provided proper attribution is provided, Google hereby grants permission to reproduce the tables and figures in this paper solely for use in journalistic or','paragraph',.05,.015,.009,.8),
 block('permission-b','scholarly works.','paragraph',.3,.03,.009,.3),
];
const withNotice=[...notice,...source],beforeNotice=structuredClone(withNotice);
assert.deepEqual(researchReflowPresentation(withNotice).map(b=>b.id),presented.map(b=>b.id),'split permission notice above the title must not interrupt authors and abstract');
assert.deepEqual(withNotice,beforeNotice,'notice filtering must leave original text, IDs and cached translations untouched');
const substantive=[block('substantive','Our study measures how permission to reproduce content affects scientific collaboration.','paragraph',.05,.015,.009,.8),...source];
assert.ok(researchReflowPresentation(substantive).some(b=>b.id==='substantive'),'permission keywords alone must not hide substantive content');
const laterNotice=withNotice.map(b=>({...b,page:2}));
assert.equal(researchReflowPresentation(laterNotice).length,laterNotice.length,'notice filtering applies only to first-page front matter');
console.log('PASS geometry-only title/metadata presentation preserves source, translation IDs, captions and later-page order.');
