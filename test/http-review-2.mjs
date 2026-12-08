// /code-review round 2 (remote MCP, 0.47.0).
//
// 1. Downloads in HTTP mode never buffer a whole large file: a declared 30 MB
//    file is not read, a stream without Content-Length is cut off past 25 MB
//    (its fetch aborted), a 12 MB PDF is not parsed. stdio reads as before.
// 2. The per-IP limiter counts refused tokens only: 700 valid tokens from one
//    IP pass, the 601st refused token is 429, 600 session 5xx lock nothing.
// 3. A stdio start never loads http.js or the SDK's Streamable HTTP transport.
// 4. Ticket tools that also need tasks:* are withdrawn when the scopes reach
//    no tasks scope (always at employee level).
//
// Break-verified on dist/ (each alone, test run, file restored):
// - R1 readBodyCapped() given no cap (client.js): the 30 MB and stream checks
//   see the file read (binary description, the whole stream sent).
// - R2 the declared Content-Length check removed: "declared 30 MB: not read"
//   sees most of the 30 MB sent before the stream cap stops it.
// - R3 the 10 MB PDF check removed (attachments.js): pdfjs runs, the check
//   sees "Could not extract text".
// - R4 ipMisses.hit() on every answer again: "700 valid tokens" sees 429.
// - R5 a static `import './http.js'` added to index.js: the stdio spy sees it.
// - R6 withdrawTicketToolsWithoutTaskScopes() not called (http.js): the
//   employee and tickets-only checks list the three tools.
//
// Needs a build first. Run: node test/http-review-2.mjs
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checker } from './support/harness.mjs';
import { downloadAttachment, downloadTicketAttachment } from '../dist/attachments.js';
import { HTTP_DOWNLOAD_MAX_BYTES } from '../dist/client.js';

const { check, has, done } = checker();
const MB = 1024 * 1024;

// ---- 1. downloads ------------------------------------------------------------
const sent = {};
const files = createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.split('/').pop();
  sent[name] = 0;
  const stream = (total, headers) => {
    res.writeHead(200, headers);
    const chunk = Buffer.alloc(256 * 1024, 0x41);
    const pump = () => {
      while (sent[name] < total) {
        sent[name] += chunk.length;
        if (!res.write(chunk)) return res.once('drain', pump);
      }
      res.end();
    };
    res.on('close', () => {});
    res.on('error', () => {});
    pump();
  };
  if (name === 'declared') return stream(30 * MB, { 'content-type': 'application/octet-stream', 'content-length': String(30 * MB) });
  if (name === 'chunked') return stream(40 * MB, { 'content-type': 'application/octet-stream' });
  if (name === 'bigpdf') return stream(12 * MB, { 'content-type': 'application/pdf', 'content-length': String(12 * MB) });
  if (name === 'small') return stream(1 * MB, { 'content-type': 'application/octet-stream', 'content-length': String(1 * MB) });
  res.writeHead(404).end();
});
files.listen(0, '127.0.0.1');
await once(files, 'listening');
const filesBase = `http://127.0.0.1:${files.address().port}`;

const httpCfg = {
  baseUrl: filesBase,
  appUrl: 'https://app.example.test',
  mode: 'admin',
  transport: 'http',
  auth: { kind: 'bearer', token: 't', internalSecret: 's' },
};
const stdioCfg = { baseUrl: filesBase, mode: 'admin', apiKey: 'k', auth: { kind: 'key', key: 'k' }, transport: 'stdio' };
const settle = () => new Promise((r) => setTimeout(r, 300));

check('the cap is 25 MB', HTTP_DOWNLOAD_MAX_BYTES, 25 * MB);
const declared = await downloadAttachment(httpCfg, 1, 'declared', {});
await settle();
has('declared 30 MB: described as too large', declared, 'file too large to read here');
has('declared 30 MB: the declared size is named', declared, '30.0 MB');
has('declared 30 MB: a link to open it in Clokio', declared, 'Open it in Clokio: https://app.example.test/tasks/1/view');
check('declared 30 MB: not read (under 8 MB left the server)', sent.declared < 8 * MB, true);

