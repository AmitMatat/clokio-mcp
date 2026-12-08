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
 * A refused token is answered as HTTP 401 with WWW-Authenticate
 * resource_metadata, so the client refreshes it: any 401 of the session call,
 * and a 401 of an API call a tool makes when its WWW-Authenticate names
 * `invalid_token` (Clokio's mark on an auth-layer refusal of a bearer). Any
 * other 401 (a wrong clock-in PIN) is a business answer and reaches the tool
 * as error text, with the session cache kept. To keep that
 * possible after a tool has run, the transport answers in JSON mode
 * (enableJsonResponse): nothing is sent until every response is ready, and the
 * Web Standard transport hands the Response back to us before it is written.
 *
 * No token is ever logged or stored, and no request header is logged.
 * Node `http` only.
 */
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo, isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authHeaders, ClokioConfig } from './client.js';
import { VERSION } from './version.js';
import { registerAdminToolsets, registerEmployeeLevelToolsets, toolsetsForScopes } from './toolsets.js';

export interface HttpEnv {
  /** PORT, default 8080 (0 picks a free port; tests use it). */
  port: number;
  /** HOST, default: every interface. */
  host?: string;
  /** CLOKIO_BASE_URL: where the API is reached (a private address in production). */
  baseUrl: string;
  /** MCP_INTERNAL_SECRET: sent as X-Clokio-Mcp; Clokio refuses every bearer without it. */
  internalSecret: string;
  /** MCP_PUBLIC_URL without a trailing slash, e.g. https://mcp.clokio.io. */
  publicUrl: string;
  /** CLOKIO_AUTH_SERVER: the OAuth authorization server (issuer), e.g. https://app.clokio.io. */
  authServer: string;
}

const trimSlashes = (s: string) => s.replace(/\/+$/, '');

function absoluteUrl(name: string, value: string): string {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('not http(s)');
  } catch {
    throw new Error(`${name} must be an absolute http(s) URL.`);
  }
  return trimSlashes(value);
}

export function loadHttpEnv(env: NodeJS.ProcessEnv = process.env): HttpEnv {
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
  };
}

/** The resource this server protects: exactly <MCP_PUBLIC_URL>/mcp (Clokio matches it exactly). */
export function resourceUrl(env: HttpEnv): string {
  return `${env.publicUrl}/mcp`;
}

function metadataUrl(env: HttpEnv): string {
  return `${env.publicUrl}/.well-known/oauth-protected-resource`;
}

// ---------------------------------------------------------------------------
// The session answer and its cache
// ---------------------------------------------------------------------------

export interface McpSession {
  level: 'employee' | 'organization';
  scopes: string[];
  organization?: { name?: string };
  employee_code?: string;
  employee_name?: string;
  min_mcp_version?: string;
}

const SESSION_TTL_MS = 60_000;
const SESSION_CACHE_MAX = 1_000;
const SESSION_TIMEOUT_MS = 15_000;

/**
 * Session answers by sha256(token). The value is only the session answer;
 * neither the token nor its hash is ever logged.
 */
class SessionCache {
  private entries = new Map<string, { session: McpSession; expires: number }>();

  get(key: string): McpSession | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.session;
  }

  set(key: string, session: McpSession): void {
    this.entries.delete(key);
    if (this.entries.size >= SESSION_CACHE_MAX) {
      const now = Date.now();
      for (const [k, v] of this.entries) if (v.expires <= now) this.entries.delete(k);
      // Still full: drop the oldest (a Map iterates in insertion order).
      for (const k of this.entries.keys()) {
        if (this.entries.size < SESSION_CACHE_MAX) break;
        this.entries.delete(k);
      }
    }
    this.entries.set(key, { session, expires: Date.now() + SESSION_TTL_MS });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}

type SessionResult =
  | { kind: 'ok'; session: McpSession }
  | { kind: 'unauthorized' }
  | { kind: 'error'; message: string };

function bearerConfig(env: HttpEnv, token: string, clientIp: string | undefined): ClokioConfig {
  return {
    baseUrl: env.baseUrl,
    mode: 'admin',
    transport: 'http',
    auth: { kind: 'bearer', token, internalSecret: env.internalSecret, ...(clientIp ? { clientIp } : {}) },
  };
}

