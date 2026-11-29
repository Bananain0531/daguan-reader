import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {deflateSync} from 'node:zlib';
import {build} from 'esbuild';

// Bundle the same local modules used by the native app. All model responses are fixtures.
const source = "export * from './lib/research-vision'; export * from './lib/research-vision-types'; export {buildResearchQuestionRequest} from './lib/research-question'; export {dispatchAssist} from './lib/local-assist/dispatch';";
const {outputFiles} = await build({stdin:{contents:source, resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  bundle:true, format:'esm', platform:'node', write:false, logLevel:'silent'});
const {researchVisionRequestSchema,researchVisionLimits,validateResearchImage,validateVisionAnswer,
  runResearchVision,researchVisionJSON,dispatchAssist,buildResearchQuestionRequest}=await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const fixtureConfig={model:'deepseek-flash'};
const crc=bytes=>{let n=0xffffffff;for(const value of bytes){n^=value;for(let bit=0;bit<8;bit++)n=n&1?(n>>>1)^0xedb88320:n>>>1;}return (n^0xffffffff)>>>0;};
const chunk=(type,data)=>{const length=Buffer.alloc(4);length.writeUInt32BE(data.length);const sum=Buffer.alloc(4);sum.writeUInt32BE(crc(Buffer.concat([Buffer.from(type),data])));return Buffer.concat([length,Buffer.from(type),data,sum]);};
function png(width,height,noise=false){const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;const pixels=Buffer.alloc(height*(1+width*3),128);let state=777;for(let y=0;y<height;y++){pixels[y*(1+width*3)]=0;if(noise)for(let x=1;x<=width*3;x++){state^=state<<13;state^=state>>>17;state^=state<<5;pixels[y*(1+width*3)+x]=state&255;}}return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64');}
const image={dataUrl:png(80,60),width:80,height:60,region:{x:0.2,y:0.3,width:0.4,height:0.3}};
const input={title:'Scanned paper',page:3,image,question:'请解读图表并说明看不清的部分。'};
const answer={title:'图表解读',answer:'图中展示了两组样本。',sections:[{heading:'观察与限制',content:'图注过小，无法确认精确数值。',pages:[3]}],citedPages:[3]};
const requests=[];
let handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
const fetcher=async(url,init)=>{requests.push({url,init,body:JSON.parse(init.body)});return handler(url,init);};
assert.equal(researchVisionRequestSchema.safeParse(input).success,true,'A pure scanned PDF needs no text pages');
assert.deepEqual(validateResearchImage(image),image);
for(const bad of [
  {...input,image:{...image,dataUrl:'https://example.org/image.png'}},
  {...input,image:{...image,dataUrl:'data:image/svg+xml;base64,PHN2Zz4='}},
  {...input,image:{...image,dataUrl:'data:image/gif;base64,R0lGODlh'}},
  {...input,image:{...image,width:8193}},
  {...input,image:{...image,width:8000,height:8000}},
  {...input,image:{...image,region:{x:0.9,y:0,width:0.5,height:1}}},
  {...input,context:'x'.repeat(8001)},
  {...input,history:Array.from({length:5},()=>({role:'user',content:'x'.repeat(3000)}))},
  {...input,apiKey:'browser-secret'},
])assert.equal(researchVisionRequestSchema.safeParse(bad).success,false);
assert.throws(()=>validateResearchImage({...image,width:81}),/实际尺寸/);
assert.throws(()=>validateResearchImage({...image,dataUrl:'data:image/png;base64,'+Buffer.alloc(100).toString('base64')}),/PNG/);
assert.throws(()=>validateResearchImage({...image,dataUrl:'data:image/jpeg;base64,'+Buffer.alloc(100).toString('base64')}),/JPEG/);
const result=await runResearchVision('vision-owner',input,undefined,fetcher,fixtureConfig);
assert.equal(requests.length,1);assert.equal(result.answer,answer.answer);assert.match(result.scope,/第 3 页图表区域/);assert.match(result.scope,/非全文审阅/);
const wire=requests[0];
assert.equal(wire.body.model,'deepseek-flash');
assert.deepEqual(wire.body.thinking,{type:'disabled'});
assert.equal(wire.body.stream,false);
assert.ok(!('max_tokens' in wire.body));
assert.deepEqual(wire.body.response_format,{type:'json_object'});
assert.match(wire.body.messages[1].content[1].text,/图像 1.*PDF 第 3 页.*归一化区域/);
assert.equal(wire.body.messages[1].content[2].type,'image_url');assert.equal(wire.body.messages[1].content[2].image_url.url,image.dataUrl,'Image bytes must be an actual multimodal input, never just serialized text');
const textData=JSON.parse(wire.body.messages[1].content[0].text);assert.deepEqual(textData.allowedPages,[3]);assert.equal(textData.context,'');assert.equal('image' in textData,false);assert.equal(JSON.stringify(textData).includes('base64'),false);
assert.throws(()=>validateVisionAnswer({...answer,citedPages:[4]},input),/未提供/);
assert.throws(()=>validateVisionAnswer({...answer,sections:[{...answer.sections[0],pages:[2]}]},input),/未提供/);
// Earlier picture pixels, not just earlier generated answers, must accompany
// the new image when the user asks to compare figures across physical pages.
const previousImage={...image,width:40,height:30,dataUrl:png(40,30)};
const multi={...input,page:10,context:'Current page caption',previousImages:[{page:3,image:previousImage,context:'Earlier figure caption'},{page:8,image,context:'Another figure caption'}],history:[{role:'assistant',content:'An earlier answer claimed evidence on page 9. This claim is not source evidence.'}],question:'请比较前面两张图与这张图的差别。'};
const multiAnswer={...answer,citedPages:[10,3,8,3],sections:[{...answer.sections[0],pages:[8,3,10]}]};
assert.equal(researchVisionRequestSchema.safeParse(multi).success,true);
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(multiAnswer)}}]});
const multiResult=await runResearchVision('vision-owner',multi,undefined,fetcher,fixtureConfig);
assert.equal(requests.at(-1).body.model,'deepseek-flash');
assert.deepEqual(multiResult.citedPages,[3,8,10]);assert.deepEqual(multiResult.sections[0].pages,[3,8,10]);assert.match(multiResult.scope,/3 张图像.*第 3、8、10 页/);assert.match(multiResult.scope,/仅分析本次实际提供/);
const multiWire=requests.at(-1).body.messages;assert.equal(multiWire.length,2,'All image inputs belong to one user message');
const parts=multiWire[1].content;assert.equal(parts.length,7);assert.deepEqual(parts.filter(part=>part.type==='image_url').map(part=>part.image_url.url),[previousImage.dataUrl,image.dataUrl,image.dataUrl]);
for(const [index,page] of [3,8,10].entries())assert.match(parts[1+index*2].text,new RegExp(`图像 ${index+1}.*PDF 第 ${page} 页.*归一化区域`));
const multiData=JSON.parse(parts[0].text);assert.deepEqual(multiData.allowedPages,[3,8,10]);assert.deepEqual(multiData.imageSources.map(source=>source.page),[3,8,10]);assert.deepEqual(multiData.imageSources.map(source=>source.current),[false,false,true]);assert.deepEqual(multiData.imageSources.map(source=>source.context),['Earlier figure caption','Another figure caption','Current page caption']);assert.equal(JSON.stringify(multiData).includes('base64'),false);assert.match(multiWire[0].content,/历史答案不是证据/);
assert.throws(()=>validateVisionAnswer({...multiAnswer,citedPages:[9]},multi),/未提供/,'History-only page claims never expand allowed image citations');
assert.throws(()=>validateVisionAnswer({...multiAnswer,sections:[{...answer.sections[0],pages:[2]}]},multi),/未提供/);
const samePage={...input,previousImages:[{page:3,image:previousImage}]};assert.deepEqual(validateVisionAnswer(answer,samePage).citedPages,[3]);
assert.equal(researchVisionRequestSchema.safeParse({...multi,previousImages:Array.from({length:8},()=>({page:5,image}))}).success,true,'Up to eight earlier images plus the current image (9 total)');
assert.equal(researchVisionRequestSchema.safeParse({...multi,previousImages:Array.from({length:9},()=>({page:5,image}))}).success,false,'More than nine total images are rejected');
assert.equal(researchVisionRequestSchema.safeParse({...multi,previousImages:[{...multi.previousImages[0],context:'x'.repeat(8001)}]}).success,false);
assert.equal(researchVisionRequestSchema.safeParse({...multi,context:'x'.repeat(8000),previousImages:multi.previousImages.map(source=>({...source,context:'x'.repeat(8000)}))}).success,false,'Aggregate context is at most 16000 characters');
assert.equal(researchVisionRequestSchema.safeParse({...multi,context:'x'.repeat(8000),previousImages:[{...multi.previousImages[0],context:'x'.repeat(8000)}]}).success,true,'Two full allowed context blocks fit exactly');
const largeImage={...image,width:900,height:800,dataUrl:png(900,800,true)};
assert.ok(Buffer.from(largeImage.dataUrl.split(',')[1],'base64').length>researchVisionLimits.imageBytes/2);assert.ok(validateResearchImage(largeImage));
const oversized={...input,image:largeImage,previousImages:[{page:2,image:largeImage}]};
assert.ok(JSON.stringify(oversized).length<researchVisionLimits.requestBytes,'Aggregate image protection must operate before the independent JSON body limit');
assert.equal(researchVisionRequestSchema.safeParse(oversized).success,false,'Individually valid images cannot exceed 4 MB together');
let beforeAggregate=requests.length;await assert.rejects(()=>runResearchVision('vision-owner',oversized,undefined,fetcher,fixtureConfig),error=>error.status===400);assert.equal(requests.length,beforeAggregate);
await assert.rejects(()=>researchVisionJSON({...fixtureConfig,owner:'vision-owner'},'fixture',{},[{page:2,image:largeImage},{page:3,image:largeImage}],undefined,fetcher),error=>error.status===413);assert.equal(requests.length,beforeAggregate,'Low-level multimodal transport also enforces the aggregate byte limit');
await assert.rejects(()=>runResearchVision('vision-owner',{...input,previousImages:[{page:2,image:{...image,width:81}}]},undefined,fetcher,fixtureConfig),/实际尺寸/);assert.equal(requests.length,beforeAggregate,'Every earlier image must pass actual header validation too');
for(const status of [400,401,402,403,429,500,302]){
  handler=async()=>new Response('unsafe echoed key fixture-custom-key and '+image.dataUrl,{status});
  await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher,fixtureConfig),error=>{assert.equal(error.message.includes('fixture-custom-key'),false);assert.equal(error.message.includes('base64'),false);return error.status===(status===429?429:502);});
}
handler=async()=>{throw new Error('Network failure fixture-custom-key '+image.dataUrl);};
await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher,fixtureConfig),error=>error.status===502&&!error.message.includes('fixture-custom-key')&&!error.message.includes('base64'));
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'not json fixture-custom-key'}}]});
await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher,fixtureConfig),error=>error.status===502&&!error.message.includes('fixture-custom-key'));
handler=async()=>Response.json({choices:[{finish_reason:'length',message:{content:JSON.stringify(answer)}}]});await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher,fixtureConfig),/未完整/);
const before=requests.length;
await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher),error=>error.status===401);
await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher,{model:'text-only'}),error=>error.status===400);
const cancelled=new AbortController();
cancelled.abort();
await assert.rejects(()=>runResearchVision('vision-owner',input,cancelled.signal,fetcher,fixtureConfig),error=>error.status===504);
assert.equal(requests.length,before);
console.log('PASS Local figure and multi-image questions, source context, citations, image limits, cancellation and provider errors using synthetic responses.');

