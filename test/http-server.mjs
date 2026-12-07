// Task 9 (remote MCP): the Streamable HTTP server (`dist/index.js --http`).
//
// Spawns the built server against a fake Clokio and drives it over HTTP:
// - the protected resource metadata (resource normalised to <public>/mcp);
// - POST /mcp without a bearer, with an expired one (session 401) and with a
//   token that Clokio refuses in the middle of a tool call: all three are
//   HTTP 401 with WWW-Authenticate resource_metadata (Review Focus 3), never a
//   tool-level error text;
// - employee level: task/docs tools on /api/employee, ticket/CRM/to-do tools
//   on /api/v1, both with the bearer + X-Clokio-Mcp + client IP, never a key;
// - organization level: only the toolsets the key's scopes reach ("full"
//   reaches everything);
// - the session cache (one /api/mcp/session call per token within 60 s,
//   dropped on a 401);
// - min_mcp_version above ours: still served, one warning line;
// - no token ever appears in stdout or stderr.
//
// Break-verified on dist/http.js (each applied alone, test run, file restored):
// - B1 `if (tokenRefused)` -> `if (false)`: the mid-tool checks fail with
//   [200, null] and a "Clokio API error" text in the body.
// - B2 cache.set removed: "one session call for 3 requests" sees 3.
// - B3 cache.delete removed from the mid-tool 401 branch: "dropped the cache"
//   sees 1 session call instead of 2.
// - B4 WWW-Authenticate removed from the 401: every 401 check sees null.
//
// Needs a build first (spawns dist/index.js). Run: node test/http-server.mjs
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checker } from './support/harness.mjs';
import { clientIpOf, loadHttpEnv, resourceUrl, compareVersions } from '../dist/http.js';

const { check, has, done } = checker();
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const rnd = () => randomBytes(12).toString('hex');
const T = {
  employee: `tokEMP${rnd()}`,
  org: `tokORG${rnd()}`,
  full: `tokFULL${rnd()}`,
  expired: `tokEXP${rnd()}`,
  mid: `tokMID${rnd()}`,
};
const SECRET = `sec${rnd()}`;
const PUBLIC = 'https://mcp.example.test';
const AUTH_SERVER = 'https://app.example.test';
const META_URL = `${PUBLIC}/.well-known/oauth-protected-resource`;
const WANT_WWW = `Bearer resource_metadata="${META_URL}"`;

// ---- fake Clokio -----------------------------------------------------------
const sessionHits = [];
const apiHits = [];
const tokenOf = (req) => String(req.headers.authorization ?? '').replace(/^Bearer /, '');
const ACTING = ['tickets:read', 'tickets:write', 'tickets:send', 'crm:read', 'crm:write', 'todos:read', 'todos:write'];
const session = (level, scopes, min = '0.46.0') => ({
  status: 'success',
  message: 'OK',
  data: { level, scopes, organization: { name: 'Org' }, employee_code: '00055', employee_name: 'Test Person', min_mcp_version: min },
});

const fake = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const tok = tokenOf(req);
    const hit = {
      method: req.method,
      path: u.pathname,
      token: tok,
      secret: req.headers['x-clokio-mcp'] ?? null,
      ip: req.headers['x-clokio-mcp-client-ip'] ?? null,
      apiKey: req.headers['x-api-key'] ?? null,
      employeeKey: req.headers['x-employee-key'] ?? null,
    };
    const send = (status, json, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(json));
    };
    const refuse = () => send(401, { status: 'error', message: 'Invalid or expired access token.' }, { 'www-authenticate': 'Bearer error="invalid_token"' });

    if (u.pathname === '/api/mcp/session') {
      sessionHits.push(hit);
      if (hit.secret !== SECRET || hit.apiKey || hit.employeeKey) return refuse();
      if (tok === T.employee || tok === T.mid) return send(200, session('employee', ACTING));
      if (tok === T.org) return send(200, session('organization', ['tasks:read', 'projects:read'], '9.9.9'));
      if (tok === T.full) return send(200, session('organization', ['full']));
      return refuse();
    }
    apiHits.push(hit);
    // The mid-request 401: the session said yes a moment ago, the API now says no.
    // No WWW-Authenticate here on purpose: the MCP must add its own.
    if (tok === T.mid) return send(401, { status: 'error', message: 'Invalid or expired access token.' });
    if (u.pathname.endsWith('/tasks/7')) return send(200, { status: 'success', message: 'ok', data: { id: 7, title: 'A task' } });
    return send(200, { status: 'success', message: 'ok', data: [] });
  });
});
fake.listen(0, '127.0.0.1');
await once(fake, 'listening');
const fakeBase = `http://127.0.0.1:${fake.address().port}`;

