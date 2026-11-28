import {readPdfTextContent} from '../../../lib/pdf-text-content';
// Only loaded by scripts/preview-research.mjs, never by the release entry.
import {initializeLocalLibrary} from '../../src/native-folder';
import {useBrowserLibrary} from '../../../lib/local-data/disk-library';
import {importResearchPaper} from '../../../lib/research-storage';
import {researchTranslationPageText} from '../../../lib/research-translation-layout';
import {buildResearchTranslationBlocks} from '../../../lib/research-translation-blocks';
import {saveResearchTranslationIdentity,saveResearchTranslationCache} from '../../../lib/research-translation-cache';
import {localProviderConfig} from '../../../lib/local-assist/connection';
import {researchTranslationIdentity} from '../../../lib/research-translation-service';
import {setWorkspaceSession} from '../../../lib/reading-workspace-session';
import {localGet,localScanPage} from '../../../lib/local-data/database';
import {saveLocalBook,saveLocalPosition} from '../../../lib/local-data/library';
import {saveLocalChineseBook} from '../../../lib/local-data/chinese';
import {loadEnglishAnnotations, mutateEnglishAnnotations} from '../../../lib/local-data/english-annotations';
import {sampleBook} from '../../../lib/sample-book';
import {chineseSample} from '../../../lib/chinese-sample';
import {restoreLocalArchive} from '../../../lib/local-data/backup-archive';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import {previewCropContainsAxes} from './research-sample.mjs';
import type {ResearchGuide} from '../../../lib/research-guide';