const fullPage = {...image, region: {x:0, y:0, width:1, height:1}};
const paperId = 'pdf-' + 'a'.repeat(64);
const pageInput = {documentId:paperId, title:'Synthetic chart paper', page:4, image:fullPage, context:'Synthetic extracted methods paragraph'};
const chart = {kind:'figure', label:'Fig. 2', caption:'Measured responses', region:{x:.1,y:.1,width:.8,height:.3}};
const table = {kind:'table', label:'', caption:'', region:{x:.1,y:.6,width:.8,height:.2}};
const observation = {page:4,summary:'Methods and image evidence from this page.',hasVisuals:true};
let pageAnswer = {...observation, figures:[chart,table]};
const pageCalls = [];
const configuration = {model:'deepseek-flash', maxTokens:1200, request:async(body,signal)=>{
  pageCalls.push({body,signal});
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(pageAnswer)}}]});
}};
const ac = new AbortController();
const detect = (input=pageInput, config=configuration, signal=ac.signal) =>
  dispatchAssist({task:'research-figure-detection',input}, 'synthetic-owner', config, signal);
const detected = await detect();
assert.equal(detected.status,200);
assert.deepEqual(await detected.json(),pageAnswer);
assert.equal(pageCalls.length,1);
assert.equal(pageCalls[0].signal,ac.signal);
const nativeBody = pageCalls[0].body;
assert.equal(nativeBody.images.length,1);
assert.equal(nativeBody.images[0].dataUrl,image.dataUrl);
assert.match(nativeBody.images[0].context,/PDF 第 4 页/);
assert.ok(!('maxTokens' in nativeBody), 'Ignore obsolete output limits');
assert.deepEqual(JSON.parse(nativeBody.prompt),{title:pageInput.title,page:4,context:pageInput.context});
assert.equal(nativeBody.system.includes(paperId),false);
pageAnswer = {...observation,hasVisuals:false,figures:[]};
assert.deepEqual(await (await detect()).json(),pageAnswer,'Blank and text-only pages may have no figures');
const cleanCount = pageCalls.length;
for (const bad of [{...pageInput,image}, {...pageInput,image:{...fullPage,width:81}}, {...pageInput,context:'x'.repeat(8001)}])
  assert.equal((await detect(bad)).status,400);
