import {z} from 'zod/v3';
import {activeLocalWorkspace, localGet, localSet} from '../local-data/database';

export const AI_SETTINGS_KEY = 'ai:settings';
export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
export const DEEPSEEK_MODEL = 'deepseek-flash';
export const modelSchema = z.literal(DEEPSEEK_MODEL);
// Existing backups and completed usage records may name an older model.
export const storedModelSchema = z.enum([DEEPSEEK_MODEL, 'deepseek-v4-pro']);
export type DeepSeekModel = z.infer<typeof modelSchema>;
export const ratesSchema = z.object({
  hit: z.number().finite().min(0).max(10000),
  miss: z.number().finite().min(0).max(10000),
  output: z.number().finite().min(0).max(10000),
}).strict();
const priceSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  version: z.string().regex(/^[a-z0-9-]{1,48}$/),
  peak: ratesSchema,
  offPeak: ratesSchema,
}).strict();
export const aiSettingsSchema = z.object({
  model: storedModelSchema.transform((): DeepSeekModel => DEEPSEEK_MODEL),
  thinking: z.boolean(),
  // Older libraries include this value in cache keys. It is never sent to the provider.
  maxTokens: z.number().int().min(256).max(16000).optional(),
  priceMode: z.enum(['auto', 'peak', 'off-peak']),
  prices: z.object({
    'deepseek-flash': priceSchema,
    'deepseek-v4-pro': priceSchema,
  }).strict(),
}).strict();
export type AISettings = z.infer<typeof aiSettingsSchema>;

// Snapshot of the official USD prices per million tokens, checked 2026-11-05.
export const defaultAISettings: AISettings = {
  model: 'deepseek-flash',
  thinking: false,
  priceMode: 'auto',
  prices: {
    'deepseek-flash': {
      currency: 'USD', version: 'deepseek-2026-11-05',
      peak: {hit: 0.006, miss: 0.3, output: 1.2},
      offPeak: {hit: 0.003, miss: 0.15, output: 0.6},
    },
    'deepseek-v4-pro': {
      currency: 'USD', version: 'deepseek-2026-11-05',
      peak: {hit: 0.044, miss: 1.32, output: 3.96},
      offPeak: {hit: 0.022, miss: 0.66, output: 1.98},
    },
  },
};

export async function readAISettings(workspace = activeLocalWorkspace()) {
  const parsed = aiSettingsSchema.safeParse(await localGet(workspace, AI_SETTINGS_KEY));
  return parsed.success ? parsed.data : defaultAISettings;
}

export async function saveAISettings(workspace: string, settings: AISettings) {
  await localSet(workspace, AI_SETTINGS_KEY, aiSettingsSchema.parse(settings));
}

export function settingsRevision(settings: AISettings) {
  return ['deepseek-direct-v1', settings.model, settings.thinking ? 'thinking' : 'instant', settings.maxTokens ?? 8000].join(':');
}
