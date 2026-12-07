/**
 * HTTP mode: the hosted remote connector (Claude web and mobile).
 *
 * Clokio's Laravel app is the OAuth authorization server; this process is the
 * protected resource. Each POST /mcp carries the user's access token as
 * `Authorization: Bearer`. The token is checked with Clokio
 * (GET /api/mcp/session, answered for 60 s from a cache keyed on its sha256),
 * and the answer (employee or organization level, and the scopes) decides
 * which tools a FRESH McpServer registers for that one request. Stateless:
 * no MCP session id, nothing kept between requests but that cache.
 *
 * A 401 from Clokio, on the session call or on any API call a tool makes,
 * is answered as HTTP 401 with WWW-Authenticate resource_metadata, so the
 * client refreshes its token. It is never a tool error text. To keep that
 * possible after a tool has run, the transport answers in JSON mode
 * (enableJsonResponse): nothing is sent until every response is ready, and the
 * Web Standard transport hands the Response back to us before it is written.
 *
 * No token is ever logged or stored, and no request header is logged.
 * Node `http` only.
 */
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authHeaders } from './client.js';
import { VERSION } from './version.js';
import { registerAdminToolsets, registerEmployeeLevelToolsets, toolsetsForScopes } from './toolsets.js';
const trimSlashes = (s) => s.replace(/\/+$/, '');
function absoluteUrl(name, value) {
    try {
        const u = new URL(value);
        if (u.protocol !== 'https:' && u.protocol !== 'http:')
            throw new Error('not http(s)');
    }
    catch {
        throw new Error(`${name} must be an absolute http(s) URL.`);
    }
    return trimSlashes(value);
}
export function loadHttpEnv(env = process.env) {
    const internalSecret = env.MCP_INTERNAL_SECRET?.trim() ?? '';
    if (!internalSecret) {
        throw new Error('HTTP mode needs MCP_INTERNAL_SECRET (the shared secret Clokio checks on every bearer request).');
    }
    const rawPort = env.PORT?.trim() || '8080';
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`PORT must be a port number, got ${JSON.stringify(rawPort)}.`);
    }
    return {
        port,
        host: env.HOST?.trim() || undefined,
        baseUrl: absoluteUrl('CLOKIO_BASE_URL', env.CLOKIO_BASE_URL?.trim() || 'https://app.clokio.io'),
        internalSecret,
        publicUrl: absoluteUrl('MCP_PUBLIC_URL', env.MCP_PUBLIC_URL?.trim() || 'https://mcp.clokio.io'),
        authServer: absoluteUrl('CLOKIO_AUTH_SERVER', env.CLOKIO_AUTH_SERVER?.trim() || 'https://app.clokio.io'),
        trustedProxies: new Set((env.MCP_TRUSTED_PROXIES ?? '').split(',').map((s) => s.trim()).filter((s) => isIP(s))),
    };
}
/** The resource this server protects: exactly <MCP_PUBLIC_URL>/mcp (Clokio matches it exactly). */
export function resourceUrl(env) {
    return `${env.publicUrl}/mcp`;
}
function metadataUrl(env) {
    return `${env.publicUrl}/.well-known/oauth-protected-resource`;
}
const SESSION_TTL_MS = 60_000;
const SESSION_CACHE_MAX = 1_000;
const SESSION_TIMEOUT_MS = 15_000;
/**
 * Session answers by sha256(token). The value is only the session answer;
 * neither the token nor its hash is ever logged.
 */