assert.equal(pageCalls.length,cleanCount,'Invalid images must not bill an attempt');
assert.equal((await detect(pageInput,{...configuration,model:'deepseek-v4-pro'})).status,400);
assert.equal(pageCalls.length,cleanCount,'Retired models cannot start provider requests');
for (const invalid of [
  {page:4,figures:[chart]}, {...observation,hasVisuals:false,figures:[chart]}, {...observation,page:7,figures:[chart]}, {...observation,figures:[{...chart,region:{x:.9,y:.4,width:.4,height:.2}}]},
  {...observation,figures:[{...chart,region:{x:.1,y:.4,width:.00001,height:.1}}]}, {...observation,figures:Array(33).fill(chart)},
]) {
  pageAnswer=invalid;
  const response=await detect();assert.equal(response.status,502);assert.equal((await response.json()).figures,undefined);
}
const late = new AbortController();
const stopped = await detect(pageInput,{...configuration,request:async()=>{
  late.abort();
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({page:4,figures:[chart]})}}]});
}},late.signal);
assert.equal(stopped.ok,false,'A late response after cancellation cannot publish new detections');
console.log('PASS Native page chart detection dispatch, scan image input, provider-managed output length, source page/rectangle validation and cancellation.');

// Capture real BYOK inputs for all four independent attachment combinations.
const attachedImage = {...image,page:3,kind:'region'};
const figureRef = {page:2,text:'Figure 1 shows measured responses in the treated group.'};
// If settings change between preparing the PDF raster and sending it, reject
// the old cache identity before sending a potentially paid page image.
let stalePageRequests = 0;
const stalePage = await dispatchAssist({
  task:'research-document', visualCacheKey:'previous-provider-settings',
  input:{title:'Changed settings test',sources:[{page:1,image:fullPage}]},
},'local-test',{model:'deepseek-flash',request:async()=>{stalePageRequests++;throw Error('Unexpected image request');}});
assert.equal(stalePage.status,409);
assert.equal(stalePageRequests,0);
console.log('PASS Setting changes reject stale PDF page batches before a provider call.');

