import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchPreviewSample} from './preview/research-sample.mjs';

import {researchFiguresSample} from './preview/research-figures-sample.mjs';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try {
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({channel:'msedge',executablePath:process.env.EDGE_EXECUTABLE});
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(origin)||!route.request().url().startsWith('http')?route.continue():route.abort());
  await page.goto(origin);
  const result=await page.evaluate(async ({reader,encoded,sample,numberedSample})=>{
    const {extractResearchFigures,renderResearchFigure}=await import('/@fs/'+reader+'/lib/research-figures.ts');
    const blob=data=>new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'application/pdf'});
    const file=blob(encoded), progress=[];
    const index=await extractResearchFigures(file,{onProgress:(p,total)=>progress.push([p,total])});
    const ims=[];
    for(const figure of index.figures) {
      const image=await renderResearchFigure(file,figure);
      const preview=new Image();preview.src=image.dataUrl;await preview.decode();
      const pixels=document.createElement('canvas');pixels.width=pixels.height=32;
      const ctx=pixels.getContext('2d');ctx.drawImage(preview,0,0,32,32);
      const channels=ctx.getImageData(0,0,32,32).data;
      let red=0,blue=0;
      for(let n=0;n<channels.length;n+=4) {if(channels[n]-channels[n+2]>100)red++;if(channels[n+2]-channels[n]>100)blue++;}
      ims.push({page:image.page,width:image.width,red,blue,thumbnail:figure.thumbnail?.startsWith('data:image/jpeg;')});
    }
    const samplePlots=[],sampleFigures=[];
    for(const sampleData of [sample,numberedSample]) {
      const previewPdf=blob(sampleData), original=await extractResearchFigures(previewPdf);
      sampleFigures.push(original.figures.map(f=>[f.kind,f.page]));
      for(const figure of original.figures) {
        const full=await renderResearchFigure(previewPdf,figure);
        for(const src of [figure.thumbnail,full.dataUrl]) {
          const img=new Image(); img.src=src; await img.decode();
          const canvas=document.createElement('canvas'); canvas.width=160;canvas.height=100;
          const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,160,100);
          const data=ctx.getImageData(0,0,160,100).data;
          const counts=[[77,128,166],[148,168,115],[178,120,89]].map(rgb=>{
            let count=0;
            for(let i=0;i<data.length;i+=4) if(rgb.every((c,j)=>Math.abs(data[i+j]-c)<19)) count++;
            return count;
          });
          samplePlots.push({counts,region:figure.region});
        }
      }
    }
    const {indexResearchPageImages}=await import('/@fs/'+reader+'/lib/research-figures.ts');
    const numberedFile=blob(numberedSample), layouts=(await extractResearchFigures(numberedFile)).figures;
    const detected=[];
    await indexResearchPageImages(numberedFile,{signal:new AbortController().signal,checked:new Set([3]),layoutFigures:layouts,
      detect:async page=>{
        const plot=layouts[page-1];
        const partial={...plot,region:{...plot.region,width:plot.region.width*.55}};
        return {page,summary:'Test page',hasVisuals:true,figures:page===1?[partial]:[partial,{...plot,label:'Fig. 2b',region:{...plot.region,x:.55,width:.2}}]};
      },checkpoint:async({page},figures)=>detected.push(figures[0].region.width/layouts[page-1].region.width)});
    const cancelled=new AbortController();
    let abortName;
    try {await extractResearchFigures(file,{signal:cancelled.signal,onProgress:p=>{if(p===1)cancelled.abort();}});} catch(error){abortName=error.name;}
    return {figures:index.figures.map(({thumbnail,...f})=>f),scans:index.scannedPages,progress,ims,abortName,samplePlots,sampleFigures,detected};
  },{reader,encoded:researchFiguresSample(true),sample:researchPreviewSample().pdf,numberedSample:researchPreviewSample(true).pdf});
  assert.deepEqual(result.figures.map(f=>[f.kind,f.label,f.page]),[['figure','Fig. 1',1],['figure','Figure 2',1],['table','Table 1',2],['figure','第 4 页插图 1',4]],JSON.stringify(result));
  assert.deepEqual(result.scans,[3]);
  assert.equal(result.figures[0].caption,'Fig. 1. Response in treated cells after twelve hours.');
  assert.deepEqual(result.progress,[[1,4],[2,4],[3,4],[4,4]]);
  assert.equal(result.abortName,'AbortError');
  assert.ok(result.detected[0]>.99 && result.detected[1]<.56,'Restore a partial visual crop only when no adjacent figure is included');
  for(const figures of result.sampleFigures) assert.deepEqual(figures,[['figure',1],['figure',2],['figure',3]]);
  for(const {counts,region} of result.samplePlots) {
    assert.ok(counts.every(count=>count>100),'All three groups must remain visible in both thumbnail and full image: '+JSON.stringify({counts,region}));
    assert.ok(region.x<.11 && region.x+region.width>.9,'The complete axes must remain in the crop');
  }
  for(const [i,f] of result.figures.entries()) {
    assert.ok(result.ims[i].width>=240&&result.ims[i].thumbnail,JSON.stringify(result.ims));
    assert.ok(f.region.height>0&&f.region.width<.6);
  }
  const [left,right,table]=result.figures.map(f=>f.region);
  assert.ok(result.ims[0].red>100 && !result.ims[0].blue && result.ims[1].blue>100 && !result.ims[1].red);
  assert.ok(left.x<.13 && left.x+left.width<.48 && right.x>.52 && right.x+right.width>.74);
  assert.ok(table.x<.09 && table.x+table.width>.41 && table.y<.15 && table.y+table.height>.19);
  console.log('PASS Captioned vector figures, two columns, high-resolution crop content, rule-free table, embedded uncaptioned image, prose, preview PDF, textless page and cancellation.');
  const checkpoints=await page.evaluate(async ({reader,encoded})=>{
    const {indexResearchPageImages}=await import('/@fs/'+reader+'/lib/research-figures.ts');
    const {mergeResearchGuide}=await import('/@fs/'+reader+'/lib/research-guide.ts');
    const file=new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'application/pdf'});
    const checked=new Set([1]), seen=[],saved=[];
    const region={x:.06,y:.1,width:.55,height:.2};
    await indexResearchPageImages(file,{checked,signal:new AbortController().signal,
      async detect(number,image) {
        seen.push([number,Math.max(image.width,image.height),image.region.width,image.dataUrl.startsWith('data:image/jpeg;')]);
        return {page:number, summary:'Local page evidence', hasVisuals:number===3, figures:number===3?[{kind:'figure',label:'',caption:'Scanned chart',region}]:[]};
      },
      async checkpoint({page:number},figures) {
        saved.push([number,figures.length,figures[0]?.thumbnail?.startsWith('data:image/jpeg;')||false]);
      },
    });
    const row=page=>({id:'local-'+page,kind:'figure',label:'Fig. '+page,caption:'Layout candidate',page,region,references:[]});
    const old={version:1,pageCount:3,figures:[row(1),row(2),row(3)],scannedPages:[3],hasText:true,overview:null};
    const first=mergeResearchGuide(old,{...old,visionPages:[2],figures:old.figures.filter(f=>f.page!==2)});
    const newScan={...row(3),id:'vision-3-1'};
    const second=mergeResearchGuide(first,{...old,visionPages:[3],figures:[row(1),row(2),newScan]});
    const restored=mergeResearchGuide(second,old);
    const cancelled=new AbortController();
    let committed=false,abort='';
    try {
      await indexResearchPageImages(file,{checked:new Set(),signal:cancelled.signal,
        detect:async page=>{cancelled.abort();return {page,summary:'Cancelled',hasVisuals:false,figures:[]};},checkpoint:async()=>{committed=true;}});
    } catch(e) {abort=e.name;}
    return {seen,saved,ids:restored.figures.map(f=>f.id),pages:restored.visionPages,abort,committed};
  },{reader,encoded:researchFiguresSample()});
  assert.deepEqual(checkpoints,{seen:[[2,1600,1,true],[3,1600,1,true]],saved:[[2,0,false],[3,1,true]],
    ids:['local-1','vision-3-1'],pages:[2,3],abort:'AbortError',committed:false});
  console.log('PASS Full-page visual input, zero-result checkpoints, scanned original crop, cancellation, disjoint checkpoints and legacy import.');

  // Open the actual design research entry. Its seed runs against a private
  // browser profile, just as it does in the design gallery's iframe.
  const previewUrl=origin+'/?layout=desktop&design=4&reader=research&sample=figures';
  await page.route(previewUrl,async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:(await response.text()).replace('/src/main.tsx','/scripts/preview/research-preview.ts')});
  });
  await page.route('**/__preview/library.zip',route=>route.fulfill({path:path.join(reader,'scripts/fixtures/transight-open-v1.zip')}));
  await page.setViewportSize({width:1440,height:960});
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(previewUrl);
  await button('AI 助读').first().waitFor();
  const prior=await page.evaluate(async reader=>{
    const {localMutate}=await import('/@fs/'+reader+'/lib/local-data/database.ts');
    const key='research:guide:'+new URL(location.href).searchParams.get('paper');
    const owner='design-preview-v4';
    const guide=await localMutate(owner,key,guide=>({...guide,visionPages:[1],figures:guide.figures.map((f,i)=>({
      ...f,id:i===0?'vision-1-1':f.id,region:{...f.region,width:f.region.width*.55},thumbnail:undefined,
    }))}));
    return {key,owner,ids:guide.figures.map(f=>f.id)};
  },reader);
  await page.goto(previewUrl);
  await button('AI 助读').filter({visible:true}).click();
  await page.getByRole('tab',{name:'问答',exact:true}).click();
  await button('选择图表').click();
  async function assertThreeBars(image,label) {
    await image.evaluate(im=>im.decode());
    const encoded=(await image.screenshot()).toString('base64');
    const centers=await page.evaluate(async encoded=>{
      const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
      const pixels=ctx.getImageData(0,0,img.width,img.height).data;
      return [[77,128,166],[148,168,115],[178,120,89]].map(rgb=>{
        let sum=0,count=0;
        for(let i=0;i<pixels.length;i+=4) if(rgb.every((v,k)=>Math.abs(v-pixels[i+k])<18)) {sum+=(i/4)%img.width;count++;}
        return count>2?sum/count:-1;
      });
    },encoded);
    assert.ok(centers[0]>=0&&centers[0]<centers[1]&&centers[1]<centers[2],label+' lost a group: '+centers);
  }
  for(let p=1;p<=3;p++) {
    const row=button('查看 Figure '+p+' · 第 '+p+' 页');
    await assertThreeBars(row.locator('img'),'Directory '+p);
    await row.click();
    await assertThreeBars(page.locator('.research-question-preview img'),'Q&A '+p);
    await assertThreeBars(page.locator('.research-attachment-thumb'),'Attachment '+p);
    await button('放大查看 Figure '+p).click();
    await assertThreeBars(page.locator('.research-figure-lightbox img'),'Lightbox '+p);
    await button('关闭大图').click();
    if(p<3) await button('更换图表').click();
  }
  const upgraded=await page.evaluate(async({reader,prior})=>{
    const {localGet}=await import('/@fs/'+reader+'/lib/local-data/database.ts');
    const guide=await localGet(prior.owner,prior.key);
    return {ids:guide.figures.map(f=>f.id),checked:guide.visionPages};
  },{reader,prior});
  assert.deepEqual(upgraded,{ids:prior.ids,checked:[1]});
  console.log('PASS Design preview repaired cached crops in place. All three plotted groups are visible in every rendered directory thumbnail, Q&A preview, attachment and lightbox.');
} finally {await browser?.close();await server.close();}