class SessionCache {
    entries = new Map();
    get(key) {
        const hit = this.entries.get(key);
        if (!hit)
            return undefined;
        if (hit.expires <= Date.now()) {
            this.entries.delete(key);
            return undefined;
        }
        return hit.session;
    }
    set(key, session) {
        this.entries.delete(key);
        if (this.entries.size >= SESSION_CACHE_MAX) {
            const now = Date.now();
            for (const [k, v] of this.entries)
                if (v.expires <= now)
                    this.entries.delete(k);
            // Still full: drop the oldest (a Map iterates in insertion order).
            for (const k of this.entries.keys()) {
                if (this.entries.size < SESSION_CACHE_MAX)
                    break;
                this.entries.delete(k);
            }
        }
        this.entries.set(key, { session, expires: Date.now() + SESSION_TTL_MS });
    }
    delete(key) {
        this.entries.delete(key);
    }
}
function bearerConfig(env, token, clientIp) {
    return {
        baseUrl: env.baseUrl,
        mode: 'admin',
        transport: 'http',
        auth: { kind: 'bearer', token, internalSecret: env.internalSecret, ...(clientIp ? { clientIp } : {}) },
    };
}
/** GET /api/mcp/session with the bearer headers (never a key header). */
async function fetchSession(env, token, clientIp) {
    let res;
    try {
        res = await fetch(`${env.baseUrl}/api/mcp/session`, {
            headers: { ...authHeaders(bearerConfig(env, token, clientIp)), Accept: 'application/json' },
            // Same reasoning as request(): a redirect would carry the bearer elsewhere.
            redirect: 'error',
            signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
        });
    }
    catch (e) {
        return { kind: 'error', message: `Could not reach Clokio: ${e.message}` };
    }
    if (res.status === 401)
        return { kind: 'unauthorized' };
    if (!res.ok)
        return { kind: 'error', message: `Clokio answered the session check with HTTP ${res.status}` };
    let data;
    try {
        data = (await res.json())?.data;
    }
    catch {
        return { kind: 'error', message: 'Clokio answered the session check with a body that is not JSON' };
    }
    if (!data ||
        (data.level !== 'employee' && data.level !== 'organization') ||
        !Array.isArray(data.scopes) ||
        !data.scopes.every((s) => typeof s === 'string')) {
        return { kind: 'error', message: 'Clokio answered the session check without a level and scopes' };
    }
    return { kind: 'ok', session: data };
}
/** -1, 0 or 1 comparing two dotted numeric versions (a missing part is 0). */
export function compareVersions(a, b) {
    const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
    const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d)
            return d > 0 ? 1 : -1;
    }
    return 0;
}
const warnedMinVersions = new Set();
/** Clokio wants a newer MCP: still serve the session, say so once per version. */
function warnIfOutdated(session) {
    const min = session.min_mcp_version;
    if (typeof min !== 'string' || !/^\d+(\.\d+)*$/.test(min))
        return;
    if (compareVersions(min, VERSION) <= 0 || warnedMinVersions.has(min))
        return;
    warnedMinVersions.add(min);
    process.stderr.write(`clokio-mcp ${VERSION}: Clokio asks for min_mcp_version ${min}; sessions are still served. Deploy a newer clokio-mcp.\n`);
}
// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------
function header(req, name) {
    const v = req.headers[name];
    return Array.isArray(v) ? v[0] : v;
}
function validIp(value) {
    const s = (value ?? '').trim();
    return isIP(s) ? s : undefined;
}
/**
 * The end user's IP, sent to Clokio as X-Clokio-Mcp-Client-Ip (believed there
 * only with the internal secret). Behind Railway and Cloudflare:
 * CF-Connecting-IP, else X-Real-IP, else the first X-Forwarded-For hop when
 * the immediate peer is in MCP_TRUSTED_PROXIES, else the socket address.
 * A value that is not an IP address is skipped.
 */