const researchFigure = {image:attachedImage,entry:{...chart,page:3,label:'Figure 1',references:[figureRef]}};
const attachedSelection = {page:4,text:'Stability was confirmed.\n\nThe population was small.',
  segments:[{page:4,text:'Stability was confirmed.'},{page:5,text:'The population was small.'}],context:'local-only selection context'};
const paperQuestion = {title:'Fixture study',pages:[
  {page:1,text:'The paper investigated control and treatment groups.'},figureRef,
  {page:3,text:'Measured responses.'},{page:4,text:''},{page:5,text:'A small sample.'}
],question:'How strongly does the evidence support the conclusion?'};
const questionCalls = [];
let replyPages = [];
const mockQuestionConfig = {model:'deepseek-flash',request:async body => {
  questionCalls.push(body);
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...answer,sections:[],citedPages:replyPages})}}]});
}};
async function ask(options, citedPages) {
  replyPages = citedPages;
  const {path,body} = buildResearchQuestionRequest({...paperQuestion,...options});
  const reply = await dispatchAssist({task:path.endsWith('/vision')?'research-vision':'research',input:body},'local-test',mockQuestionConfig);
  assert.equal(reply.status,200,JSON.stringify(await reply.clone().json()));
  assert.deepEqual((await reply.json()).result.citedPages,citedPages);
  return {wire:questionCalls.at(-1),prompt:JSON.parse(questionCalls.at(-1).prompt)};
}
const bothAttachments = await ask({figure:researchFigure,selection:attachedSelection},[2,3,4,5]);
assert.deepEqual(bothAttachments.wire.images.map(source=>source.dataUrl),[image.dataUrl]);
assert.deepEqual(bothAttachments.prompt.selection.segments,attachedSelection.segments);
assert.equal('context' in bothAttachments.prompt.selection,false);
assert.ok(bothAttachments.prompt.sourceExcerpts.some(source=>source.page===2&&source.text===figureRef.text));
assert.match(bothAttachments.prompt.imageSources[0].context,/Measured responses/);
const figureOnly = await ask({figure:researchFigure},[2,3]);
assert.equal(figureOnly.prompt.selection,undefined);
const textOnly = await ask({selection:attachedSelection},[4,5]);
assert.ok(!textOnly.wire.images?.length);
assert.deepEqual(textOnly.prompt.selection.segments,attachedSelection.segments);
const prepared = await ask({guide:{figures:[],pageEvidence:[observation]}},[4]);
assert.equal(prepared.prompt.visualEvidence[0].summary,observation.summary);
assert.ok(prepared.prompt.sourceExcerpts.some(p=>p.page===1));
assert.equal(prepared.prompt.visualCoverage.allPagesPrepared,false);
assert.ok(!prepared.wire.images?.length);
const noAttachments = await ask({},[1]);
assert.equal(noAttachments.prompt.selection,undefined);
assert.ok(!noAttachments.wire.images?.length);
const scannedFigure = await ask({figure:{image:attachedImage},pages:[{page:3,text:''}]},[3]);
assert.deepEqual(scannedFigure.prompt.allowedPages,[3]);
assert.deepEqual(scannedFigure.prompt.sourceExcerpts,[]);
const scannedQuote = await ask({selection:attachedSelection,pages:[{page:4,text:''},{page:5,text:''}]},[4,5]);
assert.deepEqual(scannedQuote.prompt.allowedPages,[4,5]);
const oversizedCrop = {...researchFigure,image:{...attachedImage,dataUrl:'data:image/png;base64,'+
  Buffer.alloc(researchVisionLimits.imageBytes + 1).toString('base64')}};
