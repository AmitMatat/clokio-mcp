// Several running timers (0.45.0, backend feature/parallel-timers): the timer
// tools send the new fields to the routes the backend serves, and no tool
// description still talks about "the running timer" (there can be several).
//
// Stubs the HTTP layer and asserts real methods, paths and bodies.
// Run by hand:  npm run build && node test/parallel-timers.mjs
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';

let fails = 0;
const check = (label, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  const ok = g === w;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${g}${ok ? '' : `   (want ${w})`}`);
};

const E1 = { id: 11, task_id: 5, running: true, check_in: '2026-12-07T08:00:00Z', check_out: null };
const E2 = { id: 12, task_id: 6, running: true, check_in: '2026-12-07T08:30:00Z', check_out: null };

const hits = [];
const srv = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    const u = new URL(req.url, 'http://x');
    const path = u.pathname.replace('/api/v1', '');
    hits.push({ method: req.method, path, body: raw ? JSON.parse(raw) : null });
    let data = { entry: E2 };
    if (path === '/timer/stop-all') data = { entries: [E1, E2] };
    if (path === '/timer/active') data = { entry: E2, entries: [E1, E2] };
    if (path === '/timer/start' && raw.includes('"task_id":99')) {
      res.writeHead(409, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', message: 'A timer is already running on this task.', code: 'TIMER_ON_TASK', data: { entry: E1 } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    if (path === '/timer/start') data = { entry: E2, stopped_entry: E1, stopped_entries: [E1] };
    res.end(JSON.stringify({ status: 'success', message: 'ok', data }));
  });
});
srv.listen(0, '127.0.0.1');
await once(srv, 'listening');
const base = `http://127.0.0.1:${srv.address().port}`;

const calls = [
  ['clokio_start_timer', { task_id: 6, replace_entry_id: 11 }],
  ['clokio_stop_timer', { entry_id: 12 }],
  ['clokio_stop_timer', {}],
  ['clokio_stop_all_timers', {}],
  ['clokio_get_active_timer', {}],
  ['clokio_start_timer', { task_id: 99 }],
];
const lines = [
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}',
  '{"jsonrpc":"2.0","method":"notifications/initialized"}',
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}',
  ...calls.map(([name, args], i) => JSON.stringify({ jsonrpc: '2.0', id: 100 + i, method: 'tools/call', params: { name, arguments: args } })),
];

const child = spawn('node', ['dist/index.js'], { env: { ...process.env, CLOKIO_BASE_URL: base, CLOKIO_API_KEY: 'clk_test' } });
const results = {};
let buf = '';
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try { const m = JSON.parse(line); if (m.id === 2 || m.id >= 100) results[m.id] = m; } catch {}
  }
});
for (const line of lines) {
  const id = JSON.parse(line).id;
  child.stdin.write(line + '\n');
  if (id === 2 || id >= 100) {
    const t0 = Date.now();
    while (!results[id] && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 10));
  }
}
child.kill();
srv.close();

const errored = (id) => Boolean(results[id]?.result?.isError || results[id]?.error);
check('the five good calls succeed', [100, 101, 102, 103, 104].map(errored), [false, false, false, false, false]);
check('the HTTP calls, in order', hits.map((h) => [h.method, h.path]), [
  ['POST', '/timer/start'], ['POST', '/timer/stop'], ['POST', '/timer/stop'], ['POST', '/timer/stop-all'], ['GET', '/timer/active'], ['POST', '/timer/start'],
]);
check('start passes replace_entry_id', hits[0]?.body, { task_id: 6, replace_entry_id: 11 });
check('stop passes entry_id', hits[1]?.body, { entry_id: 12 });
check('stop without an id sends no fields', hits[2]?.body === null || Object.keys(hits[2].body).length === 0, true);
check('stop-all sends no body', hits[3]?.body === null || Object.keys(hits[3].body).length === 0, true);

const tools = Object.fromEntries((results[2]?.result?.tools ?? []).map((t) => [t.name, t]));
check('clokio_stop_all_timers is registered', Boolean(tools.clokio_stop_all_timers), true);
check('stop-all is marked mutating', tools.clokio_stop_all_timers?.annotations?.readOnlyHint, false);
check('start_timer schema has replace_entry_id', Boolean(tools.clokio_start_timer?.inputSchema?.properties?.replace_entry_id), true);
check('stop_timer schema has entry_id', Boolean(tools.clokio_stop_timer?.inputSchema?.properties?.entry_id), true);
check('no description says "the running timer"',
  Object.values(tools).filter((t) => /the running timer/i.test(t.description ?? '')).map((t) => t.name), []);
check('active timer description names entries', /entries/.test(tools.clokio_get_active_timer?.description ?? ''), true);

const text = (id) => results[id]?.result?.content?.[0]?.text ?? '';
check('a TIMER_ON_TASK 409 names the blocking timer', /already running on this task\..*Running: .*#11/.test(text(105)), true);
check('active answer has one summary line per entry', JSON.parse(text(104)).entry_lines?.length, 2);
check('active answer keeps entries', JSON.parse(text(104)).entries?.length, 2);
check('stop-all answer lists the stopped entries', JSON.parse(text(103)).entries?.length, 2);
check('start answer keeps stopped_entries', JSON.parse(text(100)).stopped_entries?.length, 1);

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAILED`);
process.exit(fails ? 1 : 0);
