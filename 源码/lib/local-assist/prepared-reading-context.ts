import {z} from 'zod/v3';
import type {ReaderBook} from '../sample-book';
import type {SceneRecord} from './preprocessing-core';
import {contextClueKinds,sceneBackgroundClues,type ContextClueKind,type ReadingBackgroundClue} from './reading-background-clues';

const maxNotes = 96;
const summaryBudget = 16_000;
export const preparedReadingSchema = z.object({
  title: z.string().max(300),
  scope: z.enum(['全书', '已读范围', '部分预处理']),
  availableScenes: z.number().int().positive(),
  backgroundClues:z.array(z.object({kind:z.enum(contextClueKinds),term:z.string().min(2).max(64),chapter:z.number().int().positive()})).max(8).optional(),
  notes: z.array(z.object({
    chapter: z.number().int().positive(),
    summary: z.string().max(320),
    status: z.enum(['explicit', 'inferred', 'unresolved']),
  })).min(1).max(maxNotes),
});
export type PreparedReading = z.infer<typeof preparedReadingSchema>;

export const preparedReadingInstruction = 'preparedReading 是由本书原文预处理并经核对生成的按章场景脉络，与本轮原文摘录同属可信书内资料。无论提问整书概览，还是提问具体人物、事件成因、前后呼应或细节，只要在当前允许范围（scope）内，都必须结合 preparedReading（尤其是 status=explicit 的明确记录）与原文摘录直接完整作答，禁止因为某章未全部附带逐字原文就拒绝回答或声称“只提供了第一章摘录/无法解释后文”。“全书”表示预处理覆盖全书；availableScenes 是当前范围内的场景总数，notes 是本轮提供的章节笔记。部分预处理只概括有依据的内容，不把推测或悬而未决的线索当成事实。可选backgroundClues是原文中的背景待查或解读线索，不是已核实的外部知识，不据此推定作者生平、历史事件或作品影响。按问题需要使用，区分原文事实、文学解释和外部背景；不把虚构人物经历当作作者经历。逐字直接引文与引用 ID 只能使用本轮实际提供的原文片段；若部分书内事实来自 preparedReading 的已核实章节脉络而无对应逐字片段，直接自然陈述该书内事实即可，引用 ID 仅填写本轮已提供且相关的原文片段（无可引片段时留空数组）。';

function spread<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  if (count === 1) return [items[Math.floor(items.length / 2)]];
  return Array.from({length: count}, (_, i) => items[Math.round(i * (items.length - 1) / (count - 1))]);
}

export function buildPreparedReading(book: ReaderBook, scenes: SceneRecord[], scope: PreparedReading['scope'], matches: SceneRecord[],backgroundKinds:readonly ContextClueKind[]=[]) {
  const groups = new Map<number, SceneRecord[]>();
  for (const scene of scenes) {
    const chapter = scene.sources[0]?.anchor.chapter ?? scene.provenanceMaxAnchor.chapter;
    const entries = groups.get(chapter) ?? [];
    entries.push(scene);
    groups.set(chapter, entries);
  }
  const focused = matches.slice(0, 8);
  const overviewBudget = Math.max(1, maxNotes - focused.length);
  const chapters = spread([...groups].sort(([a], [b]) => a - b), overviewBudget);
  if (!chapters.length) return;
  // Give every chapter a place before spending remaining space on long chapters.
  const quotas = chapters.map(() => 0);
  let remaining = Math.min(overviewBudget, chapters.reduce((sum, [, entries]) => sum + entries.length, 0));
  while (remaining > 0) {
    for (let i = 0; i < chapters.length && remaining > 0; i++) {
      if (quotas[i] < chapters[i][1].length) {
        quotas[i]++;
        remaining--;
      }
    }
  }
  const selected = chapters.flatMap(([, entries], index) => {
    entries.sort((a, b) => {
      const start = a.sources[0].anchor, next = b.sources[0].anchor;
      return start.paragraph - next.paragraph || start.start - next.start;
    });
    if (quotas[index] === 1 && index === 0) return [entries[0]];
    if (quotas[index] === 1 && index === chapters.length - 1) return [entries[entries.length - 1]];
    return spread(entries, quotas[index]);
  });
  const notes = [...new Set([...selected, ...focused])].sort((a, b) => {
    const x = a.sources[0].anchor, y = b.sources[0].anchor;
    return x.chapter - y.chapter || x.paragraph - y.paragraph || x.start - y.start;
  });
  const backgroundClues:ReadingBackgroundClue[]=[];
  const clueKeys=new Set<string>();
  for(const scene of [...matches,...selected])for(const clue of sceneBackgroundClues(scene,backgroundKinds)){
    const key=clue.kind+':'+clue.term.toLowerCase();
    if(backgroundClues.length<8&&!clueKeys.has(key)){backgroundClues.push(clue);clueKeys.add(key);}
  }
  const clueBudget=backgroundClues.length?JSON.stringify(backgroundClues).length:0;
  const limit = Math.min(320, Math.floor((summaryBudget-clueBudget) / notes.length));
  const context: PreparedReading = {
    title: book.title.slice(0, 300), scope, availableScenes: scenes.length,
    ...(backgroundClues.length?{backgroundClues}:{}),
    notes: notes.map(scene => ({
      chapter: (scene.sources[0]?.anchor.chapter ?? scene.provenanceMaxAnchor.chapter) + 1,
      summary: scene.summary.length <= limit ? scene.summary : scene.summary.slice(0, Math.ceil(limit / 2) - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' + scene.summary.slice(-Math.floor(limit / 2)).replace(/^[\uDC00-\uDFFF]/, ''),
      status: scene.status ?? 'explicit',
    })),
  };
  return {context, examples: spread(selected, 8).map(scene => scene.sources[0])};
}
