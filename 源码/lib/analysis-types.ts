import {z} from 'zod/v3';

export const analysisSettingsSchema = z.object({
  detail: z.enum(['concise', 'detailed']),
  autoWord: z.boolean(),
  spoilerFree: z.boolean().default(false),
  sentenceContext: z.enum(['nearby', 'previous']).default('nearby'),
  word: z.object({form: z.boolean(), reason: z.boolean(), inflections: z.boolean(), synonyms: z.boolean(), antonyms: z.boolean(), derivatives: z.boolean().optional(), confusables: z.boolean().optional(), collocations: z.boolean().optional()}).strict(),
  sentence: z.object({grammar: z.boolean(), tense: z.boolean(), clauses: z.boolean(), expressions: z.boolean()}).strict(),
  summary: z.object({overview: z.boolean(), characters: z.boolean(), conflicts: z.boolean(), questions: z.boolean()}).strict(),
}).strict();
export type AnalysisSettings = z.infer<typeof analysisSettingsSchema>;
export const defaultAnalysisSettings: AnalysisSettings = {
  detail: 'concise', autoWord: false, spoilerFree: false, sentenceContext: 'nearby',
  word: {form: true, reason: true, inflections: false, synonyms: false, antonyms: false},
  sentence: {grammar: true, tense: true, clauses: false, expressions: false},
  summary: {overview: false, characters: false, conflicts: false, questions: false},
};
export const pointSchema = z.object({chapter: z.number().int().min(0), paragraph: z.number().int().min(0), offset: z.number().int().min(0)}).strict();
export const anchorSchema = z.object({start: pointSchema, end: pointSchema}).strict();
export const cutoffSchema = z.object({chapter: z.number().int().min(0), paragraph: z.number().int().min(0)}).strict();
export type TextAnchor = z.infer<typeof anchorSchema>;
export type ReadingCutoff = z.infer<typeof cutoffSchema>;
export const nearbyContextSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  before: z.string().max(2400), after: z.string().max(2400),
}).strict();
export type NearbyContext = z.infer<typeof nearbyContextSchema>;
export const PLOT_CONVERSATION_LIMITS = {messages: 8, user: 2000, assistant: 4000, total: 6000} as const;
export const plotConversationMessageSchema = z.discriminatedUnion('role', [
  z.object({role: z.literal('user'), content: z.string().trim().min(1).max(PLOT_CONVERSATION_LIMITS.user)}).strict(),
  z.object({role: z.literal('assistant'), content: z.string().trim().min(1).max(PLOT_CONVERSATION_LIMITS.assistant)}).strict(),
]);
export type PlotConversationMessage = z.infer<typeof plotConversationMessageSchema>;
export const plotConversationSchema = z.array(plotConversationMessageSchema).max(PLOT_CONVERSATION_LIMITS.messages)
  .refine(messages => messages.reduce((total, message) => total + message.content.length, 0) <= PLOT_CONVERSATION_LIMITS.total,
    'Conversation is too long.');