const chunked = await downloadTicketAttachment(httpCfg, 5, 'chunked', {});
await settle();
has('stream without Content-Length past 25 MB: too large', chunked, 'file too large to read here');
has('stream cut: the ticket link', chunked, 'https://app.example.test/tickets/5');
check('stream cut: the server stopped well before 40 MB', sent.chunked < 34 * MB, true);

const pdf = await downloadAttachment(httpCfg, 1, 'bigpdf', {});
check('12 MB PDF: not parsed', [pdf?.kind, /larger than 10 MB/.test(pdf?.error ?? ''), pdf?.pages, pdf?.file_size], ['pdf', true, undefined, 12 * MB]);

const small = await downloadAttachment(httpCfg, 1, 'small', {});
has('a 1 MB file is read as before', small, '[binary file: application/octet-stream, 1024.0 KB]');

const stdio = await downloadAttachment(stdioCfg, 1, 'declared', {});
has('stdio: the 30 MB file is still read whole', stdio, '[binary file: application/octet-stream, 30720.0 KB]');
files.close();

// ---- 2 and 4. the spawned server -------------------------------------------------
const rnd = () => randomBytes(10).toString('hex');
const SECRET = `sec${rnd()}`;
const ACTING = ['tickets:read', 'tickets:write', 'tickets:send', 'crm:read', 'crm:write', 'todos:read', 'todos:write'];
const sessionFor = {
  emp: ['employee', ACTING],
  ticketsOnly: ['organization', ['tickets:read', 'tickets:write']],
  ticketsTasks: ['organization', ['tickets:read', 'tickets:write', 'tasks:read']],
  full: ['organization', ['full']],
};
const T = Object.fromEntries(Object.keys(sessionFor).map((k) => [k, `tok${k}${rnd()}`]));
let sessionCalls = 0;
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const tok = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const send = (status, json) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
    if (new URL(req.url, 'http://x').pathname !== '/api/mcp/session') return send(200, { status: 'success', data: [] });
    sessionCalls++;
    if (req.headers['x-clokio-mcp'] !== SECRET) return send(401, { status: 'error' });
    for (const [k, [level, scopes]] of Object.entries(sessionFor)) if (tok === T[k]) return send(200, { status: 'success', data: { level, scopes } });
    if (tok.startsWith('tokOK')) return send(200, { status: 'success', data: { level: 'employee', scopes: ACTING } });
    if (tok.startsWith('tokERR')) return send(500, { status: 'error' });
    return send(401, { status: 'error' });
  });
});
fake.listen(0, '127.0.0.1');
await once(fake, 'listening');

