import {env} from 'cloudflare:workers';
import {readerAccount} from '@/lib/account-user';

const coinMicros = 1_000_000;
const priceCoins = 2;
const skins = [
  {id: 'jiangnan-mist', name: '江南烟雨', version: 1},
  {id: 'qinglv-mountains', name: '青绿千峰', version: 1},
] as const;
const packages = {
  'jiangnan-mist': () => import('./assets/jiangnan-mist.json'),
  'qinglv-mountains': () => import('./assets/qinglv-mountains.json'),
};

function json(body: unknown, status = 200) {
  return Response.json(body, {status, headers: {'Cache-Control': 'private, no-store'}});
}

function failure(error: string, errorCode: string, status: number) {
  return json({error, errorCode}, status);
}

async function catalog(db: D1Database, owner: string) {
  const row = await db.prepare(
    'SELECT COALESCE(w.balance-w.reserved,0) AS availableMicros,' +
    ' EXISTS(SELECT 1 FROM transight_skin_purchases WHERE owner_id=u.id AND skin_id=?) AS ownsFirst,' +
    ' EXISTS(SELECT 1 FROM transight_skin_purchases WHERE owner_id=u.id AND skin_id=?) AS ownsSecond' +
    ' FROM transight_auth_users u LEFT JOIN billing_wallets w ON w.owner_id=u.id WHERE u.id=?',
  ).bind(skins[0].id, skins[1].id, owner).first<{availableMicros: number; ownsFirst: number; ownsSecond: number}>();
  const purchased = [Boolean(row?.ownsFirst), Boolean(row?.ownsSecond)];
  return json({availableMicros: row?.availableMicros ?? 0, coinMicros,
    skins: skins.map((skin, index) => ({...skin, priceCoins, owned: purchased[index]})),
  });
}

export async function skinRoute(request: Request) {
  const url = new URL(request.url);
  const match = /^\/api\/skins\/([a-z-]+)\/(purchase|download)$/.exec(url.pathname);
  const skin = skins.find(item => item.id === match?.[1]);
  const getCatalog = url.pathname === '/api/skins' && request.method === 'GET';
  const download = match?.[2] === 'download' && request.method === 'GET';
  const purchase = match?.[2] === 'purchase' && request.method === 'POST';
  if (url.search || !(getCatalog || skin && (download || purchase))) {
    return failure('找不到这个皮肤功能。', 'not_found', 404);
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      purchase && request.headers.get('origin') !== url.origin) {
    return failure('请求来源无效。', 'invalid_origin', 403);
  }
  try {
    const user = await readerAccount();
    const owner = user?.provider === 'transight' && user.id.startsWith('transight:') ? user.id.slice(10) : '';
    if (!owner) return failure('请先登录。', 'authentication_required', 401);
    const db = env.DB;
    if (!db) return failure('皮肤服务暂不可用，请稍后重试。', 'skin_service_unavailable', 503);
    if (!skin) return await catalog(db, owner);

    if (download) {
      const entitlement = await db.prepare('SELECT 1 FROM transight_skin_purchases WHERE owner_id=? AND skin_id=?')
        .bind(owner, skin.id).first();
      if (!entitlement) return failure('购买后即可下载皮肤。', 'skin_not_owned', 403);
      const {default: artwork} = await packages[skin.id]();
      return json({id: skin.id, version: skin.version, image: artwork.image});
    }

    if (env.APP_SERVICE_MODE === 'setup') {
      return failure('皮肤购买暂未开放。', 'skin_purchase_unavailable', 503);
    }
    if (!request.headers.get('content-type')?.startsWith('application/json')) {
      return failure('请求格式无效。', 'invalid_body', 415);
    }
    let body: unknown;
    try { body = await request.json(); } catch { body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length > 0) {
      return failure('请求格式无效。', 'invalid_body', 400);
    }

    // The database trigger commits or rolls back the entitlement and debit together.
    await db.prepare('INSERT INTO transight_skin_purchases(owner_id,skin_id,amount,purchased_at) VALUES (?,?,?,?)' +
      ' ON CONFLICT(owner_id,skin_id) DO NOTHING').bind(owner, skin.id, priceCoins * coinMicros, Date.now()).run();
    return await catalog(db, owner);
  } catch (error) {
    const detail = String(error);
    if (detail.includes('insufficient_available_balance')) {
      return failure('可用虚拟币不足。', 'insufficient_available_balance', 409);
    }
    if (detail.includes('account_inactive')) {
      return failure('请重新登录后再试。', 'authentication_required', 401);
    }
    return failure('皮肤服务暂不可用，请稍后重试。', 'skin_service_unavailable', 503);
  }
}
