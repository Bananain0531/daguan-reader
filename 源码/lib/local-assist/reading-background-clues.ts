import type {SceneRecord} from './preprocessing-core';

export const contextClueKinds=['author','era','society','culture','style','allusion'] as const;
export type ContextClueKind=typeof contextClueKinds[number];
export type SceneContextClue={kind:ContextClueKind;term:string;quoteIndex:number};
export type ReadingBackgroundClue={kind:ContextClueKind;term:string;chapter:number};

const categories:Array<{kind:ContextClueKind;question:RegExp;terms:string[]}>=[
  {kind:'author',question:/作者|作家|创作|生平|经历|自传|写作|初衷|投射|风格演变|author|writer|biograph|autobiograph|life|experience|inspiration/i,terms:['作者','作家','自传','序言','后记','创作','生平','经历','写作','author','autobiography','preface','memoir','biography','writer']},
  {kind:'era',question:/时代|历史|年代|时期|时局|背景|战争|革命|殖民|危机|变迁|history|historical|\bera\b|period|victorian|\bwar\b|decade|century/i,terms:['战争','革命','殖民','工业','朝代','王朝','明朝','清朝','危机','金融','年代','世纪','冷战','战后','war','revolution','colonial','industrial','Victorian','nineteenth century','eighteenth century','crisis','postwar']},
  {kind:'society',question:/社会|制度|体制|阶层|阶级|等级|权力|法律|婚姻|家庭|财产|继承|经济|贫富|职场|房价|银行|福利|教育|科举|礼教|封建|societ|social|class|institution|inherit|property|marriage|entail|economy|welfare|law/i,terms:['科举','礼教','门第','阶层','阶级','继承','婚姻','财产','贵族','奴隶','赋税','官场','封建','银行','房贷','租金','警察','福利','法律','失业','中产','inheritance','entail','property','estate','marriage','aristocracy','servant','landlord','peasant','slave','society','rank','bank','mortgage','police','welfare']},
  {kind:'culture',question:/文化|传统|风俗|习俗|礼俗|信仰|宗教|神学|伦理|道德|价值观|哲学|地域|民族|国民性|国情|北欧|瑞典|斯德哥尔摩|习性|culture|tradition|ritual|religio|ethic|philosoph|morality|national|nordic|swed/i,terms:['文化','传统','礼仪','祭祀','宗教','信仰','佛教','道教','儒家','基督','教堂','伦理','哲学','瑞典','斯德哥尔摩','北欧','圣诞','新年','习俗','ritual','church','religion','funeral','festival','prayer','tradition','philosophy','Sweden','Stockholm','Nordic']},
  {kind:'style',question:/叙事|文体|流派|传统|写法|手法|修辞|语调|基调|讽刺|反讽|幽默|荒诞|黑色幽默|调侃|双关|反语|留白|克制|夸张|悖论|言外之意|潜台词|深意|弦外之音|跳跃|插叙|倒叙|闪回|多视角|不可靠叙述|伏笔|象征|隐喻|意象|母题|视角|语言风格|意识流|心理描写|narrat|style|genre|irony|satire|humor|humour|sarcas|absurd|subtext|understatement|paradox|metaphor|symbol|motif|imagery|rhetoric|perspective|flashback|unreliable/i,terms:['叙述','叙事','流派','讽刺','反讽','幽默','荒诞','调侃','双关','留白','潜台词','深意','象征','隐喻','意象','母题','视角','独白','意识流','闪回','伏笔','narrator','narration','irony','satire','humor','sarcasm','subtext','metaphor','symbol','motif','imagery','monologue','flashback']},
  {kind:'allusion',question:/典故|神话|传说|原型|互文|致敬|引经据典|引用|出处|化用|圣经|古典|allusion|myth|legend|archetype|intertext|biblical|reference|adaptation/i,terms:['典故','神话','传说','原型','圣经','诗经','论语','孟子','庄子','楚辞','荷马','莎士比亚','伊甸','allusion','myth','legend','Bible','biblical','Eden','Odyssey','Shakespeare','archetype']},
];

export function backgroundQuestionKinds(question:string):ContextClueKind[]{return categories.filter(category=>category.question.test(question)).map(category=>category.kind);}
export function backgroundQueryTerms(question:string){const kinds=new Set(backgroundQuestionKinds(question));return categories.filter(category=>kinds.has(category.kind)).map(category=>category.terms);}

/** Optional hints cannot invalidate an otherwise grounded scene or cause a retry. */
export function validatedContextClues(value:unknown,quotes:Array<{quote:string}>,limit=2):SceneContextClue[]{
  if(!Array.isArray(value))return [];
  const clues:SceneContextClue[]=[];
  for(const candidate of value.slice(0,8)){
    if(!candidate||typeof candidate!=='object')continue;
    const item=candidate as Record<string,unknown>;
    if(!contextClueKinds.includes(item.kind as ContextClueKind)||typeof item.term!=='string'||item.term.trim().length<2||item.term.length>64||!Number.isInteger(item.quoteIndex))continue;
    const quoteIndex=Number(item.quoteIndex),term=item.term.trim();
    if(quoteIndex<0||typeof quotes[quoteIndex]?.quote!=='string'||!quotes[quoteIndex].quote.includes(term)||clues.some(clue=>clue.kind===item.kind&&clue.term===term))continue;
    clues.push({kind:item.kind as ContextClueKind,term,quoteIndex});if(clues.length>=limit)break;
  }
  return clues;
}

const sourcePatterns=new Map(categories.map(category=>[category.kind,new RegExp(category.terms.map(term=>/^[a-z ]+$/i.test(term)?'\\b'+term+'\\b':term).join('|'),'i')]));

/** This is a reading cue, never a claim about the author's life or an era.
 * Legacy caches gain cheap local hints from already-verified original passages. */
export function sceneBackgroundClues(scene:SceneRecord,preferred:readonly ContextClueKind[]=[]):ReadingBackgroundClue[]{
  const chapter=scene.provenanceMaxAnchor.chapter+1;
  const explicit=validatedContextClues(scene.contextClues,scene.quotes||[]).map(({kind,term})=>({kind,term,chapter}));
  if(explicit.length>=2&&!preferred.length)return explicit;
  const text=scene.sources.map(source=>source.text).join('\n');
  const metadata=[scene.summary,...(Array.isArray(scene.keywords)?scene.keywords:[]),...(Array.isArray(scene.events)?scene.events:[])].join(' ');
  const ordered=[...categories].sort((a,b)=>Number(preferred.includes(b.kind))-Number(preferred.includes(a.kind)));
  for(const category of ordered){
    if(explicit.some(clue=>clue.kind===category.kind))continue;
    const term=sourcePatterns.get(category.kind)!.exec(text)?.[0];
    // Stylistic clues in old AI notes can point at their verified original quote;
    // they remain questions to investigate, not a confirmed literary judgment.
    const literary=category.kind==='style'&&category.question.test(metadata)?scene.quotes?.[0]?.quote.slice(0,64):undefined;
    if(term||literary)explicit.push({kind:category.kind,term:term||literary!,chapter});
    if(explicit.length>=4)break;
  }
  return explicit.sort((a,b)=>Number(preferred.includes(b.kind))-Number(preferred.includes(a.kind))).slice(0,2);
}

export function backgroundClueScore(questionKinds:readonly ContextClueKind[],clues:ReadingBackgroundClue[]){
  return clues.reduce((score,clue)=>score+(questionKinds.includes(clue.kind)?3:0),0);
}