assert.throws(()=>buildResearchQuestionRequest({...paperQuestion,figure:oversizedCrop}),/4 MB/);
assert.throws(()=>buildResearchQuestionRequest({...paperQuestion,figure:researchFigure,
  question:'\u0000'.repeat(Math.ceil(researchVisionLimits.requestBytes/6))}),/图文提问超过容量/);
const unsupported = buildResearchQuestionRequest({...paperQuestion,figure:researchFigure,selection:attachedSelection});
assert.equal(researchVisionRequestSchema.safeParse({...unsupported.body,selection:{page:attachedSelection.page,text:attachedSelection.text,segments:[]}}).success,false);
assert.equal(researchVisionRequestSchema.safeParse({...unsupported.body,sourceExcerpts:[{page:1,text:'z'.repeat(12000)},{page:2,text:'z'.repeat(12000)}]}).success,false);
assert.throws(()=>validateVisionAnswer({...answer,citedPages:[6]},unsupported.body),/未提供/);
const oldTurn = {question:'Earlier question with private attachment',result:{...answer,scope:'test'},sources:[attachedImage],selection:attachedSelection};
const askAgain = props=>buildResearchQuestionRequest({...paperQuestion,messages:[oldTurn],...props}).body;
assert.equal(askAgain({figure:researchFigure,selection:attachedSelection}).history[0].content,oldTurn.question);
for(const props of [{},{figure:researchFigure},{selection:attachedSelection},
  {figure:{image:{...attachedImage,region:{...image.region,x:.3}}},selection:attachedSelection}]) {
  const next = askAgain(props);
  assert.equal(next.history[0].content,oldTurn.question);
  assert.ok(!JSON.stringify(next.history).includes(attachedSelection.text));
  assert.equal(next.previousImages,undefined);
  if (!props.figure) assert.equal(JSON.stringify(next).includes('base64'),false);
  if (!props.selection) assert.equal(next.selection,undefined);
}
const savedGuide={overview:{...answer,title:'此前生成的导读'},figures:[{...researchFigure.entry,id:'test-chart'}]};
for(const options of [{guide:savedGuide},{guide:savedGuide,figure:researchFigure}]){
  const result=await ask(options,[3]);
  assert.match(result.prompt.preparationNotes,/此前生成的导读/);
}
console.log('PASS Unified questions reuse a thread’s history and existing guide across optional quote/crop changes without replaying removed attachments.');
