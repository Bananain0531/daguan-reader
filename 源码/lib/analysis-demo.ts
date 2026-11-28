import {sampleBook, sampleDictionary} from './sample-book';
import {AnalysisError, type AnalysisMaterial} from './analysis-material';
import {cutoffLabel,summaryOptions, type DictionaryEntry, type AnalysisRequest, type AnalysisResult} from './analysis-types';

// Authored fixtures, never model responses. Only matching source text can use these explanations.
const firstSentence = 'Mara stood on the bank of the river, holding a letter she had promised not to open.';
const secondSentence = 'The morning light fell across the water, turning every small wave into a silver line.';
const sentences: Record<string, {translation: string; grammar: string; tense: string; clauses: string; expressions: string}> = {
  [firstSentence]: {translation: '玛拉站在河岸上，手里拿着一封她曾答应不会拆开的信。', grammar: '主干为 Mara（主语）+ stood（谓语）+ on the bank of the river（地点状语）。holding… 是现在分词短语，补充站着时的伴随动作。', tense: 'stood 是一般过去时；had promised 是过去完成时，承诺发生在站在河岸之前。holding 在这里不是进行时谓语。', clauses: 'she had promised not to open 修饰 a letter，是省略了关系代词 that/which 的定语从句；open 的宾语就是这封信。', expressions: 'on the bank of the river：在河岸上；promise not to do：承诺不做某事。'},
  [secondSentence]: {translation: '晨光洒在水面上，把每一道细小的波浪都映成了一条银线。', grammar: '主干为 The morning light + fell + across the water。turning… 是现在分词短语，表示光照带来的结果。', tense: 'fell 是 fall 的过去式，使用一般过去时；turning 是非谓语形式。', clauses: '没有限定性从句；turning 引导的是分词短语。', expressions: 'turn A into B：把 A 变成 B；fell across 在此描述光洒在水面上。'},
  'Across the river, the old station clock struck nine.': {translation: '河对岸，老车站的钟敲响了九点。', grammar: '地点状语 Across the river 前置；主干为 the old station clock + struck + nine。', tense: 'struck 是 strike 的过去式，表示过去发生的报时动作。', clauses: '这是简单句，没有从句。', expressions: 'strike nine：钟敲响九点；across the river：河对岸。'},
  'She had promised to wait until Sunday, and it was only Friday.': {translation: '她曾答应等到星期日，而现在才星期五。', grammar: 'and 连接两个分句：She had promised… 和 it was only Friday。', tense: 'had promised 是过去完成时；was 是一般过去时。', clauses: '两个并列分句，没有定语从句；to wait 是 promised 后的动词不定式。', expressions: 'wait until Sunday：一直等到星期日；only 强调等待时间尚未结束。'},
};
const moreSentences = [
  ['For ten years, her brother had sent her a postcard every summer.', '十年来，她的哥哥每年夏天都会给她寄一张明信片。', '主语 her brother；谓语 had sent；her 是间接宾语，a postcard 是直接宾语；For ten years 和 every summer 是时间状语。', 'had sent 使用过去完成时，叙述在故事当前时间之前的长期经历。', '这是简单句，没有从句。', 'send somebody something：给某人寄某物。'],
  ['She had nearly left it on the kitchen table.', '她差一点就把它留在了厨房的桌子上。', '主干 She + had left + it；nearly 修饰动作；on the kitchen table 是地点状语。', 'had left 是过去完成时；nearly 表示差一点发生。', '这是简单句；it 指前文的信封。', 'nearly：几乎；leave something on…：把某物留在……上。'],
  ['Mara looked at the envelope again.', '玛拉又看了看信封。', '主语 Mara；谓语 looked；at the envelope 是介词短语，again 是状语。', 'looked 使用一般过去时。', '这是简单句，没有从句。', 'look at：看；again：再次。'],
  ['The man did not move.', '那个人没有动。', '主语 The man；did not move 是否定谓语。', '一般过去时的否定句；did 后面的 move 保留原形。', '这是简单句，没有从句。', 'did not + 动词原形：过去时的否定表达。'],
  ['The stranger was younger than Mara had expected.', '这个陌生人比玛拉预想的年轻。', '主干 The stranger + was + younger；than 后引出比较内容。', 'was 是一般过去时；had expected 是过去完成时，预期在见面之前形成。', 'than Mara had expected 是比较从句，省略了可从上文理解的比较内容。', 'younger than…：比……更年轻。'],
  ['It showed her brother standing outside the old station.', '照片上，她的哥哥站在老车站外。', '主语 It 指照片；showed 是谓语；her brother 是宾语；standing… 补充描述哥哥的状态。', 'showed 使用一般过去时；standing 是非谓语形式。', '这是简单句，没有限定性从句。', 'outside the old station：在老车站外。'],
  ['Your brother asked me to give you this, the man said.', '那个人说：“你哥哥让我把这个交给你。”', '说话内容的主干是 Your brother + asked + me；to give you this 补充说明要求做什么；the man said 是引述语。', 'asked 和 said 使用一般过去时。', 'to give you this 是不定式短语，不是定语从句。', 'ask somebody to do：让某人做某事；this 指递来的照片。'],
  ['Mara shook her head.', '玛拉摇了摇头。', '主干 Mara + shook + her head。', 'shook 是 shake 的过去式，一般过去时。', '这是简单句，没有从句。', 'shake one’s head：摇头，常表示拒绝或否定。'],
  ['A train passed on the far side of the river.', '一列火车从河的另一边驶过。', '主语 A train；谓语 passed；on the far side of the river 是地点状语。', 'passed 使用一般过去时。', '这是简单句，没有从句。', 'the far side of…：……的另一边。'],
  ['On Sunday morning, Mara opened the envelope.', '星期日早晨，玛拉拆开了信封。', 'On Sunday morning 是时间状语；主干 Mara + opened + the envelope。', 'opened 使用一般过去时。', '这是简单句，没有从句。', 'open the envelope：拆开信封；on 用于具体某一天的早晨。'],
  ['Her brother had written about a room above the station, where their mother had kept her paintings.', '哥哥在信里写到车站楼上的一个房间，母亲曾在那里存放她的画作。', '主干 Her brother + had written + about a room above the station；逗号后的 where 从句补充说明房间。', 'had written 和 had kept 都是过去完成时，分别描述更早的写信和存画行为。', 'where their mother had kept her paintings 是非限制性定语从句；where 指那个房间。', 'write about：写到；above the station：车站楼上。'],
  ['The strange handwriting belonged to the owner.', '陌生的笔迹属于车站主人。', '主干 The strange handwriting + belonged + to the owner。', 'belonged 使用一般过去时。', '这是简单句，没有从句。', 'belong to：属于。'],
  ['But the room itself was full of surprises.', '不过，房间本身充满了惊喜。', '主语 the room；itself 强调房间本身；was full of surprises 是系表结构。', 'was 使用一般过去时。', '这是简单句，没有从句。', 'be full of：充满；But 表示转折。'],
  ['She understood at last why her brother had asked her to wait.', '她终于明白了哥哥为什么让她等候。', '主干 She + understood；why 引导的内容是 understood 的宾语；at last 是状语。', 'understood 是一般过去时；had asked 是过去完成时，要求等候发生得更早。', 'why her brother had asked her to wait 是宾语从句。', 'at last：终于；ask somebody to wait：让某人等候。'],
];
for (const [text, translation, grammar, tense, clauses, expressions] of moreSentences) sentences[text] = {translation, grammar, tense, clauses, expressions};
const phrases:Record<string,{translation:string;grammar?:string;tense?:string;clauses?:string;expressions?:string}>={
  'on the bank of the river':{translation:'在河岸上。',grammar:'介词短语：on 后接名词短语 the bank of the river，在原句中说明站立的位置。',expressions:'on the bank of…：在……岸边；bank 在这里指河岸。'},
  'holding a letter':{translation:'手里拿着一封信。',grammar:'现在分词短语，holding 后接宾语 a letter，补充玛拉站立时的伴随动作。',expressions:'hold a letter：拿着一封信；这里使用 holding 的非谓语形式。'},
  'had promised':{translation:'曾经答应过；曾作出承诺。',grammar:'had + 过去分词 promised，原形 promise。',tense:'过去完成时，承诺发生在故事当时站在河岸之前。',expressions:'promise not to do：答应不做某事。'},
  'the morning light':{translation:'晨光。',grammar:'名词短语，核心名词 light，morning 限定光出现的时间，在原句中作主语。',expressions:'morning light：清晨的光；light 在此处表示光。'},
  'at last':{translation:'终于。',grammar:'副词性短语，修饰 understood，强调经过等待或疑惑后终于明白。',expressions:'at last 强调等待后的结果，常带如释重负的语气。'},
  'was full of surprises':{translation:'充满了惊喜。',grammar:'was + 形容词短语 full of surprises，是原句的系表部分。',tense:'was 是 be 的过去式，使用一般过去时。',expressions:'be full of…：充满……；此处描述房间里的意外发现。'},
};
const events = [
  ['玛拉站在河岸上，拿着一封她答应不拆开的信。', '', '遵守承诺与想知道信件内容之间的张力。', '信里写了什么？'],
  ['哥哥以往每年寄明信片，今年却寄来了没有回邮地址、笔迹也不同的信封。', '每年寄明信片的哥哥', '今年的信件与以往不同，增加了不确定性。', '为什么笔迹不是哥哥的？'],
  ['信封里有一个小而坚硬的物件，玛拉因此没有把它留在家里。', '', '玛拉犹豫要如何处理这封信。', '信封里的硬物是什么？'],
  ['老车站的钟敲响九点；一个穿灰外套的人在桥旁向玛拉示意。', '桥旁的灰衣男子，身份未知', '男子像在等她，但双方是否有约仍不明确。', '桥旁男子是谁，为什么等她？'],
  ['信封背面写着“相信河流，而不是道路”；玛拉走向桥边。', '', '玛拉开始行动，但仍没有拆信。', '信封背面的留言意味着什么？'],
  ['玛拉思考：提出承诺的人消失后，承诺是否还应继续遵守。', '', '守诺与寻找消失的人之间的冲突更明显。', '提出承诺的人去了哪里？'],
  ['陌生人比玛拉预想的年轻，带着蓝色笔记本，向她递来一张照片。', '带着笔记本的陌生人，与玛拉在桥上见面', '照片带来新线索，但陌生人的身份尚不明确。', '照片会提供什么线索？'],
  ['照片摄于三天前，哥哥站在老车站外，旁边有玛拉不认识的女人。', '照片中的陌生女人，与哥哥一同出现', '近期照片表明哥哥曾在车站，但还不能解释信件。', '照片中的女人是谁？'],
  ['陌生人转述哥哥平安的消息，并要求玛拉先读信再继续前行。', '哥哥托陌生人转交照片；平安的说法来自陌生人', '陌生人要求立即读信，与玛拉原来的承诺发生冲突。', '为什么必须现在读信？'],
  ['玛拉坚持等到星期日；今天才星期五，陌生人让她选择更重要的承诺。', '', '是否提前拆信成为明确的选择。', '玛拉会选择遵守哪个承诺？'],
  ['火车经过后，玛拉发现照片里有一把小黄铜钥匙。', '', '新线索是照片中的钥匙，其用途仍未说明。', '钥匙能打开什么？'],
  ['星期日，玛拉打开信封：里面是照片中的黄铜钥匙和一张信纸。', '', '等待拆信的冲突解除，钥匙的用途仍待揭晓。', '哥哥在信中写了什么？'],
  ['哥哥在信中说，他维修车站窗户时偶然发现楼上的房间，母亲曾在那里存放画作。', '母亲，与车站楼上的画作有关', '信中提供了房间的线索；玛拉尚未亲眼看到。', '房间里保存着哪些画作？'],
  ['信封笔迹属于车站主人：哥哥搬画框时伤了手，由她代写地址。', '车站主人替受伤的哥哥书写信封地址', '笔迹不同已有解释；文本没有明确说明她是否也是照片里的女人。', '那间房里还有什么？'],
  ['房里挂着一幅河流和两个孩子的画，玛拉认出了自己当年的红外套。', '母亲的画作记录着玛拉的童年', '新的发现把河流线索与家庭记忆联系起来。', '哥哥为何一定要她等到星期日？'],
  ['星期日是母亲的生日；哥哥在房间窗边等她，手里拿着两杯茶。', '哥哥与玛拉重逢，一同纪念母亲的生日', '等待星期日的原因得到解释，故事以兄妹重逢收束。', '信封上“相信河流”的留言没有得到直接解释；照片中女人的身份也未明确点名。'],
];
const coordinates = sampleBook.chapters.flatMap((c, chapter) => c.paragraphs.map((text, paragraph) => ({text, chapter, paragraph})));
const unavailable = () => new AnalysisError('这段原文还没有内置解析。可打开原创示例体验；任意书籍的分析需要接入真实 AI。', 422);
function add(result: AnalysisResult, enabled: boolean, label: string, text: string) {
  if (enabled) result.modules.push({label, items: [{text, citation: result.range || undefined}]});
}