async function start(){
  const root=document.getElementById('root')!;
  root.textContent='正在准备双文档预览…';
  const query = new URLSearchParams(location.search);
  const figuresPreview=query.get('sample')==='figures';
  const sample: {pdf:string;translations:Record<string,string>} = figuresPreview
    ? (await import('./research-sample.mjs')).researchPreviewSample(true)
    : await (await fetch('/__preview/document.json')).json();
  const previewLayout = query.get('layout') || sessionStorage.getItem('transight:preview-layout');
  if (query.has('layout')) sessionStorage.setItem('transight:preview-layout',query.get('layout')!);
  if (query.has('design')) sessionStorage.setItem('transight:preview-design',query.get('design')!);
  const mobile = previewLayout === 'phone';
  const libraryPreview = mobile || previewLayout === 'desktop';
  if (mobile) document.documentElement.setAttribute('data-mobile-preview', '');
  const previewDesign = query.get('design') || sessionStorage.getItem('transight:preview-design');
  const redesign = previewDesign === '2' || previewDesign === '3' || previewDesign === '4';
  const empty=libraryPreview&&query.get('empty')==='1';
  const owner=empty?'empty-shelf-preview-v1':libraryPreview?(redesign?(previewDesign==='4'?'design-preview-v4':previewDesign==='3'?'design-preview-v3':'design-preview-v2'):'phone-reading-preview-v1'):'research-independent-preview-v1';
  await initializeLocalLibrary();
  if(empty){
    useBrowserLibrary(owner);
    history.replaceState(null,'','/');
    await import('../../src/main');
    document.title='大观阅读器 · 空书架预览';
    return;
  }
  if (libraryPreview && !(await localScanPage(owner, '', undefined, 1)).length) {
    const response = await fetch('/__preview/library.zip');
    if (!response.ok) throw new Error('请使用手机界面预览入口。');
    await restoreLocalArchive(owner, [new File([await response.blob()], 'transight-open-v1.zip')]);
  }
  if (libraryPreview) {
    if (!await localGet(owner, 'english:entry:' + sampleBook.id)) await saveLocalBook(owner, sampleBook);
    if (!await localGet(owner, 'chinese:state:' + chineseSample.id)) await saveLocalChineseBook(owner, chineseSample);
    const demoRecordsKey = 'transight:phone-preview:english-records-v1:' + owner;
    if (!localStorage.getItem(demoRecordsKey)) {
      const {contentRevision} = await loadEnglishAnnotations(owner, sampleBook);
      const paragraph = sampleBook.chapters[0].paragraphs[0];
      const end = paragraph.indexOf('. ') + 1 || paragraph.length;
      const now = Date.now();
      await mutateEnglishAnnotations(owner, sampleBook, contentRevision, items => items.length ? items : [
        {id:'preview-english-note', kind:'note', contentRevision, color:'yellow',
          range:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:end},text:paragraph.slice(0,end)},
          note:'开头用一封没有拆开的信，把悬念留在了河边。', createdAt:now, updatedAt:now},
        {id:'preview-english-bookmark', kind:'bookmark', contentRevision, color:'green',
          position:{chapter:1,paragraph:0,offset:0}, note:'', createdAt:now-1000, updatedAt:now-1000},
      ]);
      localStorage.setItem(demoRecordsKey, '1');
    }
  }
  if (libraryPreview && redesign && !await localGet(owner, 'chinese:file:' + chineseSample.id)) {
    const original = chineseSample.chapters.map(chapter => chapter.title+'\n'+chapter.paragraphs.join('\n\n')).join('\n\n');
    await saveLocalChineseBook(owner,chineseSample,new Blob([original],{type:'text/plain'}));
  }
  // Design preview fixtures are opt-in and never imported by the release entry.
  if (libraryPreview && redesign && !await localGet(owner, 'notes:design-fixture-v2')) {
    const demoBooks = [
      {id:'design-noticing', title:'The Slow Art of Noticing', author:'合成示例 · 日常观察'},
      {id:'design-north', title:'Letters from the North', author:'合成示例 · 书信集'},
    ];
    for (const demo of demoBooks) {
      const paragraphs = ['This is a synthetic book for the local interface preview. No real library is used.',
        'A reader stops beside the window. There is time to notice the changing light, and time to return to the same sentence.'];
      await saveLocalBook(owner, {...demo,format:'TXT',chapters:[{id:'chapter-1',title:'A quieter morning',paragraphs}]},new Blob([paragraphs.join('\n\n')],{type:'text/plain'}));
    }
    for (const [index,title] of ['山间来信','日常观察手记'].entries()) {
      const paragraphs=['这是用于新版界面预览的合成书籍，不包含真实用户资料。','翻开书页，窗外的风声渐渐远了。读过的位置会保留，下一次仍可以从这里继续。'];
      await saveLocalChineseBook(owner,{id:'design-chinese-'+index,title,author:'合成示例',format:'TXT',chapters:[{id:'chapter-1',title:'第一章',paragraphs}]},new Blob([paragraphs.join('\n\n')],{type:'text/plain'}));
    }
    await saveLocalPosition(owner,sampleBook,{chapter:1,page:0,paragraph:0,offset:0});
    const db = await import('../../../lib/local-data/database');
    await db.localSet(owner,'notes:design-fixture-v2',{synthetic:true});
  }
  const bytes=Uint8Array.from(atob(sample.pdf),c=>c.charCodeAt(0));
  const sampleFile=new File([bytes],figuresPreview?'图表精读 · 预览示例.pdf':'双文档独立阅读 · 预览示例.pdf',{type:'application/pdf'});
  const paper=await importResearchPaper(owner,sampleFile);
  if (redesign) {
    const {researchGuideKey,indexFigureReferences}=await import('../../../lib/research-guide');
    const key=researchGuideKey(paper.id);
    const cached=await localGet<ResearchGuide>(owner,key);
    // The seed PDFs have a single full-width plot per page. Preserve other
    // cached results, including a model's independently identified panels.
    const clippedCharts=(guide:ResearchGuide)=>guide.figures.filter(f=>f.kind==='figure' &&
      guide.figures.filter(other=>other.page===f.page).length===1 && !previewCropContainsAxes(f.region));
    if (!cached || clippedCharts(cached).length) {
      const {extractResearchFigures}=await import('../../../lib/research-figures');
      const {saveResearchGuide}=await import('../../../lib/research-guide-store');
      const {figures,pages,scannedPages}=await extractResearchFigures(sampleFile);
      if (!cached) await saveResearchGuide(owner,paper.id,{
        version:1, pageCount:pages.length, hasText:pages.some(page=>page.text.trim()),
        figures:indexFigureReferences(figures,pages), scannedPages, overview:null,
      },new AbortController().signal);
      else {
        const {localMutate}=await import('../../../lib/local-data/database');
        await localMutate<ResearchGuide>(owner,key,current=>{
          if (!current) return current;
          const clipped=new Set(clippedCharts(current).map(f=>f.id));
          return {...current,figures:current.figures.map(f=>{
            const plot=clipped.has(f.id) && figures.find(item=>item.page===f.page && previewCropContainsAxes(item.region));
            return plot?{...f,region:plot.region,thumbnail:plot.thumbnail}:f;
          })};
        });
      }
    }
  }
  pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs?v=legacy-'+pdfjs.version;
  const pdf=await pdfjs.getDocument({data:bytes.slice(),useSystemFonts:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/'}).promise;
  const pages=[];
  for(let page=1;page<=pdf.numPages;page++){const sheet=await pdf.getPage(page),content=await readPdfTextContent(sheet);pages.push({page,text:researchTranslationPageText(content.items.filter(item=>'str'in item),sheet.getViewport({scale:1}).width)});}
  await pdf.destroy();
  const identity=await researchTranslationIdentity(await localProviderConfig(owner,'research-identity'));
  const source=await buildResearchTranslationBlocks(pages,3);
  await saveResearchTranslationIdentity(owner,paper.id,identity);
  const normalized=(s:string)=>s.replace(/\s+/g,' ').trim();
  const entries=Object.entries(sample.translations);
  for(let i=0;i<source.blocks.length;i+=12){
    await saveResearchTranslationCache(owner,paper.id,identity.cacheKey,source.blocks.slice(i,i+12).map(block=>({...block,translation:entries.filter(([en])=>normalized(block.text).includes(normalized(en))).sort(([a],[b])=>normalized(block.text).indexOf(normalized(a))-normalized(block.text).indexOf(normalized(b))).map(([,zh])=>zh).join('\n')||'本地双文档阅读预览样本。',continuityVersion:2})));
  }
  setWorkspaceSession(owner,'research',paper.id,paper.id,{selection:null,candidate:null,collecting:false,tab:'selection',result:null,overview:null,imageSelection:null,imageQuestion:'',imageMessages:[],imageMemory:[],question:'',messages:[],note:'',documentProgress:{phase:'idle'},assistantOpen:false,translationOpen:true,translationMode:mobile?'original':'comparison',comparisonCollapsed:false});
  useBrowserLibrary(owner);
  // The gallery writes appearance only to this isolated synthetic workspace.
  const {readerSkins,readerPapers,defaultReaderSkinState,saveReaderSkinAppearance} = await import('../../../lib/reader-skins');
  const previewSkin = readerSkins.find(item => item.id === query.get('skin'));
  if (libraryPreview && query.has('skin')) await saveReaderSkinAppearance(owner,{skin:previewSkin?.id ?? defaultReaderSkinState.skin,shelfMotion:'off'});
  const previewPaper = readerPapers.find(item => item.id === query.get('readingPaper'));
  if (libraryPreview && previewPaper) await saveReaderSkinAppearance(owner,{paper:previewPaper.id});
  const previewTheme = query.get('theme');
  if (libraryPreview && (previewTheme === 'light' || previewTheme === 'paper' || previewTheme === 'dark')) {
    const {localMutate} = await import('../../../lib/local-data/database');
    const {freshReadingPreferences} = await import('../../../lib/reading-preferences-types');
    await localMutate<import('../../../lib/reading-preferences-types').ReadingPreferencesSnapshot>(owner,'preferences:reading',saved => ({
      preferences:{...(saved?.preferences ?? freshReadingPreferences()),appearance:{...(saved?.preferences ?? freshReadingPreferences()).appearance,theme:previewTheme}},
      revision:(saved?.revision ?? 0)+1,legacyAdopted:saved?.legacyAdopted ?? false,
    }));
    const {applyReadingAppearance} = await import('../../../lib/reading-appearance');
    applyReadingAppearance(previewTheme,false,true);
  }
  const requested = query.get('reader');
  // Keep an explicitly opened paper across refresh/HMR. The seeded sample is
  // only the initial fallback, not a reason to replace the user's document.
  const keepReader = !libraryPreview && ['/', '/chinese', '/research'].includes(location.pathname);
  const startPath = keepReader || libraryPreview && !query.has('layout') ? location.pathname + location.search : mobile && requested === 'novel'
    ? '/chinese?book=' + encodeURIComponent(chineseSample.id)
    : libraryPreview && requested !== 'research' ? '/' : '/research?paper=' + encodeURIComponent(paper.id);
  history.replaceState(null, '', startPath);
  await import('../../src/main');
  document.title=libraryPreview?'大观阅读器 · 预览':'大观阅读器 · 双文档独立操作预览';
}
start().catch(error=>{const root=document.getElementById('root');if(root)root.textContent='预览准备失败：'+String(error);console.error(error);});