export const aiModelSchema=z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/);
export const analysisRequestSchema = z.object({
  task: z.enum(['word', 'sentence', 'summary', 'question', 'depth']), bookId: z.string().min(1).max(100),
  mode: z.enum(['demo', 'deepseek']).optional(), model: aiModelSchema.optional(), connectionRevision:z.string().max(160).optional(),
  settings: analysisSettingsSchema, anchor: anchorSchema.optional(), word: z.string().max(80).optional(), cutoff: cutoffSchema.optional(),
  readingBoundary: pointSchema.optional(),
  question: z.string().trim().max(2000).optional(),
  conversation: plotConversationSchema.optional(),
  summaryScope: z.enum(['read', 'book', 'chapter']).default('read'),
  summaryBoundary: pointSchema.optional(),
  chapter: z.number().int().min(0).optional(),
  depthScope: z.enum(['auto', 'nearby', 'book']).default('auto'),
  nearby: nearbyContextSchema.optional(),
}).strict().superRefine((input, context) => {
  if (input.nearby && (!input.anchor || (input.task !== 'word' && input.task !== 'sentence')))
    context.addIssue({code: z.ZodIssueCode.custom, path: ['nearby'], message: 'Nearby text requires an anchored word or sentence query.'});
  if (input.readingBoundary && (input.task !== 'question' || input.anchor))
    context.addIssue({code:z.ZodIssueCode.custom,path:['readingBoundary'],message:'A reading boundary is only used by a question without a quotation.'});
  if (input.conversation !== undefined && input.task !== 'question')
    context.addIssue({code: z.ZodIssueCode.custom, path: ['conversation'], message: 'Conversation is only supported for plot questions.'});
});
export type AnalysisRequest = z.infer<typeof analysisRequestSchema>;
export function summaryOptions(input:AnalysisRequest){
  return input.summaryScope==='book'||input.summaryScope==='chapter'
    ?{overview:false,characters:input.settings.summary.characters,conflicts:false,questions:false}:input.settings.summary;
}
export const dictionaryEntrySchema = z.object({
  headword:z.string().trim().min(1).max(100),
  pos:z.enum(['n.','v.','vt.','vi.','adj.','adv.','pron.','prep.','conj.','det.','art.','num.','aux.','modal v.','interj.']).optional(),
  gloss:z.string().trim().max(240).optional(),
  label:z.string().trim().max(80).optional(),
}).strict();
export type DictionaryEntry = z.infer<typeof dictionaryEntrySchema>;
export const wordLexemeSchema=z.object({
  headword:z.string().trim().min(1).max(80).regex(/^[A-Za-z]+(?:['’\-][A-Za-z]+)*$/).transform(value=>value.toLowerCase()),
  pos:dictionaryEntrySchema.shape.pos.unwrap(),
}).strict();
export type WordLexeme=z.infer<typeof wordLexemeSchema>;
export const characterIdentitySchema=z.object({
  name:z.string().trim().min(1).max(100),
  aliases:z.array(z.string().trim().min(1).max(100)).max(8).optional(),
}).strict();
export type CharacterIdentity=z.infer<typeof characterIdentitySchema>;
export const analysisResultSchema = z.object({
  task: z.enum(['word', 'sentence', 'summary', 'question', 'depth']), mode: z.enum(['demo', 'deepseek']), model: aiModelSchema.optional(),
  cached: z.boolean().optional(),
  provenance:z.enum(['original','public']).optional(),
  publicSources:z.array(z.object({title:z.string().max(300),url:z.string().url().max(2000)})).max(5).optional(),
  webSearch:z.object({status:z.enum(['cached','searched','unavailable','disabled']),message:z.string().max(300)}).optional(),
  summaryMemory: z.object({reused: z.number().int().min(0), total: z.number().int().min(0)}).optional(),
  retrieval: z.object({method: z.enum(['keyword', 'ai-keyword', 'hybrid', 'full-text']), message: z.string(), count: z.number().int().min(0)}).optional(),
  evidence: z.array(z.object({id: z.string(), chapter: z.number().int().min(0), paragraph: z.number().int().min(0), text: z.string(), used: z.boolean(),start:z.number().int().nonnegative().optional(),end:z.number().int().nonnegative().optional()})).optional(),
  title: z.string(), primary: z.string(), source: z.string(), range: z.string(),
  selectionKind: z.enum(['phrase','sentence']).optional(),
  lexeme:wordLexemeSchema.nullable().optional(),
  contextAnswer: z.string().optional(),
  modules: z.array(z.object({label: z.string(), items: z.array(z.object({text: z.string(), citation: z.string().optional(), entry:dictionaryEntrySchema.optional(),character:characterIdentitySchema.optional()}))})),
});
export type AnalysisResult = z.infer<typeof analysisResultSchema>;
export function cutoffLabel(value: ReadingCutoff) {return `第 ${value.chapter + 1} 章 · 第 ${value.paragraph + 1} 段`;}
export const connectionInfoSchema = z.object({configured:z.boolean(),model:aiModelSchema,source:z.literal('custom').optional(),revision:z.string().max(160).optional(),baseUrl:z.string().optional(),hasKey:z.boolean().optional(),keyHint:z.string().optional(),service:z.enum(['deepseek','codex','kimi','openai']).optional(),visionModel:aiModelSchema.optional()});
export type ConnectionInfo = z.infer<typeof connectionInfoSchema>;