export function analyzeDemo(prepared: AnalysisMaterial, input: AnalysisRequest): AnalysisResult {
  if(input.task==='question'||input.task==='depth')throw new AnalysisError(`${input.task==='depth'?'深度解读':'剧情提问'}需要实时 AI，请在 AI 输出设置中选择 DeepSeek。`,422);
  const result: AnalysisResult = {task: input.task, mode: 'demo', title: '', primary: '', source: '', range: '', modules: []};
  if (input.task === 'summary') {
    if (prepared.task !== 'summary') throw new AnalysisError('梳理材料无效。');
    const material = prepared.paragraphs;
    // Compare only the requested prefix, never load a future plot event into the output.
    const indices=material.map(p=>coordinates.findIndex(original=>original.text===p.text&&original.chapter===p.chapter&&original.paragraph===p.paragraph));
    if(indices.some(i=>i<0))throw unavailable();
    const visible=material.map((p,i)=>({...p,event:events[indices[i]],citation:cutoffLabel(p)})),options=summaryOptions(input);
    const last = visible.at(-1)!;
    result.title=prepared.scope==='book'?'全局内容总结':prepared.scope==='chapter'?'局部内容总结':'从开头读到这里';result.range=prepared.range;
    const chapterSummaries=[
      '玛拉收到一封与哥哥往年明信片不同的信，曾承诺不拆开它。信中的硬物、背面的留言和桥边等候的陌生人，让她在守诺与追寻线索之间犹豫。',
      '桥边男子转交哥哥的近照，并催玛拉读信；她坚持等到星期日。照片中的陌生女人与黄铜钥匙带来新线索，哥哥的用意仍不明。',
      '星期日拆信后，玛拉用黄铜钥匙找到存放母亲画作的房间。陌生笔迹的原因揭晓；她与哥哥在母亲生日当天重逢，疑虑化为温暖的家庭记忆。',
    ];
    result.primary=prepared.scope==='book'?'玛拉收到哥哥留下的神秘信封，在守诺与追寻线索之间犹豫。桥边男子转交照片，黄铜钥匙引她找到母亲的画作。星期日，信封笔迹与等待的原因揭晓：兄妹在母亲生日当天重逢。':prepared.scope==='chapter'?chapterSummaries[material[0].chapter]||last.event[0]:`仅依据本次范围的 ${material.length} 段原文整理。`;
    if (options.overview) {
      const chosen = input.settings.detail === 'detailed' || visible.length <= 5 ? visible : [visible[0], ...visible.slice(-4)];
      result.modules.push({label: '内容概述', items: chosen.map(p => ({text: p.event[0], citation: p.citation}))});
    }
    if(options.characters){
      const roles:[RegExp,string,string,string[]][]=[
        [/\bMara\b/i,'玛拉','故事的行动者，面对信件与承诺作出选择。',['Mara']],
        [/\bbrother\b/i,'哥哥','与玛拉是兄妹；信件使她追寻哥哥的消息。',['玛拉的哥哥']],
        [/\b(?:man|stranger)\b/i,'桥边男子','在桥旁向玛拉示意，双方关系尚不明确。',['陌生人','灰衣男子']],
        [/\bwoman\b/i,'照片中的女人','与哥哥一同出现在照片中，关系尚不明确。',[]],
        [/\bmother\b/i,'母亲','画作保存着兄妹共同的家庭记忆。',[]],
        [/\bstation owner\b/i,'车站主人','替手受伤的哥哥书写信封地址。',[]],
      ];
      result.modules.push({label:'角色关系',items:roles.flatMap(([pattern,name,text,aliases])=>{const matches=visible.filter(p=>pattern.test(p.text));return matches.length?[{text,character:{name,aliases},citation:matches.slice(0,1).map(p=>p.citation).join('；')}]:[];})});
    }
    add(result, options.conflicts, '当前矛盾', last.event[2]);
    if (options.questions) {
      // Unresolved questions are authored per cutoff rather than harvested from future chapters.
      const ending=indices.at(-1)!;const text=prepared.scope==='chapter'?last.event[3]:ending===15?last.event[3]:[last.event[3],ending>0&&ending<13?'信封笔迹不同的原因仍未揭晓。':''].filter(Boolean).join(' ');
      add(result, true, '尚未解答的问题', text);
    }
    return result;
  }
  const selection = prepared.task === 'summary' ? null : prepared.selection;
  if (input.task === 'sentence') {
    if (!selection) throw new AnalysisError('请先在正文中选中短语或句子。');
    const phrase=phrases[selection.text.toLowerCase()];
    if(phrase){
      if(!coordinates.some(p=>p.text.toLowerCase().includes(selection.text.toLowerCase())&&selection.context.includes(selection.text)))throw unavailable();
      result.selectionKind='phrase';result.title='所选短语的意思';result.primary=phrase.translation;result.source=selection.text;result.range=selection.range;
      for(const [id,label] of [['grammar','语法结构'],['tense','时态'],['clauses','从句关系'],['expressions','重点表达']] as const)if(phrase[id])add(result,input.settings.sentence[id],label,phrase[id]);
      return result;
    }
    let fixture = sentences[selection.text];
    if (selection.text === `${firstSentence} ${secondSentence}`) fixture = {translation: `${sentences[firstSentence].translation}${sentences[secondSentence].translation}`, grammar: `${sentences[firstSentence].grammar} 第二句主干为 The morning light + fell。`, tense: '两句主要使用一般过去时；had promised 表示更早的承诺。', clauses: sentences[firstSentence].clauses, expressions: `${sentences[firstSentence].expressions} ${sentences[secondSentence].expressions}`};
    if (!fixture || !coordinates.some(p => p.text.includes(selection.text) && selection.context.includes(selection.text))) throw unavailable();
    result.selectionKind='sentence';result.title = '所选句子的意思'; result.primary = fixture.translation; result.source = selection.text; result.range = selection.range;
    for (const [id, label] of [['grammar', '语法结构'], ['tense', '时态'], ['clauses', '从句关系'], ['expressions', '重点表达']] as const) add(result, input.settings.sentence[id], label, fixture[id]);
    return result;
  }
  const word = (selection?.text || input.word || '').toLowerCase();
  if (!/^[a-z]+(?:['’\-][a-z]+)*$/.test(word)) throw new AnalysisError('请选中或输入一个英文单词。');
  result.title = selection ? '文中的词义' : '通用词义 · 未提供原文'; result.source = selection?.context || ''; result.range = selection?.range || '';
  const lemma = ({letters: 'letter', promised: 'promise', holding: 'hold', stood: 'stand', struck: 'strike', turning: 'turn'} as Record<string, string>)[word] || word;
  type WordFixture={meaning:string;pos:DictionaryEntry['pos'];reason:string;forms:DictionaryEntry[];derivatives?:DictionaryEntry[];confusables?:DictionaryEntry[];collocations?:DictionaryEntry[];synonyms:DictionaryEntry[];antonyms:DictionaryEntry[];antonymNote?:string;formNote?:string};
  const term=(headword:string,pos:DictionaryEntry['pos'],gloss:string):DictionaryEntry=>({headword,pos,gloss});
  const phrase=(headword:string,gloss:string):DictionaryEntry=>({headword,gloss});
  const form=(headword:string,label:string,gloss?:string):DictionaryEntry=>({headword,label,...(gloss?{gloss}:{})});
  const data:Record<string,WordFixture>={
    bank:{meaning:'河岸',pos:'n.',reason:'bank 后接 of the river，或由上下文中的河流和画作说明，指河边的陆地。',forms:[form('banks','复数')],derivatives:[term('banker','n.','银行家（另一词义派生）'),term('embankment','n.','堤岸；路堤')],confusables:[term('bark','n.','树皮；狗叫声（注意 n 与 r 区分）'),term('bunk','n.','铺位（注意元音 a 与 u 区分）')],collocations:[phrase('on the bank of the river','在河岸上'),phrase('river bank','河岸；河堤')],synonyms:[term('riverbank','n.','河岸'),term('shore','n.','岸；范围较广')],antonyms:[],antonymNote:'此处的“河岸”没有常用的直接反义词。'},
    letter:{meaning:word==='letters'?'字母；这里指写下的小字':'信',pos:'n.',reason:word==='letters'?'in tiny letters 描述信封背面的书写文字。':'holding a letter 或 read the letter 指可拿取、阅读的信。',forms:[form('letters','复数')],derivatives:[term('lettering','n.','刻字；字体')],confusables:[term('latter','adj.','后者的（注意 e 与 a 区分）'),term('litter','n.','垃圾；凌乱物（注意 e 与 i 区分）')],collocations:[phrase('open a letter','拆信'),phrase('in tiny letters','用细小的字母')],synonyms:word==='letters'?[term('character','n.','文字字符；范围更广')]:[term('message','n.','消息；不一定是信件')],antonyms:[],antonymNote:'这个名词在此处没有直接反义词。'},
    light:{meaning:'光；这里指晨光',pos:'n.',reason:'The morning light 是主语，fell across the water 描述光洒在水面上。',forms:[],formNote:'作“光”时通常不可数；lights 常指多盏灯。',derivatives:[term('lighten','v.','照亮；减轻'),term('lighting','n.','照明；灯光')],confusables:[term('slight','adj.','轻微的（首部多 s）'),term('flight','n.','飞行；航班（首部多 f）')],collocations:[phrase('morning light','晨光'),phrase('in the light of','鉴于；在……光线下')],synonyms:[term('sunlight','n.','阳光'),term('daylight','n.','日光')],antonyms:[term('darkness','n.','黑暗')]},
    promise:{meaning:'承诺；答应',pos:selection&&/^promise(s)?$/.test(word)?'n.':'v.',reason:'had promised 后接不定式，表示曾作出承诺；a promise 中作名词。',forms:selection&&/^promise(s)?$/.test(word)?[form('promises','复数')]:[form('promises','第三人称单数'),form('promised','过去式'),form('promised','过去分词'),form('promising','现在分词')],derivatives:[term('promising','adj.','有希望的；有前途的')],confusables:[term('premise','n.','前提（注意 o 与 e 区分）')],collocations:[phrase('promise to do sth.','答应做某事'),phrase('keep a promise','遵守诺言')],synonyms:[term('vow','v.','郑重承诺'),term('pledge','v.','保证')],antonyms:[],antonymNote:'没有完全对应的反义词；break a promise 表示违背承诺。'},
    strike:{meaning:'敲响；这里指钟报时',pos:'v.',reason:'station clock 与 nine 搭配，表示钟敲响九点。',forms:[form('strikes','第三人称单数'),form('struck','过去式'),form('struck','过去分词'),form('striking','现在分词')],derivatives:[term('striking','adj.','引人注目的；显著的'),term('striker','n.','敲击者；前锋')],confusables:[term('stroke','n.','敲击；钟声；中风（注意 i 与 o 区分）'),term('strive','v.','努力；奋斗（注意 k 与 v 区分）')],collocations:[phrase('strike nine','（钟）敲响九点'),phrase('strike a balance','取得平衡')],synonyms:[term('chime','v.','钟鸣；搭配不同')],antonyms:[],antonymNote:'此报时义没有常用的直接反义词。'},
    branch:{meaning:'树枝',pos:'n.',reason:'fallen branch 被河水带向下游，描述掉落的树枝。',forms:[form('branches','复数')],derivatives:[term('branched','adj.','有分枝的')],confusables:[term('breach','n.','缺口；违背（注意 an 与 ea 区分）'),term('brunch','n.','早午餐（注意 a 与 u 区分）')],collocations:[phrase('fallen branch','掉落的树枝'),phrase('branch out','拓展；分枝')],synonyms:[term('bough','n.','大树枝'),term('twig','n.','细枝；大小不同')],antonyms:[],antonymNote:'没有直接反义词。'},
    hold:{meaning:'拿着；握着',pos:'v.',reason:'holding a letter 表示伴随动作，说明玛拉手里拿着信。',forms:[form('holds','第三人称单数'),form('held','过去式'),form('held','过去分词'),form('holding','现在分词')],derivatives:[term('holder','n.','持有者；固定器'),term('holding','n.','握持；所持财产')],confusables:[term('bold','adj.','大胆的（首字母 b 与 h 区分）'),term('fold','v.','折叠（首字母 f 与 h 区分）')],collocations:[phrase('hold a letter','拿着一封信'),phrase('hold on','抓紧；坚持')],synonyms:[term('grasp','v.','紧握；语气更强')],antonyms:[term('release','v.','松开'),term('let go of','v.','放开；接宾语')]},
  };
  const fixture=data[lemma];
  result.lexeme=fixture?.pos?{headword:lemma,pos:fixture.pos}:null;
  function addWords(id:'form'|'inflections'|'derivatives'|'confusables'|'collocations'|'synonyms'|'antonyms',label:string,entries:DictionaryEntry[],note?:string){
    if(!input.settings.word[id])return;
    if(id==='confusables'&&!entries.length)return;
    result.modules.push({label,items:entries.length?entries.map(entry=>({entry,text:[entry.headword,entry.pos,entry.label,entry.gloss].filter(Boolean).join(' · ')})):[{text:note||'这个词的补充条目尚未准备演示。'}]});
  }
  function supplements(){
    addWords('form','原形与词性',fixture?[{headword:lemma,pos:fixture.pos,...(word!==lemma?{gloss:'本次选词：'+word}:{})}]:[],fixture?'':'词性见通用释义。');
    add(result,input.settings.word.reason,selection?'判断依据':'使用说明',selection?fixture.reason+(input.settings.detail==='detailed'?' 这是依据本次选中位置准备的示例解释。':''):'没有提供原句，无法确定文中的具体词义。');
    addWords('derivatives','单词派生',fixture?.derivatives||[]);
    addWords('collocations','词组搭配',fixture?.collocations||[]);
    addWords('inflections','单词变形',fixture?.forms||[],fixture?.formNote);
    addWords('confusables','易混淆单词',fixture?.confusables||[]);
    addWords('synonyms','近义词',fixture?.synonyms||[]);
    addWords('antonyms','反义词',fixture?.antonyms||[],fixture?.antonymNote);
  }
  if(!selection){
    const entry=sampleDictionary[word]||sampleDictionary[lemma];if(!entry)throw unavailable();
    result.primary=entry.meaning;supplements();return result;
  }
  if(!coordinates.some(p=>p.text===selection.context)||!fixture)throw unavailable();
  result.primary=fixture.meaning;supplements();return result;
}
