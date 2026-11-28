import {z} from 'zod/v3';
import {anchorSchema,dictionaryEntrySchema,wordLexemeSchema} from './analysis-types';

export const favoriteWordAnalysisSchema=z.object({
  primary:z.string().trim().min(1).max(6000),mode:z.enum(['demo','deepseek']),model:z.string().max(120).optional(),
  lexeme:wordLexemeSchema.nullable().optional(),
  modules:z.array(z.object({label:z.string().max(60),items:z.array(z.object({text:z.string().max(3500),entry:dictionaryEntrySchema.optional()})).max(24)})).max(8),
}).strict();
export type FavoriteWordAnalysis=z.infer<typeof favoriteWordAnalysisSchema>;
export const favoriteDictionarySchema=z.object({name:z.string().min(1).max(300),meaning:z.string().min(1).max(30000),phonetic:z.string().max(200).optional(),headword:z.string().min(1).max(80).optional()}).strict();
export type FavoriteDictionary=z.infer<typeof favoriteDictionarySchema>;
export const favoriteDetailsSchema=z.object({
  dictionary:favoriteDictionarySchema.optional(),
  ai:favoriteWordAnalysisSchema.optional(),
}).strict();
export type FavoriteDetails=z.infer<typeof favoriteDetailsSchema>;

export const favoriteInputSchema=z.object({
  bookId:z.string().min(1).max(100),kind:z.enum(['word','sentence']),
  anchor:anchorSchema.nullable().optional(),word:z.string().trim().max(80).optional(),
  meaning:z.string().max(2000).default(''),
  details:favoriteDetailsSchema.optional(),
}).strict();
export type FavoriteInput=z.infer<typeof favoriteInputSchema>;
export const favoriteSchema=z.object({
  id:z.string(),bookId:z.string(),kind:z.enum(['word','sentence']),bookTitle:z.string(),chapterTitle:z.string(),
  text:z.string(),meaning:z.string(),context:z.string(),anchor:anchorSchema.nullable(),createdAt:z.number(),available:z.boolean(),
  contextHighlight:z.object({start:z.number().int().min(0),end:z.number().int().min(1)}).strict().optional(),
  details:favoriteDetailsSchema.default({}),
});
export type Favorite=z.infer<typeof favoriteSchema>;