/** GET /api/mcp/session with the bearer headers (never a key header). */
async function fetchSession(env: HttpEnv, token: string, clientIp: string | undefined): Promise<SessionResult> {
  let res: Response;
  try {
    res = await fetch(`${env.baseUrl}/api/mcp/session`, {
      headers: { ...authHeaders(bearerConfig(env, token, clientIp)), Accept: 'application/json' },
      // Same reasoning as request(): a redirect would carry the bearer elsewhere.
      redirect: 'error',
      signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
    });
  } catch (e) {
    return { kind: 'error', message: `Could not reach Clokio: ${errorTag(e)}` };
  }
  if (res.status === 401) return { kind: 'unauthorized' };
  if (!res.ok) return { kind: 'error', message: `Clokio answered the session check with HTTP ${res.status}` };

  let data: any;
  try {
    data = ((await res.json()) as any)?.data;
  } catch {
    return { kind: 'error', message: 'Clokio answered the session check with a body that is not JSON' };
  }
  if (
    !data ||
    (data.level !== 'employee' && data.level !== 'organization') ||
    !Array.isArray(data.scopes) ||
    !data.scopes.every((s: unknown) => typeof s === 'string')
  ) {
    return { kind: 'error', message: 'Clokio answered the session check without a level and scopes' };
  }
  return { kind: 'ok', session: data as McpSession };
}

/** -1, 0 or 1 comparing two dotted numeric versions (a missing part is 0). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

const warnedMinVersions = new Set<string>();

/** Clokio wants a newer MCP: still serve the session, say so once per version. */
function warnIfOutdated(session: McpSession): void {
  const min = session.min_mcp_version;
  if (typeof min !== 'string' || !/^\d+(\.\d+)*$/.test(min)) return;
  if (compareVersions(min, VERSION) <= 0 || warnedMinVersions.has(min)) return;
  warnedMinVersions.add(min);
  process.stderr.write(
    `clokio-mcp ${VERSION}: Clokio asks for min_mcp_version ${min}; sessions are still served. Deploy a newer clokio-mcp.\n`
  );
}

const REFUSAL_LOG_INTERVAL_MS = 60_000;
let lastRefusalLog = 0;

/**
 * One line, at most once a minute, when Clokio refuses a bearer at the session
 * check. Status only, never the token: a wrong MCP_INTERNAL_SECRET makes every
 * session check 401, and this line is how that is noticed.
 */
function logSessionRefused(): void {
  const now = Date.now();
  if (now - lastRefusalLog < REFUSAL_LOG_INTERVAL_MS) return;
  lastRefusalLog = now;
  process.stderr.write(
    'clokio-mcp: Clokio refused a bearer at the session check (HTTP 401). ' +
      'If every request is refused, check MCP_INTERNAL_SECRET.\n'
  );
}

/**
 * What an error log line may say about a failure: its name and, for a network
 * failure, the cause's code (ECONNREFUSED, UND_ERR_CONNECT_TIMEOUT). Never the
 * message, which for fetch can carry the URL and for others any value.
 */
export function errorTag(e: unknown): string {
  const name = (e as Error)?.name || 'Error';
  const code = (e as { cause?: { code?: unknown } })?.cause?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? `${name} (${code})` : name;
}

/** Session-check misses per token (sha256) a minute. */
export const MISSES_PER_TOKEN = 10;
/** Session-check misses per client IP a minute: every Claude user shares a few Anthropic addresses. */
export const MISSES_PER_IP = 600;
const MISS_WINDOW_MS = 60_000;
const MISS_LIMITER_MAX = 10_000;

/**
 * Session-cache misses per key, in fixed one-minute windows. Two are used
 * (createHttpHandler): per sha256(token), 10 a minute, so one bad or
 * replayed token cannot hammer Clokio; and per client IP (X-Real-IP, see
 * clientIpOf), 600 a minute, sized for Anthropic's shared egress. A miss is
 * allowed only when BOTH have room (wait() on both, then hit() on both);
 * over either the request is 429 and Clokio is not asked. At most
 * MISS_LIMITER_MAX keys are tracked per limiter; the oldest window is evicted
 * first, so neither map can grow without bound.
 */
export class MissLimiter {
  private windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit = MISSES_PER_IP,
    private readonly windowMs = MISS_WINDOW_MS,
    private readonly max = MISS_LIMITER_MAX
  ) {}

  /** 0 when a miss would be allowed, else the seconds to wait. Counts nothing. */
  wait(key: string, now = Date.now()): number {
    const w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs || w.count < this.limit) return 0;
    return Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000));
  }

  /** 0 when the miss is allowed (and counted), else the seconds to wait. */
  hit(key: string, now = Date.now()): number {
    let w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      this.windows.delete(key);
      while (this.windows.size >= this.max) {
        const oldest = this.windows.keys().next().value as string;
        this.windows.delete(oldest);
      }
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    if (w.count >= this.limit) return Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000));
    w.count++;
    return 0;
  }

  get size(): number {
    return this.windows.size;
  }
}

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function validIp(value: string | undefined): string | undefined {
  const s = (value ?? '').trim();
  return isIP(s) ? s : undefined;
}

