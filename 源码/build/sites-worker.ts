import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import { restoreProxyRequest } from "../lib/proxy-request.mjs";
import {readingQueueHandlers} from './reading-queue';

export default {
  ...readingQueueHandlers,
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    request = restoreProxyRequest(request, {origin: env.AUTH_PROXY_ORIGIN, secret: env.AUTH_PROXY_SECRET});
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    const response = await runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
    if (['/', '/login', '/reset-password'].includes(new URL(request.url).pathname)) {
      const privateResponse = new Response(response.body, response);
      privateResponse.headers.set('Cache-Control', 'private, no-store');
      privateResponse.headers.set('Netlify-CDN-Cache-Control', 'no-store');
      return privateResponse;
    }
    return response;
  },
};