const env = { ...process.env };
for (const k of ['CLOKIO_API_KEY', 'CLOKIO_EMPLOYEE_KEY', 'CLOKIO_DEFAULT_ACTOR', 'CLOKIO_TOOLSETS']) delete env[k];
Object.assign(env, { PORT: '0', CLOKIO_BASE_URL: `http://127.0.0.1:${fake.address().port}`, MCP_INTERNAL_SECRET: SECRET });
const child = spawn('node', ['dist/index.js', '--http'], { env });
let logs = '';
child.stdout.on('data', (d) => { logs += d; });
child.stderr.on('data', (d) => { logs += d; });
try {
  const t0 = Date.now();
  let port;
  while (!port && Date.now() - t0 < 10_000) {
    port = logs.match(/listening on port (\d+)/)?.[1];
    if (!port) await new Promise((r) => setTimeout(r, 25));
  }
  if (!port) throw new Error(`server did not start: ${logs}`);
  const post = (token, ip, method = 'tools/list') =>
    fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Real-IP': ip },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }),
    });
  const many = async (n, makeToken, ip) => {
    const out = [];
    for (let i = 0; i < n; i += 50) {
      out.push(...(await Promise.all(Array.from({ length: Math.min(50, n - i) }, () => post(makeToken(), ip).then((r) => r.status)))));
    }
    return out;
  };
  const count = (list) => list.reduce((m, s) => ({ ...m, [s]: (m[s] ?? 0) + 1 }), {});

  const valid = await many(700, () => `tokOK${rnd()}`, '198.51.100.10');
  check('700 distinct valid tokens from one IP: no 429', count(valid), { 200: 700 });

  const errs = await many(600, () => `tokERR${rnd()}`, '198.51.100.11');
  check('600 session 5xx from one IP: all 503', count(errs), { 503: 600 });
  check('after 600 errors the IP is not locked (a refused token is 401)', (await post(`tokBAD${rnd()}`, '198.51.100.11')).status, 401);
  check('after 600 errors a valid token still works', (await post(`tokOK${rnd()}`, '198.51.100.11')).status, 200);

  const refused = await many(600, () => `tokBAD${rnd()}`, '198.51.100.12');
  check('600 refused tokens from one IP: all 401', count(refused), { 401: 600 });
  const before = sessionCalls;
  const r601 = await post(`tokBAD${rnd()}`, '198.51.100.12');
  check('the 601st refused token: 429 with Retry-After, Clokio not asked', [r601.status, Number(r601.headers.get('retry-after')) > 0, sessionCalls - before], [429, true, 0]);

  const NEEDS_TASKS = ['clokio_list_ticket_tasks', 'clokio_create_task_from_ticket', 'clokio_get_contact_client'];
  const toolsOf = async (tok) => new Set(((await (await post(tok, '203.0.113.5')).json())?.result?.tools ?? []).map((t) => t.name));
  const emp = await toolsOf(T.emp);
  check('employee level: ticket tools present', emp.has('clokio_list_tickets'), true);
  check('employee level: the tasks:* ticket tools absent', NEEDS_TASKS.filter((n) => emp.has(n)), []);
  const only = await toolsOf(T.ticketsOnly);
  check('org, tickets scopes only: the tasks:* ticket tools absent', [only.has('clokio_list_tickets'), NEEDS_TASKS.filter((n) => only.has(n))], [true, []]);
  const withTasks = await toolsOf(T.ticketsTasks);
  check('org, tickets + tasks:read: the tasks:* ticket tools present', NEEDS_TASKS.filter((n) => withTasks.has(n)), NEEDS_TASKS);
  const full = await toolsOf(T.full);
  check('org, full: the tasks:* ticket tools present', NEEDS_TASKS.filter((n) => full.has(n)), NEEDS_TASKS);
} finally {
  child.kill();
  fake.close();
}

// ---- 3. stdio never loads the HTTP stack ----------------------------------------
const index = readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8');
check('index.js: no static import of http.js', /^\s*import\s[^;]*['"]\.\/http\.js['"]/m.test(index), false);
has('index.js: http.js loaded with await import()', index, "await import('./http.js')");
const spyDir = mkdtempSync(join(tmpdir(), 'clokio-spy-'));
const loaded = (args, file) => {
  const spyEnv = { ...process.env, LOAD_SPY_FILE: file, MCP_INTERNAL_SECRET: '' };
  for (const k of ['CLOKIO_API_KEY', 'CLOKIO_EMPLOYEE_KEY', 'CLOKIO_DEFAULT_ACTOR', 'CLOKIO_TOOLSETS']) delete spyEnv[k];
  // No key (stdio) and no secret (--http): each start fails right after choosing its path.
  spawnSync('node', ['--import', './test/support/load-spy.mjs', 'dist/index.js', ...args], { env: spyEnv, timeout: 15_000 });
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};
const stdioLoads = loaded([], join(spyDir, 'stdio.txt'));
const httpLoads = loaded(['--http'], join(spyDir, 'http.txt'));
check('spy works: a stdio start loads index.js and toolsets.js', [/dist\/index\.js$/m.test(stdioLoads), /dist\/toolsets\.js$/m.test(stdioLoads)], [true, true]);
check('a stdio start loads neither http.js nor the Streamable HTTP transport', [/dist\/http\.js$/m.test(stdioLoads), /webStandardStreamableHttp\.js$/m.test(stdioLoads)], [false, false]);
check('control: an --http start loads both', [/dist\/http\.js$/m.test(httpLoads), /webStandardStreamableHttp\.js$/m.test(httpLoads)], [true, true]);

done();
