import {z} from 'zod/v3';
import {wordLexemeSchema,aiModelSchema} from './analysis-types';

export const aiDictionaryRequestSchema=z.object({
  headword:wordLexemeSchema.shape.headword,
  model:aiModelSchema.optional(),
  connectionRevision:z.string().min(1).max(160).optional(),
}).strict();
export type AIDictionaryRequest=z.infer<typeof aiDictionaryRequestSchema>;

// A common verb can have more than four valid senses. Keep the same total
// bound for flat provider rows, grouped responses, cached entries and clients.
export const aiDictionaryLimits={groups:6,meaningsPerGroup:12,totalMeanings:24,meaningLength:100} as const;
const dictionaryGroupSchema=z.object({
  pos:wordLexemeSchema.shape.pos,
  meanings:z.array(z.string().trim().min(1).max(aiDictionaryLimits.meaningLength)).min(1).max(aiDictionaryLimits.meaningsPerGroup),
}).strict();
export const aiDictionaryContentSchema=z.object({
  headword:wordLexemeSchema.shape.headword,
  groups:z.array(dictionaryGroupSchema).max(aiDictionaryLimits.groups),
}).strict().superRefine((value,context)=>{
  const categories=value.groups.map(group=>['v.','vt.','vi.'].includes(group.pos)?'v.':group.pos);
  if(new Set(categories).size!==categories.length)
    context.addIssue({code:z.ZodIssueCode.custom,path:['groups'],message:'Dictionary parts of speech must not repeat.'});
  if(value.groups.reduce((count,group)=>count+group.meanings.length,0)>aiDictionaryLimits.totalMeanings)
    context.addIssue({code:z.ZodIssueCode.custom,path:['groups'],message:'Dictionary has too many meanings.'});
});
export type AIDictionaryContent=z.infer<typeof aiDictionaryContentSchema>;
export const aiDictionaryResultSchema=z.object({
  headword:wordLexemeSchema.shape.headword,
  groups:z.array(dictionaryGroupSchema).max(aiDictionaryLimits.groups),
  model:aiModelSchema,
  cached:z.boolean().optional(),
}).strict().superRefine((value,context)=>{
  if(!aiDictionaryContentSchema.safeParse({headword:value.headword,groups:value.groups}).success)
    context.addIssue({code:z.ZodIssueCode.custom,path:['groups'],message:'Dictionary groups are invalid.'});
});
export type AIDictionaryResult=z.infer<typeof aiDictionaryResultSchema>;