// ---- the MCP under test ----------------------------------------------------
let out = '';
let err = '';
const env = { ...process.env };
for (const k of ['CLOKIO_API_KEY', 'CLOKIO_EMPLOYEE_KEY', 'CLOKIO_DEFAULT_ACTOR', 'CLOKIO_TOOLSETS', 'MCP_TRUSTED_PROXIES']) delete env[k];
Object.assign(env, {
  PORT: '0',
  CLOKIO_BASE_URL: fakeBase,
  MCP_INTERNAL_SECRET: SECRET,
  MCP_PUBLIC_URL: `${PUBLIC}/`, // trailing slash on purpose: the resource must still be <public>/mcp
  CLOKIO_AUTH_SERVER: AUTH_SERVER,
});
const child = spawn('node', ['dist/index.js', '--http'], { env });
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { err += d; });

try {
  const t0 = Date.now();
  let port;
  while (!port && Date.now() - t0 < 10_000) {
    port = (err + out).match(/listening on port (\d+)/)?.[1];
    if (!port) await new Promise((r) => setTimeout(r, 25));
  }
  if (!port) throw new Error(`server did not start: ${err}`);
  const mcp = `http://127.0.0.1:${port}`;

  let rpcId = 1;
  const post = async (token, method, params = {}, headers = {}) => {
    const res = await fetch(`${mcp}/mcp`, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-03-26',
        'CF-Connecting-IP': '203.0.113.9',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, www: res.headers.get('www-authenticate'), json, text };
  };
  const toolNames = async (token) => new Set(((await post(token, 'tools/list')).json?.result?.tools ?? []).map((t) => t.name));
  const sessionsFor = (tok) => sessionHits.filter((h) => h.token === tok).length;

  // -- metadata, health, GET /mcp -------------------------------------------
  const wantMeta = { resource: `${PUBLIC}/mcp`, authorization_servers: [AUTH_SERVER], bearer_methods_supported: ['header'] };
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    const r = await fetch(mcp + p);
    check(`metadata ${p}`, [r.status, await r.json()], [200, wantMeta]);
  }
  const h = await fetch(`${mcp}/health`);
  check('health', [h.status, await h.json()], [200, { ok: true, version: VERSION }]);
  check('GET /mcp is 405', (await fetch(`${mcp}/mcp`)).status, 405);
  check('unknown path is 404', (await fetch(`${mcp}/nope`)).status, 404);

  // -- no bearer --------------------------------------------------------------
  const none = await post(null, 'tools/list');
  check('no bearer: 401 + resource_metadata', [none.status, none.www], [401, WANT_WWW]);
  check('no bearer: no session call', sessionHits.length, 0);

  // -- expired token (session 401) ---------------------------------------------
  const exp1 = await post(T.expired, 'tools/list');
  check('expired: HTTP 401 + resource_metadata', [exp1.status, exp1.www], [401, WANT_WWW]);
  check('expired: no JSON-RPC result', exp1.json?.result ?? null, null);
  await post(T.expired, 'tools/list');
  check('expired: not cached, asked again', sessionsFor(T.expired), 2);

  // -- employee level ------------------------------------------------------------
  const emp = await toolNames(T.employee);
  for (const name of ['clokio_whoami', 'clokio_list_tasks', 'clokio_get_task', 'clokio_get_doc', 'clokio_list_tickets', 'clokio_get_ticket', 'clokio_list_leads', 'clokio_list_todos']) {
    check(`employee tools/list has ${name}`, emp.has(name), true);
  }
  check('employee: no upload tool (HTTP mode)', emp.has('clokio_upload_task_attachment'), false);
  check('employee: no org-only toolsets', ['clokio_list_employees', 'clokio_attendance_daily', 'clokio_list_invoices', 'clokio_list_forms'].filter((n) => emp.has(n)), []);

  apiHits.length = 0;
  const task = await post(T.employee, 'tools/call', { name: 'clokio_get_task', arguments: { id: 7 } });
  const ticket = await post(T.employee, 'tools/call', { name: 'clokio_list_tickets', arguments: {} });
  check('employee task call: 200, not an error', [task.status, Boolean(task.json?.result?.isError)], [200, false]);
  check('employee ticket call: 200, not an error', [ticket.status, Boolean(ticket.json?.result?.isError)], [200, false]);
  const taskHit = apiHits.find((x) => x.path.startsWith('/api/employee/tasks'));
  const ticketHit = apiHits.find((x) => x.path.startsWith('/api/v1/tickets'));
  check('task tool hits /api/employee', taskHit?.path, '/api/employee/tasks/7');
  check('ticket tool hits /api/v1', ticketHit?.path, '/api/v1/tickets');
  for (const [label, x] of [['task', taskHit], ['ticket', ticketHit]]) {
    check(`${label} call: bearer, secret, client IP, no key`, [x?.token === T.employee, x?.secret === SECRET, x?.ip, x?.apiKey, x?.employeeKey], [true, true, '203.0.113.9', null, null]);
  }
  const s0 = sessionHits.find((x) => x.token === T.employee);
  check('session call: bearer, secret, client IP, no key', [s0?.secret === SECRET, s0?.ip, s0?.apiKey, s0?.employeeKey], [true, '203.0.113.9', null, null]);
  check('employee: one session call for 3 requests (60 s cache)', sessionsFor(T.employee), 1);

  // -- client IP sources ----------------------------------------------------------
  apiHits.length = 0;
  await post(T.employee, 'tools/call', { name: 'clokio_get_task', arguments: { id: 7 } }, { 'CF-Connecting-IP': '', 'X-Real-IP': '198.51.100.4' });
  check('X-Real-IP used without CF-Connecting-IP', apiHits[0]?.ip, '198.51.100.4');
  apiHits.length = 0;
  await post(T.employee, 'tools/call', { name: 'clokio_get_task', arguments: { id: 7 } }, { 'CF-Connecting-IP': '', 'X-Forwarded-For': '192.0.2.77, 10.0.0.1' });
  check('X-Forwarded-For ignored from an untrusted peer: socket address', apiHits[0]?.ip, '127.0.0.1');

  // -- organization level ------------------------------------------------------------
  const org = await toolNames(T.org);
  check('org [tasks:read, projects:read]: task + project tools present', ['clokio_list_tasks', 'clokio_get_task', 'clokio_whoami', 'clokio_list_projects'].map((n) => org.has(n)), [true, true, true, true]);
  check('org [tasks:read, projects:read]: other toolsets absent',
    ['clokio_list_tickets', 'clokio_get_ticket', 'clokio_list_leads', 'clokio_list_todos', 'clokio_list_employees', 'clokio_attendance_daily', 'clokio_list_invoices', 'clokio_list_forms', 'clokio_get_doc'].filter((n) => org.has(n)),
    []);
  check('different token: its own session call', sessionsFor(T.org), 1);
  apiHits.length = 0;
  await post(T.org, 'tools/call', { name: 'clokio_get_task', arguments: { id: 7 } });
  check('org task tool hits /api/v1 with the bearer, no key', [apiHits[0]?.path, apiHits[0]?.token === T.org, apiHits[0]?.apiKey], ['/api/v1/tasks/7', true, null]);
  check('min_mcp_version above ours: one warning line', (err.match(/min_mcp_version/g) ?? []).length, 1);
  has('the warning names both versions', err, '9.9.9');

  const full = await toolNames(T.full);
  check('org [full]: every toolset reached',
    ['clokio_list_tasks', 'clokio_list_tickets', 'clokio_list_leads', 'clokio_list_todos', 'clokio_list_employees', 'clokio_attendance_daily', 'clokio_list_invoices', 'clokio_list_forms', 'clokio_get_doc'].map((n) => full.has(n)),
    [true, true, true, true, true, true, true, true, true]);
  check('org [full]: still no local-file tool', full.has('clokio_upload_task_attachment'), false);

  // -- 401 in the middle of a tool call ------------------------------------------------
  const mid = await post(T.mid, 'tools/call', { name: 'clokio_get_task', arguments: { id: 7 } });
  check('mid-tool 401: HTTP 401 + resource_metadata', [mid.status, mid.www], [401, WANT_WWW]);
  check('mid-tool 401: no tool-level error text', /Clokio API error/.test(mid.text), false);
  const midTicket = await post(T.mid, 'tools/call', { name: 'clokio_list_tickets', arguments: {} });
  check('mid-tool 401 on /api/v1 too', [midTicket.status, midTicket.www], [401, WANT_WWW]);
  check('mid-tool 401 dropped the cache: session asked again each time', sessionsFor(T.mid), 2);

  // -- no token anywhere in the output -----------------------------------------------------
  const logs = out + err;
  check('no token in stdout/stderr', Object.values(T).filter((t) => logs.includes(t)), []);
  check('no secret in stdout/stderr', logs.includes(SECRET), false);
} finally {
  child.kill();
  fake.close();
}

