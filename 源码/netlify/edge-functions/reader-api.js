import {createReaderGateway} from '../reader-gateway.mjs';

export default function handler(request, context) {
  try {
    return createReaderGateway({backendOrigin: Netlify.env.get('TRANSIGHT_BACKEND_ORIGIN'),
      frontendOrigin: Netlify.env.get('TRANSIGHT_PUBLIC_ORIGIN'), proxySecret: Netlify.env.get('TRANSIGHT_PROXY_SECRET')})(request, context);
  } catch {return Response.json({error: '阅读器访问入口尚未配置完成，请稍后重试。'}, {status: 503, headers: {'Cache-Control': 'private, no-store'}});}
}
