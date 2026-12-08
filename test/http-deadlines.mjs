// /code-review round 1 (remote MCP, 0.47.0): deadlines, the shared session
// check, and HTTP-mode tool schemas / descriptions.
//
// - A tool call Clokio never answers: the request deadline answers 504 with a
//   JSON-RPC error body, the hanging fetch is aborted, the server keeps
//   serving (MCP_REQUEST_DEADLINE_MS keeps this fast).
// - The per-fetch timeout (MCP_FETCH_TIMEOUT_MS): a tool's stuck fetch ends as
//   a tool error inside the request, HTTP 200.
// - A stuck session check is bounded: by the deadline (504) and by its own
//   timeout (MCP_SESSION_TIMEOUT_MS, 503).
// - 15 parallel requests with one uncached token share one session call, no
//   429; session checks ending in 'error' (5xx) do not count against the
//   per-token limiter.
// - HTTP mode: no tool exposes `overwrite` without its save_path / save_dir,
//   and a description naming a tool this connection lacks carries the note.
//
// Break-verified on dist/ (each applied alone, test run, file restored):
// - D1 the deadline race removed from handleMcp (await work directly): the
//   hanging-tool check times out client-side instead of 504.
// - D2 fetchSignal() ignoring config.fetchTimeoutMs (client.js): the
//   per-fetch check sees the 504 deadline instead of a 200 tool error.
// - D3 the inflight.get() lookup removed: "15 parallel" sees 15 session calls
//   and 429s.
// - D4 tokenMisses.hit() also on 'error': the 11th 5xx check sees 429.
// - D5 PATH_COMPANIONS no longer applied (helpers.js): the overwrite check
//   lists the download tools.
// - D6 noteUnofferedToolMentions() not called (http.js): the note checks fail.
//
// Needs a build first (spawns dist/index.js). Run: node test/http-deadlines.mjs
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { checker } from './support/harness.mjs';
import { loadHttpEnv } from '../dist/http.js';

const { check, has, done } = checker();
const rnd = () => randomBytes(12).toString('hex');
const SECRET = `sec${rnd()}`;
const T = {
  emp: `tokEMP${rnd()}`,
  full: `tokFULL${rnd()}`,
  stuck: `tokSTUCK${rnd()}`,
  slow: `tokSLOW${rnd()}`,
  flaky: `tokFLAKY${rnd()}`,
};
const ACTING = ['tickets:read', 'tickets:write', 'tickets:send', 'crm:read', 'crm:write', 'todos:read', 'todos:write'];
const session = (level, scopes) => ({ status: 'success', message: 'OK', data: { level, scopes, min_mcp_version: '0.1.0' } });

// ---- fake Clokio ---------------------------------------------------------------
const sessionHits = [];
let abortedHangs = 0;
const fake = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const tok = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    // Never answers; counts the connection the MCP aborted.
    const hang = () => res.on('close', () => { if (!res.writableEnded) abortedHangs++; });
    if (u.pathname === '/api/mcp/session') {
      sessionHits.push(tok);
      if (req.headers['x-clokio-mcp'] !== SECRET) return send(401, { status: 'error' });
      if (tok === T.stuck) return hang();
      if (tok === T.slow) return setTimeout(() => send(200, session('employee', ACTING)), 200);
      if (tok === T.flaky) return send(500, { status: 'error', message: 'boom' });
      if (tok === T.emp) return send(200, session('employee', ACTING));
      if (tok === T.full) return send(200, session('organization', ['full']));
      return send(401, { status: 'error' });
    }
    if (u.pathname.endsWith('/tasks/666')) return hang();
    if (u.pathname.endsWith('/tasks/7')) return send(200, { status: 'success', data: { id: 7, title: 'A task' } });
    return send(200, { status: 'success', data: [] });
  });
});
fake.listen(0, '127.0.0.1');
await once(fake, 'listening');
const fakeBase = `http://127.0.0.1:${fake.address().port}`;

// ---- the MCP under test ------------------------------------------------------------
const children = [];
let logs = '';
async function startMcp(extra) {
  const env = { ...process.env };
  for (const k of ['CLOKIO_API_KEY', 'CLOKIO_EMPLOYEE_KEY', 'CLOKIO_DEFAULT_ACTOR', 'CLOKIO_TOOLSETS']) delete env[k];
  Object.assign(env, { PORT: '0', CLOKIO_BASE_URL: fakeBase, MCP_INTERNAL_SECRET: SECRET, MCP_PUBLIC_URL: 'https://mcp.example.test' }, extra);
  const child = spawn('node', ['dist/index.js', '--http'], { env });
  children.push(child);
  let text = '';
  child.stdout.on('data', (d) => { text += d; logs += d; });
  child.stderr.on('data', (d) => { text += d; logs += d; });
  const t0 = Date.now();
  let port;
  while (!port && Date.now() - t0 < 10_000) {
    port = text.match(/listening on port (\d+)/)?.[1];
    if (!port) await new Promise((r) => setTimeout(r, 25));
  }
  if (!port) throw new Error(`server did not start: ${text}`);
  const base = `http://127.0.0.1:${port}`;
  let id = 1;
  const post = async (token, method, params = {}) => {
    const started = Date.now();
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-03-26',
        'X-Real-IP': '203.0.113.9',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
    }).catch((e) => ({ status: `client gave up: ${e.name}`, text: async () => '' }));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, ms: Date.now() - started };
  };
  return { post };
}

