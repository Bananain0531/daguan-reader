/** Provider rate unit: integer nano-CNY/token (one CNY = 1e9 nano-CNY).
 * For an official X CNY/million tokens, configure X*1000 nano-CNY/token.
 * Wallet unit: integer micro-CNY (one CNY = 1e6 micro-CNY).
 * conversionNumerator / conversionDenominator converts nano-CNY to micro-CNY;
 * e.g. 1/1000 is cost parity. No actual provider price is supplied by default.
 */
export type Price = {version:string; model:string; maxInputTokens:number; maxOutputTokens:number; hit:number; miss:number; output:number; conversionNumerator:number; conversionDenominator:number};
export function integer(value:unknown):number { if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0) throw new Error('Invalid integer amount/token count'); return value; }
export function cost(p:Price,hit:number,miss:number,output:number) { const n=BigInt(integer(hit))*BigInt(integer(p.hit))+BigInt(integer(miss))*BigInt(integer(p.miss))+BigInt(integer(output))*BigInt(integer(p.output)); if(n>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Cost overflow'); return Number(n); }
export function charge(p:Price,value:number) { const d=BigInt(integer(p.conversionDenominator)); if(!d) throw new Error('Invalid conversion'); const n=BigInt(integer(value))*BigInt(integer(p.conversionNumerator)); const result=(n+d-BigInt(1))/d; if(result>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Charge overflow'); return Number(result); }
export function validatePrice(p:Price):Price {if(!p||typeof p.version!=='string'||!p.version.trim()||typeof p.model!=='string'||!p.model.trim())throw new Error('Invalid price identity');for(const key of ['maxInputTokens','maxOutputTokens','hit','miss','output','conversionNumerator','conversionDenominator'] as const)integer(p[key]);if(!p.maxInputTokens||!p.maxOutputTokens||!p.conversionNumerator||!p.conversionDenominator||!Math.max(p.hit,p.miss)||!p.output)throw new Error('Invalid price ceiling');charge(p,cost({...p,miss:Math.max(p.hit,p.miss)},0,p.maxInputTokens,p.maxOutputTokens));return p;}
export function readUsage(value:unknown) { if(!value||typeof value!=='object') return null; const u=value as Record<string,unknown>; try { const hit=integer(u.prompt_cache_hit_tokens),miss=integer(u.prompt_cache_miss_tokens),output=integer(u.completion_tokens); if(integer(u.prompt_tokens)!==hit+miss) return null;if(u.total_tokens!==undefined&&integer(u.total_tokens)!==hit+miss+output)return null; return {hit,miss,output}; } catch { return null; } }

