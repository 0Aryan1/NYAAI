/**
 * Cloudflare Pages Function: every /api/* request to the pilot website goes on to the API server (EC2, behind Caddy),
 * so the browser sees one address. The session cookie and the CSRF token (read from document.cookie) then work as
 * they do locally through Vite's proxy, with no cross-site cookies and no CORS.
 *  - Method, path, query, headers and body pass through; responses (Set-Cookie, redirects to Google, file downloads,
 *    the event stream) come back as they are, streamed.
 *  - X-Forwarded-For is the visitor's own address (CF-Connecting-IP), so the API's per-address limits see people,
 *    not Cloudflare (TRUST_PROXY=2 on the server: this function, then Caddy).
 *  - X-NYAAI-Proxy carries a shared secret; Caddy forwards only requests that have it, so the server cannot be used
 *    directly, around this website.
 * Settings (Pages project → Settings → Variables and secrets): API_ORIGIN (https://<API_HOST>) and PROXY_SECRET.
 */
interface Env {
  API_ORIGIN?: string;
  PROXY_SECRET?: string;
}

export const onRequest = async ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  if (!env.API_ORIGIN || !env.PROXY_SECRET)
    return Response.json(
      { error: { code: 'not_configured', message: 'The API address is not set.' } },
      { status: 503 },
    );
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, env.API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete('host');
  const visitor = request.headers.get('cf-connecting-ip');
  if (visitor) headers.set('x-forwarded-for', visitor);
  else headers.delete('x-forwarded-for');
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-forwarded-host', url.host);
  headers.set('x-nyaai-proxy', env.PROXY_SECRET);
  const res = await fetch(target, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    redirect: 'manual',
  });
  return new Response(res.body, res);
};
