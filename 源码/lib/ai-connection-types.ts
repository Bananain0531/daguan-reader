import {z} from 'zod/v3';

export const aiServiceSchema=z.enum(['generic','deepseek','qwen','doubao','glm','kimi']);
export const aiSearchProtocolSchema=z.enum(['none','deepseek','qwen','doubao','glm','kimi']);
export type AIServiceId=z.infer<typeof aiServiceSchema>;
export type AISearchProtocol=z.infer<typeof aiSearchProtocolSchema>;
export const customAIModelSchema=z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/);
const apiKeySchema=z.string().trim().max(4096).refine(value=>!value||/^[\x21-\x7e]+$/.test(value));
export const aiConnectionInputSchema=z.discriminatedUnion('source',[
  z.object({source:z.literal('platform')}).strict(),
  z.object({
    source:z.literal('custom'),baseUrl:z.string().trim().min(1).max(2048),model:customAIModelSchema,apiKey:apiKeySchema.optional(),
    service:aiServiceSchema.optional(),webSearch:z.boolean().optional(),searchProtocol:aiSearchProtocolSchema.optional(),
    visionModel:z.union([customAIModelSchema,z.literal('')]).optional(),
  }).strict(),
]);
export type AIConnectionInput=z.infer<typeof aiConnectionInputSchema>;
export type AccountAIConnection={
  source:'platform'|'custom';configured:boolean;model:string;baseUrl?:string;
  hasKey:boolean;keyHint?:string;revision:string;platformConfigured:boolean;
  service?:AIServiceId;webSearch?:boolean;searchProtocol?:AISearchProtocol;
  visionModel?:string;
};
export type ResolvedAIConfig={
  key:string;model:string;url:string;provider:'platform'|'custom';cacheIdentity:string;revision:string;
  service?:AIServiceId;webSearch?:boolean;searchProtocol?:AISearchProtocol;
  visionModel?:string;
};
