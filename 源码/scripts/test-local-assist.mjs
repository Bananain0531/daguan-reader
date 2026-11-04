import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
const output=path.resolve('.sites-runtime/local-assist-tests');fs.mkdirSync(output,{recursive:true});
const visited=new Set();function compile(file){file=path.resolve(file);if(visited.has(file))return;visited.add(file);const relative=path.relative('lib',file),target=path.join(output,relative.replace(/\.ts$/,'.mjs'));fs.mkdirSync(path.dirname(target),{recursive:true});let source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;source=source.replace(/from '((?:\.\.\/|\.\/)[^']+)'/g,(_,id)=>{const dependency=path.resolve(path.dirname(file),id+'.ts');compile(dependency);return `from '${id}.mjs'`;});fs.writeFileSync(target,source);}
compile('lib/local-assist/retrieval-core.ts');
const {createLocalIndex,retrieveEvidence}=await import(pathToFileURL(path.join(output,'local-assist/retrieval-core.mjs')));
const families=[
 {name:'shopping-contrast',question:'他之前在超市购物很悠闲，为什么现在匆忙，什么时候想起约定？',before:n=>`${n} pushed a cart slowly along the grocery aisles, relaxed and unhurried.`,transition:n=>`At checkout ${n} remembered the club meeting and realized he was late.`,current:n=>`${n} hurried to his parked car and checked the mirror.`},
 {name:'letter',question:'为什么他收到信件后改变主意？',before:n=>`${n} refused to leave home until a letter arrived.`,transition:n=>`The envelope contained a key and a letter asking ${n} to meet his brother.`,current:n=>`${n} changed his mind and hurried to meet his brother.`},
 {name:'hospital',question:'为什么他突然赶去医院，医生之前说了什么？',before:n=>`The doctor had told ${n} that the patient needed treatment at the hospital.`,transition:n=>`A phone message told ${n} to hurry because treatment could begin today.`,current:n=>`${n} rushed to the hospital immediately.`},
 {name:'exact-event',question:'Why did the traveler return to the Azure Observatory?',before:n=>`${n} had left the Azure Observatory after hiding the silver compass.`,transition:n=>`The traveler discovered that the silver compass at the Azure Observatory was required.`,current:n=>`${n} returned to the Azure Observatory to recover it.`},
 {name:'chinese',question:'他之前为什么离开学校，现在为什么又赶回去？',before:n=>`${n}离开学校，原以为今天老师不会再上课。`,transition:n=>`朋友打来电话，提醒${n}老师临时增加了一堂课，需要赶回学校。`,current:n=>`${n}立即转身赶回学校。`}
];
const report=[];
for(const family of families)for(let variant=0;variant<8;variant++){
 const name=['Avery','Blake','Casey','Dana','Eden','Finley','Gray','Harper'][variant];
 const paragraphs=Array.from({length:240},(_,paragraph)=>({chapter:0,paragraph,text:`Neutral observation ${paragraph}. The weather and landscape were described without reference to the events being examined. `.repeat(3)}));
 paragraphs[3].text=family.before(name);paragraphs[84].text=family.transition(name);paragraphs[239].text=family.current(name);
 // Repeated selected vocabulary must not displace the earlier comparison side.
 for(let i=130;i<145;i++)paragraphs[i].text=family.current(name).repeat(20);
 const result=retrieveEvidence(createLocalIndex(paragraphs),family.question,paragraphs[239].text,{chapter:0,paragraph:239,offset:paragraphs[239].text.length});
 const positions=new Set(result.paragraphs.map(p=>p.paragraph)),passed=positions.has(3)&&positions.has(84)&&positions.has(239);
 report.push({case:`${family.name}-${variant+1}`,passed,expected:[3,84,239],retrieved:[...positions]});
}
const short=[{chapter:0,paragraph:0,text:'The beginning establishes a quiet store.'},{chapter:0,paragraph:1,text:'An unexpected reminder changes the plan.'},{chapter:0,paragraph:2,text:'The traveler leaves quickly.'}];
assert.equal(retrieveEvidence(createLocalIndex(short),'Why did he change his plan?',short[2].text,{chapter:0,paragraph:2,offset:short[2].text.length}).completePrefix,true);
const bigPrefixText='A calm description. '.repeat(650),bigPrefix=[{chapter:0,paragraph:0,text:bigPrefixText+' FUTURE_HIDDEN'}];
const completeBig=retrieveEvidence(createLocalIndex(bigPrefix),'Explain this passage',bigPrefixText,{chapter:0,paragraph:0,offset:bigPrefixText.length});
assert.equal(completeBig.completePrefix,true);assert.equal(completeBig.paragraphs[0].text,bigPrefixText);assert(!completeBig.paragraphs[0].text.includes('FUTURE_HIDDEN'));
const bounded=[...short,{chapter:0,paragraph:3,text:'The door. FUTURE_SECRET beyond the selection.'},{chapter:1,paragraph:0,text:'FUTURE_SECRET explained in the following chapter.'}];
const scoped=retrieveEvidence(createLocalIndex(bounded),'FUTURE_SECRET',bounded[3].text,{chapter:0,paragraph:3,offset:9},{chapter:0,paragraph:3,offset:9});
assert(scoped.paragraphs.every(p=>!p.text.includes('FUTURE_SECRET')));
const long=[{chapter:0,paragraph:0,text:'Old description. '.repeat(4000)+' At the grocery checkout Morgan remembered the meeting.'},{chapter:0,paragraph:1,text:'Morgan hurried to the meeting.'}];
const found=retrieveEvidence(createLocalIndex(long),'Why did Morgan remember the meeting at checkout?',long[1].text,{chapter:0,paragraph:1,offset:long[1].text.length});
assert(found.paragraphs.some(p=>p.text.includes('grocery checkout')),'Long paragraphs must contribute a bounded matching window.');
assert(found.paragraphs.reduce((n,p)=>n+p.text.length,0)<=30000);
const passed=report.filter(row=>row.passed).length;fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({kind:'controlled-evidence-retrieval-regression',passed,total:report.length,realMeetCuteClub:'pending: source edition unavailable',modelAnswerQuality:'not measured by this deterministic test',cases:report},null,2));
assert.equal(passed,40,JSON.stringify(report.filter(row=>!row.passed)));
console.log(`PASS: ${passed}/40 controlled retrieval cases; continuous prefix, long paragraph and spoiler boundary. Real source case remains pending.`);