/**
 * The end user's IP, sent to Clokio as X-Clokio-Mcp-Client-Ip (believed there
 * only with the internal secret) and the key of the session-miss limiter.
 * X-Real-IP, else the socket address. Railway overwrites X-Real-IP with the
 * real visitor, also behind Cloudflare, so a client cannot choose it.
 * CF-Connecting-IP and X-Forwarded-For are never believed: a client can send
 * either one, and only X-Real-IP is replaced at the edge. A value that is not
 * an IP address is skipped.
 */
export function clientIpOf(req: IncomingMessage): string | undefined {
  const real = validIp(header(req, 'x-real-ip'));
  if (real) return real;
  return validIp((req.socket.remoteAddress ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, ''));
}

function bearerOf(req: IncomingMessage): string | undefined {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header(req, 'authorization') ?? '');
  return m ? m[1] : undefined;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

type BodyResult = { kind: 'ok'; body: Buffer } | { kind: 'too_large' };

/**
 * Read the request body up to MAX_BODY_BYTES. A declared Content-Length over
 * the cap is refused before a byte is read; a streamed body that passes it
 * stops being collected at that point. Either way the caller answers 413 and
 * then discards the rest (discardRest), so the client receives the 413
 * rather than a reset connection.
 */
function readBody(req: IncomingMessage): Promise<BodyResult> {
  const declared = Number(header(req, 'content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return Promise.resolve({ kind: 'too_large' });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        cleanup();
        resolve({ kind: 'too_large' });
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      resolve({ kind: 'ok', body: Buffer.concat(chunks) });
    };
    const onError = (e: Error) => {
      cleanup();
      reject(e);
    };
    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

/**
 * After an early answer (no bearer, 413, 429): let the rest of the body flow
 * into nothing so the response is delivered, and close the connection once
 * the response is out instead of reading an oversized body forever.
 */
function discardRest(req: IncomingMessage, res: ServerResponse): void {
  if (req.complete) return;
  res.once('finish', () => {
    if (!req.complete) setTimeout(() => req.destroy(), 1_000).unref();
  });
  req.resume();
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function jsonRpcError(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers);
}

// ---------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------

/** A fresh McpServer for one request, with the tools the session reaches. */
function buildMcpServer(session: McpSession, base: ClokioConfig): McpServer {
  const server = new McpServer({ name: 'clokio-mcp', version: VERSION });
  if (session.level === 'employee') {
    // The person's own surface on /api/employee, plus tickets, CRM and to-dos
    // on /api/v1 through the connection's acting key. Same bearer on both.
    registerEmployeeLevelToolsets(server, { ...base, mode: 'employee' }, { ...base, mode: 'admin' }, session.scopes);
  } else {
    registerAdminToolsets(server, { ...base, mode: 'admin' }, toolsetsForScopes(session.scopes));
  }
  return server;
}

/** The headers the transport needs; never the Authorization header. */
const FORWARDED_HEADERS = ['accept', 'content-type', 'mcp-protocol-version'];

export function createHttpHandler(env: HttpEnv) {
  const cache = new SessionCache();
  const tokenMisses = new MissLimiter(MISSES_PER_TOKEN);
  const ipMisses = new MissLimiter(MISSES_PER_IP);
  const resourceMetadata = `resource_metadata="${metadataUrl(env)}"`;
  const metadata = {
    resource: resourceUrl(env),
    authorization_servers: [env.authServer],
    bearer_methods_supported: ['header'],
  };

  // No token: name the metadata only (RFC 6750 3.1: no error code when the
  // request carried no credential). A token Clokio refused: invalid_token.
  const noToken = (res: ServerResponse) =>
    sendJson(
      res,
      401,
      { error: 'unauthorized', error_description: 'A Clokio access token is required.' },
      { 'WWW-Authenticate': `Bearer ${resourceMetadata}` }
    );
  const invalidToken = (res: ServerResponse) =>
    sendJson(
      res,
      401,
      { error: 'invalid_token', error_description: 'The access token is invalid or expired.' },
      { 'WWW-Authenticate': `Bearer error="invalid_token", ${resourceMetadata}` }
    );

  async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // The bearer first: without one nothing of the body is read.
    const token = bearerOf(req);
    if (!token) {
      discardRest(req, res);
      return noToken(res);
    }

    const read = await readBody(req);
    if (read.kind === 'too_large') {
      discardRest(req, res);
      return jsonRpcError(res, 413, 'Request body too large.', { Connection: 'close' });
    }
    const body = read.body;

    const clientIp = clientIpOf(req);
    const key = createHash('sha256').update(token).digest('hex');

    let session = cache.get(key);
    if (!session) {
      // A cache miss costs a call to Clokio: limited per token AND per
      // client IP. Both are asked before either counts, so a refusal by one
      // spends nothing of the other.
      const ipKey = clientIp ?? 'unknown';
      const wait = Math.max(tokenMisses.wait(key), ipMisses.wait(ipKey));
      if (wait) return jsonRpcError(res, 429, 'Too many requests. Try again shortly.', { 'Retry-After': String(wait) });
      tokenMisses.hit(key);
      ipMisses.hit(ipKey);

      const answer = await fetchSession(env, token, clientIp);
      if (answer.kind === 'unauthorized') {
        cache.delete(key);
        logSessionRefused();
        return invalidToken(res);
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
    const base: ClokioConfig = {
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
        if (v !== undefined) headers.set(name, v);
      }
      const response = await transport.handleRequest(
        new Request(`${env.publicUrl}/mcp`, { method: 'POST', headers, body: new Uint8Array(body) })
      );
      const payload = Buffer.from(await response.arrayBuffer());

      // Clokio refused the token during this request (a 401 marked
      // invalid_token, client.ts isTokenRefusal): it is no longer good.
      // Answer HTTP 401 (the client refreshes), never the tool result. A
      // business 401 (a wrong PIN) never sets this and stays a tool error.
      // The whole JSON-RPC answer is discarded, so a write that already
      // succeeded earlier in this request (a batch, or a tool that wrote
      // before a later call was refused) is not reported; the client may
      // retry it after refreshing, and an idempotent write (Idempotency-Key)
      // is the only kind that cannot then happen twice.
      if (tokenRefused) {
        cache.delete(key);
        return invalidToken(res);
      }

      const out: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        out[name] = value;
      });
      res.writeHead(response.status, out);
      res.end(payload);
    } finally {
      await server.close().catch(() => undefined);
    }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const method = req.method ?? 'GET';

    if (path === '/health') {
      if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      return sendJson(res, 200, { ok: true, version: VERSION });
    }

    if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
      if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
      res.end(JSON.stringify(metadata));
      return;
    }

    // /mcp/ is the same endpoint as /mcp (a client that appends a slash to
    // the connector URL must not get a 404 it cannot explain).
    if (path === '/mcp' || path === '/mcp/') {
      // Stateless: no SSE stream to open (GET) and no session to end (DELETE).
      if (method !== 'POST') return jsonRpcError(res, 405, 'Method not allowed.', { Allow: 'POST' });
      return handleMcp(req, res);
    }

    sendJson(res, 404, { error: 'not_found' });
  };
}

export async function startHttpServer(env: HttpEnv): Promise<Server> {
  const handle = createHttpHandler(env);
  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      // The error's name and code only: never its message, the request, its
      // headers or its token.
      process.stderr.write(`clokio-mcp: request failed: ${errorTag(e)}\n`);
      if (!res.headersSent) jsonRpcError(res, 500, 'Internal server error.');
      else res.end();
    });
  });
  // Timeouts. requestTimeout bounds a whole request, the tool calls included:
  // 120 s, above the session check (15 s) and the slowest expected tool (a
  // large attachment download rendered inline, tens of seconds); a request
  // still running then is cut. keepAliveTimeout 65 s outlives the 60 s idle
  // timeout common at proxies, so the proxy, never we, closes an idle
  // connection; headersTimeout must exceed it. maxRequestsPerSocket spreads
  // long-lived proxy connections across restarts.
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.maxRequestsPerSocket = 1_000;
  server.listen(env.port, env.host);
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  process.stderr.write(
    `clokio-mcp ${VERSION} HTTP mode listening on port ${port} (resource: ${resourceUrl(env)}, authorization server: ${env.authServer})\n`
  );
  const stop = () => server.close(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return server;
}
