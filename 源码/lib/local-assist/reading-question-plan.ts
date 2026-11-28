import type {ReaderBook} from '../sample-book';
import type {Boundary} from './retrieval-core';

export type ReadingQuestionPlan={
  kind:'general'|'overview'|'synthesis'|'focused';
  /** An intent never widens the caller's spoiler/reading boundary. */
  scope:'allowed'|'chapter'|'local';
  comprehensive:boolean;
  inherited:boolean;
};
export type QuestionPassage={id:string;chapter:number;paragraph:number;start:number;end:number;text:string};
/** Casual whole-book introductions do not authorize an exhaustive model scan. */
export function isExhaustiveReadingQuestion(question:string){
  const exhaustive=/逐章.{0,12}(?:详细|完整|全面|梳理|总结|解读)|(?:详细|完整|全面).{0,12}逐章|(?:统计|列出|查找|找出|检索).{0,12}(?:所有|全部|每一|每个)|(?:所有|全部|每一|每个).{0,12}(?:出现次数|逐一分析|完整列出)|\b(?:exhaustive|chapter[- ]by[- ]chapter)\b|\b(?:list|count|find)\b.{0,24}\b(?:all|every)\b/i;
  // A rejected detailed workflow must not accidentally start that workflow.
  // Separate contrasting clauses so a later affirmative request still counts.
  return question.normalize('NFKC').split(/[，,;；。.!?！？\n]+|而是|但是|不过|改为|\b(?:but|instead)\b/i).some(clause=>{
    const affirmative=clause.replace(/(?:不要|不用|无需|不必|不需要|禁止|别|不是要|并非要|\b(?:don['’]t|do not|no need to|without)\b)[\s\S]*$/i,'');
    return exhaustive.test(affirmative);
  });
}
export const questionDirectLimits={characters:28_000,estimatedTokens:10_000,sources:300} as const;
export const questionGroupLimits={characters:24_000,estimatedTokens:8_000,sources:200} as const;
const passageOverheadTokens=20;

const whole=/全(?:书|文|篇)|整(?:本|部|篇)|贯穿|通篇|从头到尾|跨章|不同章节|\b(?:whole|entire)\s+(?:book|novel|story|text|work)|throughout|across\s+(?:the\s+)?chapters|from\s+(?:the\s+)?beginning\s+to\s+(?:the\s+)?end/i;
const chapter=/本章|这一章|这章|当前章|本回|这一回|\b(?:this|current)\s+chapter\b/i;
const local=/这(?:一)?(?:段|句|页)|此(?:段|句|处)|选文|所选|眼前|刚才那句|\b(?:this|selected|quoted)\s+(?:passage|sentence|paragraph|excerpt)|\b(?:here|in this scene)\b/i;
const localOnly=/(?:只|仅|单独).{0,8}(?:这(?:一)?(?:段|句|页)|此处|选文|所选)|\b(?:only|just)\b.{0,30}(?:passage|sentence|paragraph|excerpt)/i;
const summary=/概括|总结|梗概|概览|概要|大意|内容提要|主要内容|主要情节|主要观点|\b(?:summary|summari[sz]e|overview|synopsis|outline)\b|\bmain\s+(?:idea|events|argument|content)\b/i;
const about=/(?:讲述|描述|讨论|探讨|讲|写|说|谈)(?:的|了|的是|到|些|是关于|一个|一段|的主要内容|的是怎样的){0,3}\s*(?:什么|啥|哪些|怎样)|(?:主要|大致|大概).{0,5}(?:内容|讲|写|讲述|观点|论点)|\bwhat\b.{0,65}\b(?:book|novel|story|work|text)\b.{0,12}\babout\b|\bwhat\b.{0,12}\bis\s+(?:it|this)\s+about\b/i;
const book=/这本|本书|书中|这部|这篇|作品|小说|故事|文章|全书|全文|整本|《[^》]{1,100}》|\b(?:book|novel|story|work|text)\b/i;
const detailActor=/(?:他|她|他们|她们|那个人|这个人|人物|角色).{0,8}(?:说|做|写|讲|发现|回答)|\b(?:he|she|they|character)\b.{0,15}\b(?:say|said|do|did|write|wrote)\b/i;
const synthesis=/主题|主旨|核心(?:论点|思想|问题)|中心(?:思想|论点)|人物(?:成长|发展|关系|变化|弧光)|性格(?:变化|发展)|叙事结构|论证(?:结构|脉络)|观点(?:演变|脉络)|伏笔.{0,8}(?:回收|呼应)|\bthemes?\b|\bcentral\s+(?:arguments?|ideas?)\b|\bcharacter\s+(?:arcs?|development|relationships)\b|\b(?:narrative|argumentative)\s+structure\b/i;
const analysis=/分析|如何|比较|变化|影响|线索|解释|关系|发展|对照|为什么|\b(?:compare|analy[sz]e|evolve|develop|change|why|how)\b/i;
const exhaustive=/(?:列出|梳理|整理|统计|找出).{0,12}(?:所有|全部|每一|每个)|(?:所有|全部|每一|每个).{0,12}(?:人物|事件|线索|证据|提及)|\b(?:list|find|count|trace)\b.{0,20}\b(?:all|every)\b/i;
const general=/你(?:是(?:什么|哪个)(?:模型|助手)|用的(?:什么|哪个)模型|叫什么|能做什么|有哪些功能)|你的(?:模型|身份|功能|名字)|(?:帮助|教|告诉)我.{0,5}(?:使用|操作)(?:阅读器|软件)|^(?:你好|您好|谢谢|好的|hello|hi|thanks)[!！。,.，\s]*$|\b(?:what model are you|which model are you|who are you|what can you do|how to use (?:this|the) (?:app|reader))\b|(?:总结|概括).{0,8}(?:聊天|对话)|\b(?:summari[sz]e|summary of)\b.{0,20}\b(?:our|this)\s+(?:chat|conversation)\b/i;
const followUp=/^(?:(?:那|那么|再|请|能否|可以)?(?:详细|具体)(?:一点|说说|解释一下|解释|展开|讲讲)?|(?:再|请)?(?:展开|继续)(?:说说|讲讲|分析|解释|一下)?|(?:那|那么)?(?:后来|之后|结局|全书|整本书|他|她|它)?呢|(?:这本|整本|全)?(?:书|原文|文中|后面|后文)(?:里|中)?(?:没有|没|有)?(?:写|提|提到|讲|说|解释|交代)(?:到|过|吗|么)?|真的(?:没有|没写|没提)(?:吗|么)?|具体是怎么(?:回事|来的|说的)|tell me more|more details|go on|elaborate|and then|doesn['’]t the book (?:say|mention|explain)|is it not in the book)[？?。.!！\s]*$/i;

function classifyCurrent(question:string):ReadingQuestionPlan{
  const q=question.normalize('NFKC').trim().replace(/(?:不要|不用|无需|不必|不是|别)(?:概括|总结|分析|解读)?\s*(?:全书|全文|整本书|整部作品)|\bnot\s+(?:the\s+)?(?:whole|entire)\s+(?:book|novel|work)\b/gi,''),hasWhole=whole.test(q),hasChapter=chapter.test(q),hasLocal=local.test(q);
  const focused:ReadingQuestionPlan={kind:'focused',scope:'local',comprehensive:false,inherited:false};
  if(localOnly.test(q)||hasLocal&&!hasWhole&&!hasChapter)return focused;
  if(general.test(q)&&!hasWhole&&!hasChapter&&!book.test(q))return {...focused,kind:'general'};
  const standaloneAbout=/^(?:请|简单|简要|大致|主要|大概|它)?\s*(?:讲|写|说)(?:了|的是|的)?什么[？?。\s]*$|\bwhat\s+is\s+(?:it|this)\s+about\b/i.test(q);
  const introduction=/(?:介绍|讲讲)|\b(?:introduce|tell me about)\b/i.test(q)&&book.test(q);
  const overview=summary.test(q)||introduction||about.test(q)&&!detailActor.test(q)&&(book.test(q)||standaloneAbout||/^(?:主要|大致|大概)/.test(q));
  const globalAnalysis=synthesis.test(q)||exhaustive.test(q)||hasWhole&&analysis.test(q);
  if(overview||globalAnalysis)return {kind:overview?'overview':'synthesis',scope:hasChapter&&!hasWhole?'chapter':'allowed',comprehensive:true,inherited:false};
  if(hasWhole&&/呢[？?]?\s*$/.test(q))return {kind:'overview',scope:'allowed',comprehensive:true,inherited:false};
  return hasChapter&&!hasWhole?{...focused,scope:'chapter'}:focused;
}

/** Cheap intent families, not a title/keyword match or an extra model call.
 * History can resolve a short continuation but never override a new question. */
export function classifyReadingQuestion(question:string,historyQuestions:readonly string[]=[]):ReadingQuestionPlan{
  const current=classifyCurrent(question);
  if(current.kind!=='focused'||question.trim().length>60||!followUp.test(question.trim()))return current;
  for(const previous of historyQuestions.slice(-2).reverse()){
    const prior=classifyCurrent(previous);
    if(prior.kind!=='general')return {...prior,inherited:true};
  }
  return current;
}

/** Conservative Chinese/English estimate; provider tokenizers differ. */
export function estimateQuestionTokens(text:string){
  const cjk=(text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)||[]).length;
  return Math.ceil(cjk*1.1+(text.length-cjk)/3.5);
}
function passageTokens(passage:Pick<QuestionPassage,'text'>){return estimateQuestionTokens(passage.text)+passageOverheadTokens;}
export function measureQuestionCoverage(passages:readonly QuestionPassage[]){
  const characters=passages.reduce((sum,p)=>sum+p.text.length,0),estimatedTokens=passages.reduce((sum,p)=>sum+passageTokens(p),0),sourceCount=passages.length;
  return {characters,estimatedTokens,sourceCount,canReadDirectly:sourceCount>0&&characters<=questionDirectLimits.characters&&estimatedTokens<=questionDirectLimits.estimatedTokens&&sourceCount<=questionDirectLimits.sources};
}
export function canReadQuestionDirectly(passages:readonly QuestionPassage[]){return measureQuestionCoverage(passages).canReadDirectly;}

function safeEnd(text:string,end:number){return end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]||'')?end-1:end;}
function splitPassage(source:Pick<QuestionPassage,'chapter'|'paragraph'|'start'|'text'>):QuestionPassage[]{
  const output:QuestionPassage[]=[];let offset=0;
  while(offset<source.text.length){
    let end=safeEnd(source.text,Math.min(source.text.length,offset+8000));
    if(estimateQuestionTokens(source.text.slice(offset,end))+passageOverheadTokens>questionGroupLimits.estimatedTokens){
      let low=offset+1,high=end;
      while(low<high){const mid=Math.ceil((low+high)/2);if(estimateQuestionTokens(source.text.slice(offset,mid))+passageOverheadTokens<=questionGroupLimits.estimatedTokens)low=mid;else high=mid-1;}
      end=safeEnd(source.text,low);
    }
    if(end<source.text.length){
      const candidate=source.text.slice(offset,end);let natural=-1;
      for(const match of candidate.matchAll(/[。！？；\n]|[.!?](?:\s|$)/g))natural=match.index!+match[0].length;
      if(natural>=candidate.length*.6)end=offset+natural;
      else{const space=candidate.lastIndexOf(' ');if(space>=candidate.length*.8)end=offset+space+1;}
    }
    const text=source.text.slice(offset,end),start=source.start+offset,absoluteEnd=source.start+end;
    if(text.trim())output.push({id:`c${source.chapter+1}p${source.paragraph+1}s${start}e${absoluteEnd}`,chapter:source.chapter,paragraph:source.paragraph,start,end:absoluteEnd,text});
    offset=end;
  }
  return output;
}

/** Preserve every allowed original character. Unlike retrieval, no ranking or
 * current-chapter prefix can silently turn an overview into a title excerpt. */
export function getQuestionPassages(book:ReaderBook,boundary?:Boundary):QuestionPassage[]{
  if(boundary){
    const text=book.chapters[boundary.chapter]?.paragraphs[boundary.paragraph];
    if(!Object.values(boundary).every(v=>Number.isSafeInteger(v)&&v>=0)||typeof text!=='string'||boundary.offset>text.length)throw new RangeError('阅读边界超出原文范围。');
  }
  const passages:QuestionPassage[]=[];
  for(let chapter=0;chapter<book.chapters.length;chapter++){
    if(boundary&&chapter>boundary.chapter)break;
    for(let paragraph=0;paragraph<book.chapters[chapter].paragraphs.length;paragraph++){
      if(boundary&&chapter===boundary.chapter&&paragraph>boundary.paragraph)break;
      const original=book.chapters[chapter].paragraphs[paragraph],text=boundary&&chapter===boundary.chapter&&paragraph===boundary.paragraph?original.slice(0,boundary.offset):original;
      passages.push(...splitPassage({chapter,paragraph,start:0,text}));
    }
  }
  return passages;
}

/** Deterministic, question-independent groups allow reuse across later questions. */
export function groupQuestionPassages(passages:readonly QuestionPassage[]):QuestionPassage[][]{
  const groups:QuestionPassage[][]=[];let group:QuestionPassage[]=[],characters=0,tokens=0;
  const flush=()=>{if(group.length)groups.push(group);group=[];characters=0;tokens=0;};
  for(const original of passages){
    if(original.end-original.start!==original.text.length)throw new RangeError('原文片段与定位范围不一致。');
    for(const passage of splitPassage(original)){
      const count=passageTokens(passage);
      if(group.length&&(characters+passage.text.length>questionGroupLimits.characters||tokens+count>questionGroupLimits.estimatedTokens||group.length>=questionGroupLimits.sources))flush();
      group.push(passage);characters+=passage.text.length;tokens+=count;
    }
  }
  flush();return groups;
}
