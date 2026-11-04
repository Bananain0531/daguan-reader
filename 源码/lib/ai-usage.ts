import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';
export class AIQuotaError extends AnalysisError {
  constructor(message:string,public readonly kind:'minute'|'user-day'|'site-day',public readonly retryAfterMs=0){super(message,429);}
}

function limit(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d{0,6}$/.test(value)) throw new AnalysisError('AI 使用额度配置无效，请联系站点管理员。', 503);
  return Number(value);
}
export async function reserveAIRequest(owner?: string, now = Date.now(), background=false) {
  if (env.AI_LIMITS_ENABLED !== 'true') return;
  if (!env.DB || !owner) throw new AnalysisError('AI 使用额度暂时无法核对，请稍后重试。', 503);
  const perUser = limit(env.AI_USER_DAILY_LIMIT, 2000), perSite = limit(env.AI_SITE_DAILY_LIMIT, 8000),
    perMinute = Math.max(1,limit(env.AI_USER_MINUTE_LIMIT, 20)-(background?4:0)), day = new Date(now).toISOString().slice(0, 10);
  // A single INSERT ... SELECT reserves a real provider attempt under all
  // three limits. SQLite serializes this write, including across Worker isolates.
  const result = await env.DB.prepare(`INSERT INTO reading_ai_usage (id, owner_id, day, created_at)
    SELECT ?, ?, ?, ? WHERE
      (SELECT COUNT(*) FROM reading_ai_usage WHERE day = ?) < ? AND
      (SELECT COUNT(*) FROM reading_ai_usage WHERE day = ? AND owner_id = ?) < ? AND
      (SELECT COUNT(*) FROM reading_ai_usage WHERE owner_id = ? AND created_at > ?) < ?`)
    .bind(crypto.randomUUID(), owner, day, now, day, perSite, day, owner, perUser, owner, now - 60_000, perMinute).run();
  if (result.meta.changes) return;
  const counts = await env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM reading_ai_usage WHERE day = ?) AS site,
    (SELECT COUNT(*) FROM reading_ai_usage WHERE day = ? AND owner_id = ?) AS user,
    (SELECT COUNT(*) FROM reading_ai_usage WHERE owner_id = ? AND created_at > ?) AS minute,
    (SELECT MIN(created_at) FROM reading_ai_usage WHERE owner_id = ? AND created_at > ?) AS oldest`)
    .bind(day, day, owner, owner, now - 60_000, owner, now - 60_000).first<{site: number; user: number; minute: number;oldest:number|null}>();
  if (counts && counts.site >= perSite) throw new AIQuotaError('站点今日 AI 使用额度已用完，请明天再试。已保存的解释仍可查看。','site-day');
  if (counts && counts.user >= perUser) throw new AIQuotaError('你今日的 AI 使用额度已用完，请明天再试。长书总结的分段调用也计入额度。','user-day');
  if(counts&&counts.minute>=perMinute)throw new AIQuotaError('AI 调用较频繁，请稍等一分钟再试。长书总结会产生多次调用，已完成的笔记会保留。','minute',Math.max(1000,Math.min(61000,(counts.oldest??now)+60001-now)));
  throw new AnalysisError('AI 使用额度暂时无法核对，请稍后重试。',503);
}
