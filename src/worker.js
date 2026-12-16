// Worker entry point: /api/* and /p/* run code, everything else is a static file from /public.
import { onRequest as api } from './api.js';
import { onRequestGet as payLink } from './pay-link.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

function withHeaders(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!r.headers.has(k)) r.headers.set(k, v);
  return r;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return withHeaders(await api({ request, env }));
    const m = pathname.match(/^\/p\/([^/]+)$/);
    if (m) {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return withHeaders(await payLink({ params: { id: m[1] }, env }));
    }
    return env.ASSETS.fetch(request);
  },
};
