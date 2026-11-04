// Independent App service only. Original website/free-mode routes are untouched.
// The deployment generator reuses the original tariff validator in this module.
import {selectNewPrice} from './app-service-pricing.mjs';
import {isUpdateRoute,updateResponse} from './app-update-routes.mjs';

const authPosts = new Set([
  '/api/auth/sign-up/username', '/api/auth/sign-in/username',
  '/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/update-user', '/api/auth/complete-password-reset',
]);
const skinId = '(jiangnan-mist|qinglv-mountains)';
const skinDownloadPath = new RegExp(`^/api/skins/${skinId}/download$`);
const skinPurchasePath = new RegExp(`^/api/skins/${skinId}/purchase$`);
export function serviceMode(env) {
  return env.APP_SERVICE_MODE === 'live' ? 'live' : 'setup';
}
export function liveConfigurationReady(env) {
  if (env.APP_SERVICE_READY !== 'true' || serviceMode(env) !== 'live' || env.BILLING_ENABLED !== 'true') return false;
  try {
    const prices = JSON.parse(env.BILLING_PRICES_JSON || '[]');
    if (!Array.isArray(prices) || !prices.length) return false;
    const models = new Set();
    for (const price of prices) {
      const validated = selectNewPrice(price);
      if (models.has(validated.model)) return false;
      models.add(validated.model);
    }
    return models.has(env.DEEPSEEK_MODEL || 'deepseek-flash');
  } catch { return false; }
}
export function setupRouteAllowed(path, method) {
  if (method === 'POST') return authPosts.has(path);
  if (method !== 'GET') return false;
  if (path === '/api/skins' || skinDownloadPath.test(path)) return true;
  return new Set([
    '/api/account', '/api/auth/get-session', '/api/wallet',
    '/api/admin/accounts',
    '/api/admin/reconciliations',
  ]).has(path) || /^\/api\/admin\/accounts\/[a-zA-Z0-9:_-]+\/usage$/.test(path);
}
export function liveRouteAllowed(path, method) {
  if (setupRouteAllowed(path, method)) return true;
  if (path === '/api/analysis/provider') return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  if (path === '/api/analysis/connection') return method === 'GET';
  if (path === '/api/assist/v2/connection') return method === 'GET' || method === 'POST';
  if (method !== 'POST') return false;
  return path === '/api/assist/v2'
    || skinPurchasePath.test(path)
    || /^\/api\/admin\/accounts\/[a-zA-Z0-9:_-]+\/(credit|revoke|close|reset-password)$/.test(path)
    || /^\/api\/admin\/reconciliations\/[a-zA-Z0-9:_-]+\/(settle|release|preview)$/.test(path);
}
export function closedResponse(env) {
  const setup = serviceMode(env) === 'setup';
  return Response.json({
    error: setup ? '服务尚未正式开放，当前可注册、登录并查看账户。额度操作和 AI 服务暂未开放。' : '服务计费配置尚未就绪，请联系管理员。',
    code: setup ? 'app_service_setup' : 'app_service_configuration_required',
    serviceMode: serviceMode(env),
  }, {status: 503, headers: {'cache-control': 'private, no-store', 'x-app-service-mode': serviceMode(env)}});
}
export function createApiOnlyWorker(original) {
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (url.pathname === '/api/health' && request.method === 'GET') {
        const ready = liveConfigurationReady(env);
        return Response.json({service: 'transight-independent-app-api', status: env.APP_SERVICE_READY === 'true' ? 'ready' : 'initializing', schemaVersion: 29,
          serviceMode: serviceMode(env), operationsEnabled: ready}, {headers: {'cache-control': 'no-store'}});
      }
      // Resource creation and secret upload may deploy early. Before the new
      // database/admin is verified, never delegate even registration or reads.
      if (env.APP_SERVICE_READY !== 'true') return Response.json({error:'App service is initializing.',code:'app_service_initializing'},
        {status:503,headers:{'cache-control':'no-store'}});
      if (isUpdateRoute(url.pathname)) {
        // Signed repair updates remain available if a billing tariff expires.
        if (serviceMode(env) !== 'live') return closedResponse(env);
        return updateResponse(request,env);
      }
      if (!url.pathname.startsWith('/api/') || url.pathname.includes('%') || url.pathname.includes('\\'))
        return Response.json({error: 'Not found'}, {status: 404, headers: {'cache-control': 'no-store'}});
      // A narrow route/method allowlist proves unknown/new AI or money endpoints
      // cannot execute while setting up, even if an inherited env contains keys.
      if (!setupRouteAllowed(url.pathname, request.method) && !liveConfigurationReady(env)) return closedResponse(env);
      // Live is still an App API allowlist. Legacy web/cloud-job/R2 endpoints
      // cannot bypass the current authenticated and billed /assist/v2 pipeline.
      if (!liveRouteAllowed(url.pathname, request.method))
        return Response.json({error: '此接口未在独立 App 服务中开放。', code: 'app_route_not_enabled'},
          {status: 404, headers: {'cache-control': 'private, no-store'}});
      return original.fetch(request, env, ctx);
    },
    ...(typeof original.queue === 'function' ? {
      async queue(batch, env, ctx) {
        // This App has no cloud-book job API or queue binding. Never execute
        // legacy queued jobs in either mode; retain any accidental delivery.
        batch.retryAll({delaySeconds: 60});
      },
    } : {}),
  };
}
