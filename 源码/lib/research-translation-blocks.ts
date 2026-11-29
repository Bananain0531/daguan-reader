import {researchTranslationBlockId,researchTranslationHash,researchTranslationLimits,type ResearchTranslationDocument,type ResearchTranslationPage} from './research-translation-types';

/** Partition the actual page text exactly; no summary, trim or document excerpt. */
export async function buildResearchTranslationBlocks(pages:ResearchTranslationPage[],pageCount:number):Promise<ResearchTranslationDocument>{
  if(!Number.isInteger(pageCount)||pageCount<1||pageCount>researchTranslationLimits.pages)throw new Error('文献页数无效，请等待原文加载完成。');
  if(!Array.isArray(pages)||pages.some(page=>!Number.isInteger(page.page)||page.page<1||page.page>pageCount||typeof page.text!=='string')||new Set(pages.map(page=>page.page)).size!==pages.length)throw new Error('原文页码或文字无效，请重新打开文献。');
  if(pages.some(page=>page.imageTextStart!==undefined&&(!Number.isInteger(page.imageTextStart)||page.imageTextStart<0||page.imageTextStart>page.text.length)))throw new Error('图片文字位置无效，请重新打开文献。');
  if(pages.reduce((n,page)=>n+page.text.length,0)>researchTranslationLimits.documentCharacters)throw new Error('文献文字超过处理上限，请拆分文献后翻译。');
  const byPage=new Map(pages.map(page=>[page.page,page.text])),imageStarts=new Map(pages.map(page=>[page.page,page.imageTextStart])),blocks:ResearchTranslationDocument['blocks']=[],blockedPages:number[]=[];
  for(let page=1;page<=pageCount;page++){
    const text=byPage.get(page)||'';
    if(!text.trim()){blockedPages.push(page);continue;}
    // Explicit paragraphs are layout anchors. Never merge them merely to fill
    // the model's character budget; each separator belongs to its preceding
    // paragraph, and a long paragraph may still require several bounded blocks.
    const paragraphs:Array<{end:number;separatorStart:number}>=[];
    for(const match of text.matchAll(/\n\s*\n/g))paragraphs.push({end:match.index!+match[0].length,separatorStart:match.index!});
    if(!paragraphs.length||paragraphs[paragraphs.length-1].end<text.length)paragraphs.push({end:text.length,separatorStart:text.length});
    let start=0,index=0;
    for(const paragraph of paragraphs)while(start<paragraph.end){
      let end=Math.min(paragraph.end,start+researchTranslationLimits.blockCharacters);
      if(end<paragraph.end){
        const separatorLength=paragraph.end-paragraph.separatorStart;
        // For ordinary short separators, keep the entire separator with the
        // final piece of text rather than slicing a double newline in half.
        if(end>paragraph.separatorStart&&separatorLength<researchTranslationLimits.blockCharacters&&paragraph.separatorStart>start)end=paragraph.separatorStart-1;
        if(/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end--;
        // A separator almost as large as the limit may leave no preceding
        // code point in this piece; retain bounded progress in that edge case.
        if(end<=start){end=Math.min(paragraph.end,start+researchTranslationLimits.blockCharacters);if(/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end--;}
        const part=text.slice(start,end),boundaries=[...part.matchAll(/[.!?。！？](?:[\s\n]|$)/g)];
        const preferred=boundaries.map(match=>(match.index||0)+match[0].length).filter(at=>at>=part.length*.5).pop();if(preferred)end=start+preferred;
      }
      const part=text.slice(start,end),sourceHash=await researchTranslationHash(part);
      const imageStart=imageStarts.get(page);
      blocks.push({id:researchTranslationBlockId(page,index,sourceHash),page,index,text:part,sourceHash,...(imageStart!==undefined&&start>=imageStart?{flow:'image' as const}:{})});index++;start=end;
    }
  }
  return {blocks,blockedPages,totalPages:pageCount,sourceHash:await researchTranslationHash(JSON.stringify([pageCount,[...byPage.entries()].sort((a,b)=>a[0]-b[0])]))};
}