try {
  // -- A: short deadline, default fetch timeout (60 s) -----------------------------
  const a = await startMcp({ MCP_REQUEST_DEADLINE_MS: '800' });
  const hung = await a.post(T.emp, 'tools/call', { name: 'clokio_get_task', arguments: { id: 666 } });
  check('hanging tool call: 504 within the deadline', [hung.status, hung.ms < 3_000], [504, true]);
  check('504: a JSON-RPC error body', [hung.json?.jsonrpc, typeof hung.json?.error?.message, hung.json?.id], ['2.0', 'string', null]);
  await new Promise((r) => setTimeout(r, 200));
  check('504: the hanging Clokio fetch was aborted', abortedHangs, 1);
  const after = await a.post(T.emp, 'tools/call', { name: 'clokio_get_task', arguments: { id: 7 } });
  check('the server keeps serving after a 504', [after.status, Boolean(after.json?.result?.isError)], [200, false]);
  has('the deadline is logged', logs, 'request deadline passed (800 ms)');

  const stuck = await a.post(T.stuck, 'tools/list');
  check('stuck session check: 504 within the deadline', [stuck.status, stuck.ms < 3_000], [504, true]);

  // -- B: per-fetch timeout and session timeout under a long deadline -----------------
  const b = await startMcp({ MCP_REQUEST_DEADLINE_MS: '6000', MCP_FETCH_TIMEOUT_MS: '300', MCP_SESSION_TIMEOUT_MS: '300' });
  const timed = await b.post(T.emp, 'tools/call', { name: 'clokio_get_task', arguments: { id: 666 } });
  check('per-fetch timeout: HTTP 200 with a tool error, well before the deadline', [timed.status, Boolean(timed.json?.result?.isError), timed.ms < 3_000], [200, true, true]);
  has('per-fetch timeout: the tool error says so', timed.text, 'timeout');
  const stuckB = await b.post(T.stuck, 'tools/list');
  check('stuck session check: its own timeout answers 503', [stuckB.status, stuckB.ms < 3_000], [503, true]);

  // -- shared in-flight session check --------------------------------------------------
  const before = sessionHits.filter((t) => t === T.slow).length;
  const many = await Promise.all(Array.from({ length: 15 }, () => b.post(T.slow, 'tools/list')));
  check('15 parallel requests, one uncached token: all 200', many.map((r) => r.status).filter((s) => s !== 200), []);
  check('15 parallel requests: one session call', sessionHits.filter((t) => t === T.slow).length - before, 1);

  // -- 'error' answers do not count against the per-token limiter ---------------------
  const flaky = [];
  for (let i = 0; i < 11; i++) flaky.push((await b.post(T.flaky, 'tools/list')).status);
  check("11 session checks ending in 5xx: all 503, none 429", flaky, Array(11).fill(503));
  check("11 session checks ending in 5xx: all asked Clokio", sessionHits.filter((t) => t === T.flaky).length, 11);

  // -- HTTP-mode schemas and descriptions -----------------------------------------------
  for (const [label, tok] of [['org full', T.full], ['employee', T.emp]]) {
    const tools = (await b.post(tok, 'tools/list')).json?.result?.tools ?? [];
    const names = new Set(tools.map((t) => t.name));
    check(`${label}: tools listed`, tools.length > 20, true);
    const lonely = tools
      .filter((t) => 'overwrite' in (t.inputSchema?.properties ?? {}))
      .filter((t) => !('save_path' in t.inputSchema.properties) && !('save_dir' in t.inputSchema.properties))
      .map((t) => t.name);
    check(`${label}: no tool exposes overwrite without save_path / save_dir`, lonely, []);
    const unnoted = [];
    for (const t of tools) {
      const missing = [...new Set(t.description.match(/\bclokio_[a-z0-9_]+\b/g) ?? [])].filter((n) => !names.has(n));
      if (missing.length && !missing.every((n) => t.description.includes('Not available on this connection:') && t.description.split('Not available on this connection:')[1].includes(n))) unnoted.push(t.name);
    }
    check(`${label}: every description naming an absent tool carries the note`, unnoted, []);
    if (label === 'org full') {
      const reply = tools.find((t) => t.name === 'clokio_reply_ticket');
      has('reply_ticket: names the withheld upload tool in the note', reply?.description, 'Not available on this connection: clokio_upload_ticket_attachment.');
      const dl = tools.find((t) => t.name === 'clokio_download_task_attachment');
      check('download_task_attachment: neither save_path nor overwrite', ['save_path', 'overwrite'].filter((k) => k in (dl?.inputSchema?.properties ?? {})), []);
      const get = tools.find((t) => t.name === 'clokio_get_task');
      check('a description naming only offered tools is unchanged', get?.description.includes('Not available on this connection'), false);
    }
  }

  check('no token in the logs', Object.values(T).filter((t) => logs.includes(t)), []);
  check('no secret in the logs', logs.includes(SECRET), false);
} finally {
  for (const c of children) c.kill();
  fake.close();
}

// ---- unit: env ---------------------------------------------------------------------
const d = loadHttpEnv({ MCP_INTERNAL_SECRET: 'x' });
check('env: timeout defaults', [d.requestDeadlineMs, d.fetchTimeoutMs, d.sessionTimeoutMs], [110_000, 60_000, 15_000]);
for (const bad of ['0', '-5', '1.5', 'abc', '200000']) {
  let e = null;
  try { loadHttpEnv({ MCP_INTERNAL_SECRET: 'x', MCP_REQUEST_DEADLINE_MS: bad }); } catch (x) { e = x.message; }
  check(`env: MCP_REQUEST_DEADLINE_MS=${bad} refused`, /MCP_REQUEST_DEADLINE_MS/.test(e ?? ''), true);
}
done();