export function clientIpOf(req, trustedProxies) {
    const cf = validIp(header(req, 'cf-connecting-ip'));
    if (cf)
        return cf;
    const real = validIp(header(req, 'x-real-ip'));
    if (real)
        return real;
    const peer = validIp((req.socket.remoteAddress ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, ''));
    if (peer && trustedProxies.has(peer)) {
        const first = validIp(header(req, 'x-forwarded-for')?.split(',')[0]);
        if (first)
            return first;
    }
    return peer;
}
function bearerOf(req) {
    const m = /^Bearer\s+(\S+)\s*$/i.exec(header(req, 'authorization') ?? '');
    return m ? m[1] : undefined;
}
const MAX_BODY_BYTES = 4 * 1024 * 1024;
async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES)
            return null;
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}
function sendJson(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
}
function jsonRpcError(res, status, message, headers = {}) {
    sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers);
}
// ---------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------
/** A fresh McpServer for one request, with the tools the session reaches. */
function buildMcpServer(session, base) {
    const server = new McpServer({ name: 'clokio-mcp', version: VERSION });
    if (session.level === 'employee') {
        // The person's own surface on /api/employee, plus tickets, CRM and to-dos
        // on /api/v1 through the connection's acting key. Same bearer on both.
        registerEmployeeLevelToolsets(server, { ...base, mode: 'employee' }, { ...base, mode: 'admin' }, session.scopes);
    }
    else {
        registerAdminToolsets(server, { ...base, mode: 'admin' }, toolsetsForScopes(session.scopes));
    }
    return server;
}
/** The headers the transport needs; never the Authorization header. */
const FORWARDED_HEADERS = ['accept', 'content-type', 'mcp-protocol-version'];
export function createHttpHandler(env) {
    const cache = new SessionCache();
    const wwwAuthenticate = `Bearer resource_metadata="${metadataUrl(env)}"`;
    const metadata = {
        resource: resourceUrl(env),
        authorization_servers: [env.authServer],
        bearer_methods_supported: ['header'],
    };
    const unauthorized = (res) => sendJson(res, 401, { error: 'invalid_token', error_description: 'A valid Clokio access token is required.' }, { 'WWW-Authenticate': wwwAuthenticate });
    async function handleMcp(req, res) {
        const token = bearerOf(req);
        if (!token)
            return unauthorized(res);
        const body = await readBody(req);
        if (body === null)
            return jsonRpcError(res, 413, 'Request body too large.');
        const clientIp = clientIpOf(req, env.trustedProxies);
        const key = createHash('sha256').update(token).digest('hex');
        let session = cache.get(key);
        if (!session) {
            const answer = await fetchSession(env, token, clientIp);
            if (answer.kind === 'unauthorized') {
                cache.delete(key);
                return unauthorized(res);
            }
            if (answer.kind === 'error') {
                process.stderr.write(`clokio-mcp: session check failed: ${answer.message}\n`);
                return jsonRpcError(res, 503, 'Clokio is not reachable right now. Try again shortly.');
            }
            session = answer.session;
            cache.set(key, session);
            warnIfOutdated(session);
        }
        let tokenRefused = false;
        const base = {
            ...bearerConfig(env, token, clientIp),
            onUnauthorized: () => {
                tokenRefused = true;
            },
        };
        const server = buildMcpServer(session, base);
        const transport = new WebStandardStreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
            enableJsonResponse: true,
        });
        try {
            await server.connect(transport);
            const headers = new Headers();
            for (const name of FORWARDED_HEADERS) {
                const v = header(req, name);
                if (v !== undefined)
                    headers.set(name, v);
            }
            const response = await transport.handleRequest(new Request(`${env.publicUrl}/mcp`, { method: 'POST', headers, body: new Uint8Array(body) }));
            const payload = Buffer.from(await response.arrayBuffer());
            // Any 401 from Clokio during this request: the token is no longer
            // good. Answer HTTP 401 (the client refreshes), never the tool result.
            if (tokenRefused) {
                cache.delete(key);
                return unauthorized(res);
            }
            const out = {};
            response.headers.forEach((value, name) => {
                out[name] = value;
            });
            res.writeHead(response.status, out);
            res.end(payload);
        }
        finally {
            await server.close().catch(() => undefined);
        }
    }
    return async function handle(req, res) {
        const path = new URL(req.url ?? '/', 'http://localhost').pathname;
        const method = req.method ?? 'GET';
        if (path === '/health') {
            if (method !== 'GET' && method !== 'HEAD')
                return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
            return sendJson(res, 200, { ok: true, version: VERSION });
        }
        if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
            if (method !== 'GET' && method !== 'HEAD')
                return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
            res.end(JSON.stringify(metadata));
            return;
        }
        if (path === '/mcp') {
            // Stateless: no SSE stream to open (GET) and no session to end (DELETE).
            if (method !== 'POST')
                return jsonRpcError(res, 405, 'Method not allowed.', { Allow: 'POST' });
            return handleMcp(req, res);
        }
        sendJson(res, 404, { error: 'not_found' });
    };
}
export async function startHttpServer(env) {
    const handle = createHttpHandler(env);
    const server = createServer((req, res) => {
        handle(req, res).catch((e) => {
            // The message only: never the request, its headers or its token.
            process.stderr.write(`clokio-mcp: request failed: ${e.message}\n`);
            if (!res.headersSent)
                jsonRpcError(res, 500, 'Internal server error.');
            else
                res.end();
        });
    });
    server.listen(env.port, env.host);
    await once(server, 'listening');
    const port = server.address().port;
    process.stderr.write(`clokio-mcp ${VERSION} HTTP mode listening on port ${port} (resource: ${resourceUrl(env)}, authorization server: ${env.authServer})\n`);
    const stop = () => server.close(() => process.exit(0));
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    return server;
}