// ---- unit: client IP and env --------------------------------------------------
const req = (headers, remoteAddress) => ({ headers, socket: { remoteAddress } });
const proxies = new Set(['10.0.0.2']);
check('ip: CF-Connecting-IP first', clientIpOf(req({ 'cf-connecting-ip': '203.0.113.1', 'x-real-ip': '198.51.100.1' }, '10.0.0.2'), proxies), '203.0.113.1');
check('ip: X-Real-IP next', clientIpOf(req({ 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '192.0.2.1' }, '10.0.0.2'), proxies), '198.51.100.1');
check('ip: XFF first hop from a trusted proxy', clientIpOf(req({ 'x-forwarded-for': '192.0.2.1, 10.0.0.9' }, '::ffff:10.0.0.2'), proxies), '192.0.2.1');
check('ip: XFF ignored from an untrusted peer', clientIpOf(req({ 'x-forwarded-for': '192.0.2.1' }, '10.0.0.3'), proxies), '10.0.0.3');
check('ip: a header that is not an IP is skipped', clientIpOf(req({ 'cf-connecting-ip': 'evil, 1.2.3.4' }, '10.0.0.3'), proxies), '10.0.0.3');
let envErr = null;
try { loadHttpEnv({ MCP_INTERNAL_SECRET: '' }); } catch (e) { envErr = e.message; }
check('env: no secret refuses to start', /MCP_INTERNAL_SECRET/.test(envErr ?? ''), true);
const defaults = loadHttpEnv({ MCP_INTERNAL_SECRET: 'x' });
check('env: defaults', [defaults.port, defaults.baseUrl, resourceUrl(defaults), defaults.authServer], [8080, 'https://app.clokio.io', 'https://mcp.clokio.io/mcp', 'https://app.clokio.io']);
check('env: trailing slashes normalised', resourceUrl(loadHttpEnv({ MCP_INTERNAL_SECRET: 'x', MCP_PUBLIC_URL: 'https://mcp.clokio.io//' })), 'https://mcp.clokio.io/mcp');
check('compareVersions', [compareVersions('0.47.0', '0.46.9'), compareVersions('0.47', '0.47.0'), compareVersions('0.9.0', '0.10.0')], [1, 0, -1]);
done();
