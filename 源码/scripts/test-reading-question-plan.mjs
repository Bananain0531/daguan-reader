import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fetch=()=>{throw new Error('Real network forbidden');};
const buildResult=await build({entryPoints:['lib/local-assist/reading-question-plan.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const plan=await import('data:text/javascript;base64,'+Buffer.from(buildResult.outputFiles[0].text).toString('base64'));
const check=(question,kind,scope='allowed',history=[])=>{
  const result=plan.classifyReadingQuestion(question,history);
  assert.equal(result.kind,kind,question);assert.equal(result.scope,scope,question);
  assert.equal(result.comprehensive,kind==='overview'||kind==='synthesis',question);
  return result;
};
for(const q of ['这本书主要讲了什么？','这本书写了什么？','请简要介绍一下这部小说','整部作品的内容提要','《红楼梦》讲述了什么？','概括主要情节','What is this book about?','Give me a synopsis of the novel.','What is it about?','写了什么？'])check(q,'overview');
for(const q of ['贯穿全书的核心主题是什么？','比较主人公从开头到结尾的性格变化','人物成长轨迹如何发展？','梳理全文的论证结构','列出所有提及过的关键证据','Trace the character arc throughout the novel.','What are the central arguments of this work?'])check(q,'synthesis');
check('请概括本章','overview','chapter');check('What is the main idea of this chapter?','overview','chapter');
check('不是全书，请总结这一章','overview','chapter');
for(const q of ['他为什么突然跑出去？','这个词什么意思？','这本书里那个人说了什么？','书里写到的玫瑰象征什么？','总结这段话','这段的主题是什么？','不要总结全书，只分析这句话','Summarize this passage only.','What did she say in the book?'])check(q,'focused','local');
for(const q of ['你好','你是什么模型？','你能做什么？','Who are you?','总结一下我们刚才的聊天'])check(q,'general','local');
assert.equal(check('再详细一点','overview','allowed',['这本书主要写了什么？']).inherited,true);
assert.equal(check('具体说说','synthesis','allowed',['分析贯穿全书的主题']).inherited,true);
assert.equal(check('他为什么突然离开？','focused','local',['这本书讲什么？']).inherited,false);
for(const question of ['全书总结一下','不要逐章详细梳理，简单介绍一下','不用列出所有人物，只说主角','无需逐章完整总结，而是概括主线',"Don’t list all examples; briefly explain the theme.",'Do not provide an exhaustive analysis. Give me a short introduction.'])assert.equal(plan.isExhaustiveReadingQuestion(question),false,question);
for(const question of ['请逐章详细梳理全文','找出所有提到这封信的段落','List every appearance of the necklace.','不要逐章详细梳理，但请找出所有提到这封信的段落',"Don't explain the ending, but list all appearances of the letter."])assert.equal(plan.isExhaustiveReadingQuestion(question),true,question);

const book={id:'fixture',title:'Original source',author:'Fixture',format:'TXT',chapters:[
  {id:'cover',title:'Cover',paragraphs:['THE TITLE']},
  {id:'one',title:'One',paragraphs:['An expedition starts here.','The travellers collect a map.']},
  {id:'two',title:'Two',paragraphs:['The expedition crosses a desert.','They discover the lost archive.']},
]};
const all=plan.getQuestionPassages(book);
assert.equal(all.length,5);assert.equal(all.at(-1).text,'They discover the lost archive.');
assert.equal(plan.canReadQuestionDirectly(all),true);
const allowed=plan.getQuestionPassages(book,{chapter:1,paragraph:1,offset:14});
assert.equal(allowed.at(-1).text,book.chapters[1].paragraphs[1].slice(0,14));assert.ok(allowed.every(p=>p.chapter<=1));
assert.equal(plan.getQuestionPassages(book,{chapter:0,paragraph:0,offset:0}).length,0);
assert.throws(()=>plan.getQuestionPassages(book,{chapter:1,paragraph:1,offset:500}),/边界/);
assert.throws(()=>plan.getQuestionPassages(book,{chapter:-1,paragraph:0,offset:0}),/边界/);

const huge={...book,chapters:[{id:'one',title:'All',paragraphs:['English prose with an astral symbol 𠀀. '.repeat(2200),'春日的旅人沿着旧桥继续前行。'.repeat(2300),'Final original event.']}]};
const passages=plan.getQuestionPassages(huge),groups=plan.groupQuestionPassages(passages);
assert.equal(plan.canReadQuestionDirectly(passages),false);assert.ok(groups.length>2);
assert.equal(new Set(passages.map(p=>p.id)).size,passages.length);
assert.ok(passages.every(p=>p.id.length<=100));
for(let paragraph=0;paragraph<huge.chapters[0].paragraphs.length;paragraph++)assert.equal(passages.filter(p=>p.paragraph===paragraph).map(p=>p.text).join(''),huge.chapters[0].paragraphs[paragraph]);
for(const p of groups.flat()){
  assert.equal(huge.chapters[p.chapter].paragraphs[p.paragraph].slice(p.start,p.end),p.text);
  assert.ok(!/^[\uDC00-\uDFFF]/.test(p.text)&&!/[\uD800-\uDBFF]$/.test(p.text));
}
for(const group of groups){const coverage=plan.measureQuestionCoverage(group);assert.ok(coverage.characters<=24000);assert.ok(coverage.estimatedTokens<=8000);assert.ok(coverage.sourceCount<=200);}
assert.deepEqual(plan.groupQuestionPassages(passages),groups,'Groups are stable for question-independent cached reading notes.');
const many={...book,chapters:[{id:'one',title:'Many',paragraphs:Array.from({length:700},(_,i)=>`Original ${i}.`)}]},manySources=plan.getQuestionPassages(many);
assert.equal(plan.canReadQuestionDirectly(manySources),false);assert.equal(plan.groupQuestionPassages(manySources).flat().length,700);assert.ok(plan.groupQuestionPassages(manySources).every(group=>group.length<=200));
const interior={chapter:0,paragraph:1,offset:9200},prefix=plan.getQuestionPassages(huge,interior);
assert.equal(prefix.filter(p=>p.paragraph===1).map(p=>p.text).join(''),huge.chapters[0].paragraphs[1].slice(0,9200));assert.ok(prefix.every(p=>p.paragraph<=1));
assert.equal(plan.canReadQuestionDirectly([]),false);
console.log('PASS semantic question families, safe follow-ups, whole allowed original text, title-only regression, deterministic bounded groups, long paragraph anchors and exact spoiler boundaries.');
