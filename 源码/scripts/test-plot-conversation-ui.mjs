import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'playwright');
const directory=path.resolve('.sites-runtime/plot-conversation-ui');
fs.mkdirSync(directory,{recursive:true});
const harness=String.raw`
import React from 'react';
import {createRoot} from 'react-dom/client';
import PlotConversation from '../../components/plot-conversation';
import AnalysisPanel from '../../components/analysis-panel';
import WordContextPreview from '../../components/word-context-preview';
import WordDictionaryDefinition from '../../components/word-dictionary-definition';
import {defaultAnalysisSettings} from '../../lib/analysis-types';
import {sampleBook} from '../../lib/sample-book';
const root=createRoot(document.querySelector('#root'));
let view='plot',active=true,mounted=true,panel='summary',settings={...defaultAnalysisSettings},anchor={start:{chapter:0,paragraph:1,offset:0},end:{chapter:0,paragraph:1,offset:40}},sentence=sampleBook.chapters[0].paragraphs[1];
const calls=[],dictionaryCalls=[],locations=[];
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const noop=()=>{};
window.fetch=async(url,init={})=>{
  if(url==='/api/analysis/settings'){
    if(init.method==='PUT')settings=JSON.parse(init.body);
    return json({settings,connection:{configured:true,model:'deepseek-flash'}});
  }
  if(url==='/api/analysis/dictionary'){
    const input=JSON.parse(init.body);dictionaryCalls.push(input);
    return json({result:{headword:input.headword,model:'deepseek-flash',groups:[{pos:'n.',meanings:['河岸；岸边','银行；金融机构']},{pos:'v.',meanings:['把钱存入银行','使飞机倾斜飞行']}]}});
  }
  if(url!=='/api/analysis')throw new Error('Unexpected network request '+url);
  return new Promise((resolve,reject)=>{
    const record={body:JSON.parse(init.body),signal:init.signal,resolve,reject,aborted:false,stream:null};
    init.signal?.addEventListener('abort',()=>{record.aborted=true;});calls.push(record);
  });
};
const result=(primary,extra={})=>({task:'question',mode:'deepseek',model:'deepseek-flash',title:'剧情回答',primary,source:sentence,range:'第一章',modules:[],evidence:[{id:'c1p2',chapter:0,paragraph:1,text:sampleBook.chapters[0].paragraphs[1],used:true}],...extra});
function App(){
  return <main className="reader-app qa-app" data-reader-theme="paper"><header className="qa-title">Transight <small>阅读助手</small></header>{!mounted?<div className="qa-shelf">书架</div>:<div className="qa-grid"><article className="qa-paper"><p className="chapter-eyebrow">THE UNOPENED LETTER</p><h1>The Letter by the River</h1>{sampleBook.chapters[0].paragraphs.slice(0,4).map((text,index)=><p key={index}>{text}</p>)}</article><aside className="assistant-panel qa-assistant"><div className="assistant-head">阅读助手<small>词典 + AI</small></div>{view==='plot'?<PlotConversation ownerId="qa-plot" active={active} book={sampleBook} sentence={sentence} anchor={anchor} settings={settings} mode="deepseek" model="deepseek-flash" ready settingsBusy={false} onExample={noop} onToggleSpoilers={enabled=>{settings={...settings,spoilerFree:enabled};render();}} onLocate={point=>locations.push(point)}/>:<>{panel==='word'&&<><div className="word-heading"><h2>bank</h2></div><WordDictionaryDefinition dictionaryName="已保存的本地词典" imported result={{definition:{name:'已保存的本地词典',headword:'bank',meaning:'n. 河岸；银行\nv. 将钱存入银行'},busy:false,error:'',headword:'bank',pos:'n.',confirmed:true}}/><WordContextPreview book={sampleBook} anchor={anchor} word="bank"/></>}<AnalysisPanel ownerId="qa-analysis" panel={panel} book={sampleBook} chapter={0} page={0} word="bank" sentence={sentence} anchor={anchor} onExample={noop} onOpenExample={noop} favoriteSentence={false} favoriteBusy={false} onFavoriteSentence={noop} onWordMeaning={noop} onLocate={point=>locations.push(point)}/></>}</aside></div>}</main>;
}
function render(){root.render(<App/>);}
window.qa={calls,dictionaryCalls,locations,
 set(values){if('view'in values)view=values.view;if('active'in values)active=values.active;if('mounted'in values)mounted=values.mounted;if('panel'in values)panel=values.panel;if('anchor'in values)anchor=values.anchor;if('sentence'in values)sentence=values.sentence;if('spoilerFree'in values)settings={...settings,spoilerFree:values.spoilerFree};render();},
 answer(index,primary,extra={}){calls[index].resolve(json({result:result(primary,extra)}));},
 fail(index,message){calls[index].resolve(json({error:message},503));},
 stream(index){calls[index].resolve(new Response(new ReadableStream({start(controller){calls[index].stream=controller;}}),{headers:{'Content-Type':'application/vnd.transight.nearby+ndjson'}}));},
 frame(index,frame){calls[index].stream.enqueue(new TextEncoder().encode(JSON.stringify(frame)+'\n'));},
 finish(index,primary,extra={}){this.frame(index,{result:result(primary,extra)});calls[index].stream.close();},
 close(index){calls[index].stream.close();},
 result
};
render();
`;
fs.rmSync(path.join(directory,'harness.tsx'),{force:true});
fs.writeFileSync(path.join(directory,'harness.jsx'),harness);
await build({entryPoints:[path.join(directory,'harness.jsx')],bundle:true,outfile:path.join(directory,'harness.js'),format:'esm',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},tsconfig:path.resolve('tsconfig.json'),logLevel:'silent'});
const css=await postcss([tailwind()]).process(fs.readFileSync('app/globals.css','utf8'),{from:path.resolve('app/globals.css')});
fs.writeFileSync(path.join(directory,'styles.css'),css.css+`
html,body{height:auto!important;overflow:auto!important;min-height:100%}.qa-app{height:auto!important;min-height:100vh;overflow:visible!important}.qa-title{padding:20px 32px;background:white;border-bottom:1px solid #e1e6dc;font-size:23px;font-weight:650;color:#254b42}.qa-title small{font-size:14px;font-weight:400;margin-left:18px;color:#748071}.qa-grid{display:grid;grid-template-columns:minmax(0,1fr) 400px;max-width:1200px;margin:0 auto;width:100%;min-height:calc(100vh - 74px)}.qa-paper{padding:48px 50px;background:#fcfaf5}.qa-paper h1{font-family:Georgia,serif;font-size:32px;font-weight:400;margin-bottom:30px}.qa-paper>p:not(.chapter-eyebrow){font:20px/1.9 Georgia,serif;margin-bottom:22px}.qa-assistant{position:static!important;transform:none!important;display:block!important;height:auto!important;max-height:none!important;overflow:visible!important;width:auto!important;border-radius:0!important;box-shadow:none!important}.qa-shelf{padding:40px}@media(max-width:640px){.qa-title{padding:16px 20px}.qa-grid{display:block}.qa-paper{display:none}.qa-assistant{padding:20px!important}.qa-app{width:100%}.plot-messages{max-height:510px}}
`);
const server=http.createServer((request,response)=>{
  const filename=path.join(directory,path.basename(new URL(request.url,'http://localhost').pathname));
  if(!fs.existsSync(filename)||!fs.statSync(filename).isFile()){response.setHeader('Content-Type','text/html');response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><div id="root"></div><script type="module" src="/harness.js"></script></html>');return;}
  response.setHeader('Content-Type',filename.endsWith('.css')?'text/css':'text/javascript');response.end(fs.readFileSync(filename));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true});
const shots=[];
try{
 const page=await browser.newPage({viewport:{width:1280,height:1050}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 const draft=page.locator('#plot-question');
 const waitCalls=async count=>page.waitForFunction(n=>window.qa.calls.length===n,count);
 const send=async(text,count)=>{await draft.fill(text);await draft.press('Enter');await waitCalls(count);};
 const answer=async(index,text,extra={})=>{await page.evaluate(({index,text,extra})=>window.qa.answer(index,text,extra),{index,text,extra});await page.getByText(text,{exact:true}).waitFor();};
 await send('她为什么觉得不安？',1);
 assert.deepEqual(await page.evaluate(()=>window.qa.calls[0].body.conversation),[]);
 await draft.fill('我正在编辑下一个问题');
 assert.equal(await page.evaluate(()=>window.qa.calls[0].aborted),false,'Typing a draft aborted the pending answer');
 await page.evaluate(()=>window.qa.stream(0));
 await page.evaluate(()=>window.qa.frame(0,{primary:'她担心信封里的异常线索。'}));
 await page.getByText('她担心信封里的异常线索。',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'查看原文依据'}).count(),0,'Preview must not expose unvalidated evidence');
 await page.evaluate(()=>window.qa.finish(0,'信封没有寄信地址，字迹也不是她哥哥的，这些异常令她不安。',{publicSources:[{title:'作品资料示例',url:'https://example.com/story'}]}));
 await page.getByText('信封没有寄信地址，字迹也不是她哥哥的，这些异常令她不安。',{exact:true}).waitFor();
 assert.equal(await draft.inputValue(),'我正在编辑下一个问题');
 await page.getByRole('button',{name:'查看原文依据'}).click();
 await page.getByText(/回答已引用/).first().waitFor();
 await page.getByRole('button',{name:'在阅读区定位'}).click();
 assert.equal(await page.evaluate(()=>window.qa.locations[0].paragraph),1);
 await page.getByRole('button',{name:'查看网络来源'}).click();
 assert.equal(await page.getByRole('link',{name:'作品资料示例'}).getAttribute('href'),'https://example.com/story');
 await send('那她为什么仍然没有拆开？',2);
 const history=await page.evaluate(()=>window.qa.calls[1].body.conversation);
 assert.equal(history.length,2);assert.equal(history[0].role,'user');assert.equal(history[1].role,'assistant');assert.match(history[1].content,/字迹/);
 await answer(1,'因为她答应过暂时不拆信，承诺使她犹豫。');
 await page.evaluate(()=>window.qa.set({active:false}));
 assert.equal(await page.locator('.plot-conversation').count(),0);
 await page.evaluate(()=>window.qa.set({active:true}));
 await page.getByText('因为她答应过暂时不拆信，承诺使她犹豫。',{exact:true}).waitFor();
 await send('这个承诺意味着什么？',3);
 await page.evaluate(()=>{window.qa.stream(2);window.qa.frame(2,{primary:'已收到但尚未完成的回答'});});
 await page.getByText('已收到但尚未完成的回答',{exact:true}).waitFor();
 await page.getByRole('button',{name:'停止',exact:true}).click();
 assert.equal(await page.getByText('已收到但尚未完成的回答',{exact:true}).count(),1);
 await page.evaluate(()=>window.qa.close(2));
 assert.equal(await page.evaluate(()=>window.qa.calls[2].aborted),true);
 await page.getByText('本次回答已停止，已收到的内容保留，可重试。',{exact:true}).waitFor();
 await page.getByRole('button',{name:'重试回答'}).click();await waitCalls(4);
 await answer(3,'承诺表现了她对哥哥的信任，也构成她此刻的两难。');
 await page.evaluate(()=>window.qa.answer(2,'过期回答不得显示'));await page.waitForTimeout(80);
 assert.equal(await page.getByText('过期回答不得显示',{exact:true}).count(),0);
 assert.equal(await page.locator('.plot-turn').count(),3);
 await send('如果网络中断怎么办？',5);
 await page.evaluate(()=>{window.qa.stream(4);window.qa.frame(4,{primary:'尚未完成的片段'});window.qa.close(4);});
 await page.getByRole('button',{name:'重试回答'}).waitFor();
 assert.equal(await page.getByText('尚未完成的片段',{exact:true}).count(),0,'Malformed stream preview must not appear as a validated answer');
 await page.getByRole('button',{name:'重试回答'}).click();await waitCalls(6);await answer(5,'重试完成，前面的对话仍然保留。');
 // Settings may change from another panel while this request is pending.
 const settingsRequest=await page.evaluate(()=>window.qa.calls.length);
 await send('设置变更期间的提问',settingsRequest+1);
 await page.evaluate(()=>window.qa.set({spoilerFree:true}));
 await page.waitForFunction(index=>window.qa.calls[index].aborted,settingsRequest);
 await page.evaluate(index=>window.qa.answer(index,'已取消的设置请求不得显示'),settingsRequest);
 await page.evaluate(()=>window.qa.set({spoilerFree:false}));
 await page.getByText('提问设置已更改，本次回答已停止，可以重试。',{exact:true}).waitFor();
 assert.equal(await page.getByText('已取消的设置请求不得显示',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'停止',exact:true}).count(),0,'Ignored-abort response left composer stuck busy');
 const shelfTurns=await page.locator('.plot-turn').count();
 const unmountedRequest=await page.evaluate(()=>window.qa.calls.length);
 await send('返回书架期间的提问',unmountedRequest+1);
 await page.evaluate(()=>window.qa.set({mounted:false}));await page.getByText('书架',{exact:true}).waitFor();
 assert.equal(await page.evaluate(index=>window.qa.calls[index].aborted,unmountedRequest),true);
 await page.evaluate(index=>window.qa.answer(index,'已离开阅读页的答案不得显示'),unmountedRequest);

 await page.evaluate(()=>window.qa.set({mounted:true}));await draft.waitFor();assert.equal(await page.locator('.plot-turn').count(),shelfTurns+1,'Returning from shelf must retain the tab-local session');
 // Exercise the actual AnalysisPanel integration, not a duplicate key implementation.
 await page.evaluate(()=>window.qa.set({view:'integrated',panel:'summary'}));
 await page.getByRole('button',{name:'剧情提问',exact:true}).click();
 const integratedRequest=await page.evaluate(()=>window.qa.calls.length);
 await send('她现在知道什么？',integratedRequest+1);await answer(integratedRequest,'她只知道信封异常，还不知道哥哥的处境。');
 await page.getByRole('button',{name:'深度解读',exact:true}).click();
 await page.getByRole('button',{name:'剧情提问',exact:true}).click();
 await page.getByText('她只知道信封异常，还不知道哥哥的处境。',{exact:true}).waitFor();
 await page.evaluate(()=>window.qa.set({panel:'word'}));
 await page.evaluate(()=>window.qa.set({panel:'summary'}));
 await page.getByText('她只知道信封异常，还不知道哥哥的处境。',{exact:true}).waitFor();
 // Spoiler toggles retain turns, while hiding unprotected or later-source answers.
 await page.getByRole('checkbox',{name:/防剧透模式/}).check();
 await page.getByText('防剧透已隐藏可能涉及后文的对话。',{exact:true}).waitFor();
 assert.equal(await page.getByText('她只知道信封异常，还不知道哥哥的处境。',{exact:true}).count(),0);
 let next=await page.evaluate(()=>window.qa.calls.length);
 await send('只看到这里，她为什么迟疑？',next+1);
 assert.deepEqual(await page.evaluate(index=>window.qa.calls[index].body.conversation,next),[],'Unprotected transcript leaked into spoiler-free history');
 await answer(next,'仅根据目前选句，她对信封中的异常有所疑虑。');
 await page.evaluate(()=>window.qa.set({anchor:{start:{chapter:0,paragraph:3,offset:0},end:{chapter:0,paragraph:3,offset:45}},sentence:'Across the river, the old station clock struck nine.'}));
 await page.getByText('仅根据目前选句，她对信封中的异常有所疑虑。',{exact:true}).waitFor();
 await page.evaluate(()=>window.qa.set({anchor:null,sentence:''}));
 await page.getByText('仅根据目前选句，她对信封中的异常有所疑虑。',{exact:true}).waitFor();
 assert.equal(await page.locator('.plot-turn').count(),1,'Clearing selection discarded a protected conversation');
 await page.evaluate(()=>window.qa.set({anchor:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:40}},sentence:'Mara stood on the bank of the river.'}));
 assert.equal(await page.getByText('仅根据目前选句，她对信封中的异常有所疑虑。',{exact:true}).count(),0,'Earlier selection exposed a later-source answer');
 next=await page.evaluate(()=>window.qa.calls.length);
 await send('她站在哪里？',next+1);
 assert.deepEqual(await page.evaluate(index=>window.qa.calls[index].body.conversation,next),[],'Hidden later-source transcript leaked into the earlier request');
 await answer(next,'她站在河岸边，手里拿着一封信。');
 await page.evaluate(()=>window.qa.set({anchor:{start:{chapter:0,paragraph:2,offset:0},end:{chapter:0,paragraph:2,offset:40}},sentence:'She had nearly left it on the kitchen table.'}));
 await page.getByText('仅根据目前选句，她对信封中的异常有所疑虑。',{exact:true}).waitFor();
 await page.getByText('她站在河岸边，手里拿着一封信。',{exact:true}).waitFor();
 assert.equal(await page.locator('.plot-turn').count(),2);
 await page.getByRole('checkbox',{name:/防剧透模式/}).uncheck();
 await page.getByText('她只知道信封异常，还不知道哥哥的处境。',{exact:true}).waitFor();
 assert.equal(await page.locator('.plot-turn').count(),3,'Disabling spoiler protection did not restore retained history');
 // Screenshot real React components with project CSS and mocked, validated responses.
 const desktop=path.join(directory,'plot-conversation-desktop.png');await page.screenshot({path:desktop,fullPage:true});shots.push(desktop);
 await page.setViewportSize({width:390,height:844});
 const mobile=path.join(directory,'plot-conversation-mobile.png');await page.screenshot({path:mobile,fullPage:true});shots.push(mobile);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Mobile plot UI overflows horizontally');
 // Render the actual contextual analysis and AI dictionary integration.
 await page.evaluate(()=>window.qa.set({panel:'word',anchor:{start:{chapter:0,paragraph:0,offset:18},end:{chapter:0,paragraph:0,offset:22}},sentence:''}));
 const wordRequest=await page.evaluate(()=>window.qa.calls.length);
 await page.getByRole('button',{name:'分析文中词义',exact:true}).click();await waitCalls(wordRequest+1);
 await answer(wordRequest,'这里指河岸，描述 Mara 站立的位置。',{task:'word',title:'文中的词义',lexeme:{headword:'bank',pos:'n.'},modules:[{label:'原形与词性',items:[{text:'bank n.',entry:{headword:'bank',pos:'n.'}}]},{label:'为什么用这个词',items:[{text:'与 river 连用，指河流两侧的陆地。'}]}]});
 await page.getByText('常见词义',{exact:true}).waitFor();
 assert.equal(await page.locator('.contextual-word-form strong').textContent(),'bank');
 assert.equal(await page.locator('.contextual-word-form .dictionary-pos').textContent(),'n.');
 assert.equal(await page.locator('.ai-word-dictionary .dictionary-entries li').count(),2);
 assert.equal(await page.locator('.analysis-module').filter({hasText:'原形与词性'}).count(),0,'Legacy lexical module duplicated the contextual entry');
 const wordMobile=path.join(directory,'word-ai-dictionary-mobile.png');await page.screenshot({path:wordMobile,fullPage:true});shots.push(wordMobile);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'Mobile AI dictionary overflows horizontally');
 await page.setViewportSize({width:1280,height:1050});
 const wordDesktop=path.join(directory,'word-ai-dictionary-desktop.png');await page.screenshot({path:wordDesktop,fullPage:true});shots.push(wordDesktop);
 // Ambiguous manual queries must keep the generic noun/verb module.
 const dictionaryRequests=await page.evaluate(()=>window.qa.dictionaryCalls.length);
 await page.evaluate(()=>window.qa.set({anchor:null,sentence:''}));
 const ambiguousRequest=await page.evaluate(()=>window.qa.calls.length);
 await page.getByRole('button',{name:'分析通用词义',exact:true}).click();await waitCalls(ambiguousRequest+1);
 await answer(ambiguousRequest,'这个单词有名词和动词用法，需要结合上下文判断。',{task:'word',title:'通用词义',lexeme:null,modules:[{label:'原形与词性',items:[{text:'bank n.',entry:{headword:'bank',pos:'n.',gloss:'河岸；银行'}},{text:'bank v.',entry:{headword:'bank',pos:'v.',gloss:'把钱存入银行'}}]}]});
 assert.equal(await page.locator('.contextual-word-form').count(),0,'Ambiguous manual query fabricated a unique contextual POS');
 const generic=page.locator('.analysis-module').filter({has:page.getByRole('heading',{name:'原形与词性',exact:true})});
 assert.equal(await generic.count(),1,'Ambiguous noun/verb module was hidden');
 assert.deepEqual(await generic.locator('.dictionary-pos').allTextContents(),['n.','v.']);
 assert.equal(await page.evaluate(()=>window.qa.dictionaryCalls.length),dictionaryRequests,'Unresolved manual lexeme launched an AI dictionary request');
 assert.deepEqual(errors,[],'Unexpected browser runtime errors');
 console.log(JSON.stringify({passed:true,checks:'real React lifecycle, initial/history send, typing while pending, streamed preview/final/evidence, tab retention, stop/stale response/retry, ignored-abort settings change and unmount, truncated stream failure, shelf session retention, actual AnalysisPanel integration, spoiler toggle hide/restore, page/selection retention and safe history filtering, contextual lexeme and AI dictionary layout, ambiguous manual noun/verb preservation',screenshots:shots}));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
