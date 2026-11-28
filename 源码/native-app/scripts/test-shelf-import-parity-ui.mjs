import assert from 'node:assert/strict';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const nativeRoot=fileURLToPath(new URL('..',import.meta.url)),sourceRoot=path.resolve(nativeRoot,'..').replaceAll('\\','/');
const baseline=process.argv.includes('--baseline');
const resultDir=path.resolve(sourceRoot,'..','.impeccable/review/shelf-import-parity-20261127',baseline?'before':'after');
const modes=[{name:'english',href:'/',selector:'.bookshelf.reading-shelf'},{name:'chinese',href:'/chinese',selector:'.zh-shelf'},{name:'research',href:'/research',selector:'.research-shelf'}];
const dataModule='/@fs/'+sourceRoot+'/lib/local-data/database.ts',metrics=[],external=[],errors=[],pickerChecks=[];
let server,browser;
try{
 await mkdir(resultDir,{recursive:true});
 server=await createServer({root:nativeRoot,configFile:path.join(nativeRoot,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE??'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1399,height:893},reducedMotion:'reduce'});
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&(url.origin!==origin||url.pathname.startsWith('/api/'))){external.push(url.origin+url.pathname);return route.abort();}return route.continue();});
 await context.addInitScript(()=>localStorage.setItem('transight.open.library-selection','qa-shelf-import-parity'));
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin);await page.locator('.bookshelf .shelf-import').waitFor();
 async function moveTo(mode){
  if(!await page.locator(mode.selector).count())await page.locator('nav[aria-label="阅读模式"] a[href="'+mode.href+'"]').click();
  await page.locator(mode.selector+' .shelf-import').waitFor();await page.locator(mode.selector).evaluate(node=>node.scrollTop=0);
 }
 async function appearance(skin,theme,width){
  await page.setViewportSize({width,height:893});
  await page.evaluate(async({sourceRoot,skin,theme,width})=>{
   const db=await import('/@fs/'+sourceRoot+'/lib/local-data/database.ts');const skins=await import('/@fs/'+sourceRoot+'/lib/reader-skins.ts');await skins.saveReaderSkinAppearance(db.activeLocalWorkspace(),{skin,shelfMotion:'off'});
   const {applyReadingAppearance}=await import('/@fs/'+sourceRoot+'/lib/reading-appearance.ts');applyReadingAppearance(theme,theme==='dark',true);
   document.documentElement.dataset.appSkin=skin;document.documentElement.toggleAttribute('data-mobile-layout',width<768);
   window.dispatchEvent(new Event('transight:mobile-layout-change'));await document.fonts.ready;
  },{sourceRoot,skin,theme,width});
 }
 async function measure(mode,state,view,variant){
  const shelf=page.locator(mode.selector);
  await shelf.getByRole('button',{name:view==='cards'?'卡片视图':'表格视图',exact:true}).click();
  await shelf.locator('.shelf-import').scrollIntoViewIfNeeded();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const metric=await shelf.evaluate(node=>{
   const button=node.querySelector('.shelf-import'),heading=node.querySelector('.shelf-heading-import'),grid=node.querySelector('.reading-shelf-grid'),content=node.querySelector('.reading-shelf-content');
   const rect=el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};
   const style=getComputedStyle(button),label=getComputedStyle(button.querySelector('strong'));
   return{add:rect(button),heading:rect(heading),content:rect(content),display:style.display,padding:style.padding,gap:style.gap,border:style.borderRadius,font:label.font,formats:getComputedStyle(button.querySelector('span')).display,
    theme:document.documentElement.dataset.appTheme,skin:document.documentElement.dataset.appSkin,cardCount:node.querySelectorAll('.reading-shelf-card').length,view:node.dataset.shelfView,tableScrollWidth:grid.scrollWidth,tableClientWidth:grid.clientWidth,documentOverflow:document.documentElement.scrollWidth-innerWidth,background:style.backgroundColor,color:label.color};
  });
  metrics.push({mode:mode.name,state,view,variant,...metric});assert.equal(metric.cardCount,state==='empty'?0:2);assert.equal(metric.view,view);assert(metric.heading.height>=40);
  if(!baseline){
   assert.equal(metric.theme,variant.endsWith('dark')?'dark':'light');assert.equal(metric.skin,variant.includes('neon')?'neon-dusk':'summer-coast');
   assert.equal(metric.formats,'block','Formats remain visible');assert.equal(metric.display,'grid');
   assert(Math.abs(metric.add.width-metric.content.width)<=1,'Add button spans available shelf width');assert(metric.documentOverflow<=1,'No body horizontal overflow');
   assert.equal(await shelf.locator('.reading-shelf-grid .shelf-import').count(),0,'Import outside scrollable table');
   for(const peer of metrics.filter(item=>item.variant===variant)){
    for(const key of ['width','height'])assert(Math.abs(peer.add[key]-metric.add[key])<=1,variant+' '+state+' '+mode.name+' '+view+' add.'+key+' differs from '+peer.state+' '+peer.mode+' '+peer.view);
    for(const key of ['width','height'])assert(Math.abs(peer.heading[key]-metric.heading[key])<=1,variant+' header import '+key+' differs');
    for(const key of ['padding','gap','font'])assert.equal(metric[key],peer[key],variant+' '+key+' differs');
   }
   if(view==='table'&&state==='populated'){
    await shelf.locator('.reading-shelf-grid').evaluate(node=>node.scrollLeft=node.scrollWidth);
    const shifted=await shelf.locator('.shelf-import').boundingBox();assert(Math.abs(shifted.x-metric.add.x)<=1&&Math.abs(shifted.width-metric.add.width)<=1,'Table scroll never shifts add button');
    await shelf.locator('.reading-shelf-grid').evaluate(node=>node.scrollLeft=0);
   }
  }
  if(variant==='desktop-coast-light'||(state==='populated'&&variant==='desktop-coast-dark')||(state==='populated'&&view==='table'&&variant==='mobile-coast-light')||(state==='empty'&&view==='table'&&variant==='mobile-neon-dark'))
   await page.screenshot({path:path.join(resultDir,[variant,state,mode.name,view].join('-')+'.png')});
 }
 const variants=[{name:'desktop-coast-light',skin:'summer-coast',theme:'light',width:1399},{name:'desktop-coast-dark',skin:'summer-coast',theme:'dark',width:1399},{name:'mobile-coast-light',skin:'summer-coast',theme:'light',width:375},{name:'mobile-neon-dark',skin:'neon-dusk',theme:'dark',width:375}];
 for(const state of ['empty','populated']){
  if(state==='populated'){
   await page.evaluate(async({dataModule,sourceRoot})=>{
    const db=await import(dataModule),owner=db.activeLocalWorkspace();
    const en=await import('/@fs/'+sourceRoot+'/lib/local-data/library.ts'),zh=await import('/@fs/'+sourceRoot+'/lib/local-data/chinese.ts'),research=await import('/@fs/'+sourceRoot+'/lib/research-storage.ts');
    function pdf(index){
     const stream='BT /F1 18 Tf 50 300 Td (Synthetic paper '+index+') Tj ET';
     const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
     let content='%PDF-1.4\n';const offsets=[];for(const[i,object]of objects.entries()){offsets.push(content.length);content+=(i+1)+' 0 obj\n'+object+'\nendobj\n';}
     const xref=content.length;content+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
     return new File([content],'Synthetic paper '+index+'.pdf',{type:'application/pdf'});
    }
    for(let index=0;index<2;index++){
     const book={id:'synthetic-'+index,title:'Synthetic book '+index,author:'Fixture',format:'TXT',chapters:[{id:'chapter-1',title:'Chapter 1',paragraphs:['An opening passage.','A second paragraph.']}]};
     const file=new Blob(['Chapter 1\nAn opening passage.\nA second paragraph.'],{type:'text/plain'});
     await en.saveLocalBook(owner,book,file);await zh.saveLocalChineseBook(owner,{...book,id:'zh-'+book.id,title:'合成书籍 '+index},file);await research.importResearchPaper(owner,pdf(index));
    }
   },{dataModule,sourceRoot});
   await page.goto(origin);await page.locator('.bookshelf .shelf-import').waitFor();
  }
  for(const variant of variants){await appearance(variant.skin,variant.theme,variant.width);for(const mode of modes){await moveTo(mode);await appearance(variant.skin,variant.theme,variant.width);for(const view of ['cards','table'])await measure(mode,state,view,variant.name);}}
 }
 if(!baseline){
  await appearance('summer-coast','light',1399);
  for(const mode of modes){
   await moveTo(mode);const shelf=page.locator(mode.selector);
   for(const selector of ['.shelf-heading-import','.shelf-import']){
    let chooser;
    if(mode.name==='research'){
      const wait=page.waitForEvent('filechooser');await shelf.locator(selector).click();chooser=await wait;
    }else{
      await shelf.locator(selector).click();const dialog=page.getByRole('dialog',{name:'选择导入方式',exact:true});await dialog.waitFor();
      const wait=page.waitForEvent('filechooser');await dialog.getByRole('button',{name:'导入书籍 直接开始阅读',exact:true}).click();chooser=await wait;
      await dialog.waitFor({state:'hidden'});
    }
    const accept=await chooser.element().getAttribute('accept');assert(accept?.includes('pdf'));pickerChecks.push({mode:mode.name,selector,accept});await chooser.setFiles([]);
   }
   await shelf.locator('.shelf-import').focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');
   const focus=await shelf.locator('.shelf-import').evaluate(node=>({active:document.activeElement===node,outline:getComputedStyle(node).outlineStyle,width:parseFloat(getComputedStyle(node).outlineWidth)}));
   assert(focus.active&&focus.outline!=='none'&&focus.width>=2,'Visible keyboard focus: '+JSON.stringify(focus));
  }
 }
 assert.equal(external.length,0,'No external requests or model calls');assert.deepEqual(errors,[]);
 await rm(path.join(resultDir,'failure.json'),{force:true});
 await writeFile(path.join(resultDir,'report.json'),JSON.stringify({status:baseline?'BASELINE':'PASS',cases:metrics.length,pickerChecks,external,errors,metrics},null,2));
 console.log(JSON.stringify({status:baseline?'BASELINE':'PASS',cases:metrics.length,pickerChecks:pickerChecks.length,resultDir,measurements:metrics.slice(0,6).map(({mode,view,add})=>({mode,view,width:add.width,height:add.height}))},null,2));
}catch(error){await mkdir(resultDir,{recursive:true});await writeFile(path.join(resultDir,'failure.json'),JSON.stringify({error:String(error),stack:error.stack,pickerChecks,external,errors,metrics},null,2));throw error;}
finally{await browser?.close();await server?.close();}

