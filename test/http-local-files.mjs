// Task 8 (remote MCP): bearer auth headers, and HTTP mode never touches the
// local disk. A tool with a REQUIRED path param is not registered over HTTP;
// an OPTIONAL path param is removed from the registered input schema; the
// upload/save primitives refuse before reading or writing anything. stdio
// behaves exactly as before.
//
// Needs a build first (imports dist/). Run by hand: node test/http-local-files.mjs
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { authHeaders, request, requestUpload, PATH_PARAMS } from '../dist/client.js';
import { saveBuffer, renderDownload } from '../dist/attachments.js';
import { registerTaskTools } from '../dist/tools/tasks.js';
import { registerProjectTools } from '../dist/tools/projects.js';
import { registerEmployeeTools } from '../dist/tools/employees.js';
import { registerAttendanceTools } from '../dist/tools/attendance.js';
import { registerDocTools } from '../dist/tools/docs.js';
import { registerTicketTools } from '../dist/tools/tickets.js';
import { registerInvoiceTools } from '../dist/tools/invoices.js';
import { registerCrmLeadTools } from '../dist/tools/crm-leads.js';
import { registerCrmActivityTools } from '../dist/tools/crm-activities.js';
import { registerCrmCustomerTools } from '../dist/tools/crm-customers.js';
import { registerTodoTools } from '../dist/tools/todos.js';
import { registerFormTools } from '../dist/tools/forms.js';
import { registerHourBankTools } from '../dist/tools/hour-bank.js';
import { registerQuoteTools } from '../dist/tools/quotes.js';
import { registerEmployeeIdentityTools, registerEmployeeModeTools } from '../dist/tools/employee.js';

let fails = 0;
const check = (l, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${l}: ${JSON.stringify(got)}${ok ? '' : `   (want ${JSON.stringify(want)})`}`);
};
const MSG = 'Local files are not available on the remote connector.';

async function listTools(config, employee = false) {
  const server = new McpServer({ name: 't', version: '0' });
  if (employee) {
    registerEmployeeIdentityTools(server, config);
    registerEmployeeModeTools(server, config);
    registerDocTools(server, config);
  } else {
    registerProjectTools(server, config);
    registerTaskTools(server, config);
    registerEmployeeTools(server, config, { tickets: true });
    registerAttendanceTools(server, config);
    registerDocTools(server, config);
    registerTicketTools(server, config);
    registerInvoiceTools(server, config);
    registerCrmLeadTools(server, config);
    registerCrmActivityTools(server, config);
    registerCrmCustomerTools(server, config);
    registerTodoTools(server, config);
    registerFormTools(server, config);
    registerHourBankTools(server, config);
    registerQuoteTools(server, config);
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  await client.close();
  return { tools: new Map(tools.map((t) => [t.name, t])), client };
}

const base = { baseUrl: 'http://127.0.0.1:1', mode: 'admin', apiKey: 'clk_x' };
const httpCfg = { ...base, transport: 'http', auth: { kind: 'bearer', token: 'tok', internalSecret: 'sec' } };
const stdioCfg = { ...base, transport: 'stdio', auth: { kind: 'key', key: 'clk_x' } };

check('PATH_PARAMS', PATH_PARAMS, ['file_path', 'file_paths', 'save_path', 'save_dir']);

// --- (a) + (b): HTTP mode registration ----------------------------------
const http = await listTools(httpCfg);
const stdio = await listTools(stdioCfg);
const legacy = await listTools(base); // no transport / auth: defaults to stdio + key

check('http: clokio_upload_task_attachment (required file_path) not registered', http.tools.has('clokio_upload_task_attachment'), false);
check('http: clokio_upload_task_media not registered', http.tools.has('clokio_upload_task_media'), false);
check('http: clokio_download_task_attachments (required save_dir) not registered', http.tools.has('clokio_download_task_attachments'), false);
check('http: clokio_upload_doc_attachment not registered', http.tools.has('clokio_upload_doc_attachment'), false);
check('http: clokio_upload_ticket_attachment not registered', http.tools.has('clokio_upload_ticket_attachment'), false);
check('http: clokio_upload_crm_file not registered', http.tools.has('clokio_upload_crm_file'), false);
check('http: clokio_add_task_comment registered', http.tools.has('clokio_add_task_comment'), true);
check('http: clokio_add_task_comment has no file_paths',
  Object.keys(http.tools.get('clokio_add_task_comment')?.inputSchema?.properties ?? {}).includes('file_paths'), false);
check('http: clokio_add_task_comment keeps body',
  Object.keys(http.tools.get('clokio_add_task_comment')?.inputSchema?.properties ?? {}).includes('body'), true);
check('http: clokio_download_task_attachment registered without save_path',
  [http.tools.has('clokio_download_task_attachment'),
   Object.keys(http.tools.get('clokio_download_task_attachment')?.inputSchema?.properties ?? {}).includes('save_path')], [true, false]);

const leaks = [];
for (const [name, t] of http.tools) {
  const props = Object.keys(t.inputSchema?.properties ?? {});
  const required = t.inputSchema?.required ?? [];
  for (const p of PATH_PARAMS) if (props.includes(p) || required.includes(p)) leaks.push(`${name}.${p}`);
}
check('http: no registered tool exposes any path param', leaks, []);
// Exactly these six disappear in HTTP mode (each has a REQUIRED path param);
// every other tool is still registered.
check('http: the tools absent compared with stdio, exactly',
  [...stdio.tools.keys()].filter((n) => !http.tools.has(n)).sort(),
  ['clokio_download_task_attachments', 'clokio_upload_crm_file', 'clokio_upload_doc_attachment',
   'clokio_upload_task_attachment', 'clokio_upload_task_media', 'clokio_upload_ticket_attachment']);
check('http: no tool that stdio lacks', [...http.tools.keys()].filter((n) => !stdio.tools.has(n)), []);

// Task 9 (ruling 4): a tool whose optional path param was stripped says so in
// its description; a tool that never had one does not, and stdio never does.
const REMOTE_NOTE = 'Local file parameters are not available on the remote connector.';
for (const name of ['clokio_add_task_comment', 'clokio_download_task_attachment', 'clokio_reply_ticket']) {
  check(`http: ${name} description ends with the remote note`, (http.tools.get(name)?.description ?? '').endsWith(` ${REMOTE_NOTE}`), true);
  check(`stdio: ${name} description has no remote note`, (stdio.tools.get(name)?.description ?? '').includes(REMOTE_NOTE), false);
}
check('http: a tool without path params has no remote note', (http.tools.get('clokio_get_task')?.description ?? '').includes(REMOTE_NOTE), false);

const empHttp = await listTools({ ...httpCfg, mode: 'employee' }, true);
check('http employee: clokio_upload_task_attachment not registered', empHttp.tools.has('clokio_upload_task_attachment'), false);
check('http employee: clokio_add_task_comment has no file_paths',
  Object.keys(empHttp.tools.get('clokio_add_task_comment')?.inputSchema?.properties ?? {}).includes('file_paths'), false);

// --- (d) stdio unchanged ----------------------------------------------------
for (const [label, s] of [['stdio', stdio], ['legacy config', legacy]]) {
  check(`${label}: clokio_upload_task_attachment registered`, s.tools.has('clokio_upload_task_attachment'), true);
  check(`${label}: clokio_add_task_comment keeps file_paths`,
    Object.keys(s.tools.get('clokio_add_task_comment')?.inputSchema?.properties ?? {}).includes('file_paths'), true);
  check(`${label}: download keeps save_path`,
    Object.keys(s.tools.get('clokio_download_task_attachment')?.inputSchema?.properties ?? {}).includes('save_path'), true);
}
check('stdio and legacy register the same tools', [...stdio.tools.keys()].sort(), [...legacy.tools.keys()].sort());

// --- (c) the primitives refuse before touching the disk ---------------------
const dir = mkdtempSync(join(tmpdir(), 'clokio-http-'));
const target = join(dir, 'sub', 'out.bin');
let err = null;
try { await saveBuffer(httpCfg, Buffer.from('x'), target, false); } catch (e) { err = e; }
check('http: saveBuffer throws the guard', err?.message, MSG);
check('http: saveBuffer created nothing', existsSync(join(dir, 'sub')), false);

// requestUpload with a path that does not exist: the guard answers, not "Could not read".
err = null;
let hits = 0;
const srv = createServer((req, res) => {
  hits++;
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    srv.last = { headers: req.headers };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', data: { id: 7 } }));
  });
});
srv.listen(0, '127.0.0.1');
await once(srv, 'listening');
const url = `http://127.0.0.1:${srv.address().port}`;
try { await requestUpload({ ...httpCfg, baseUrl: url }, '/tasks/1/attachments', join(dir, 'missing.txt')); } catch (e) { err = e; }
check('http: requestUpload throws the guard', err?.message, MSG);
check('http: requestUpload sent no request', hits, 0);

// stdio: both work as today.
const src = join(dir, 'note.txt');
writeFileSync(src, 'hello');
const up = await requestUpload({ ...stdioCfg, baseUrl: url }, '/tasks/1/attachments', src);
check('stdio: requestUpload uploads', up.id, 7);
check('stdio: upload carries X-API-Key', srv.last.headers['x-api-key'], 'clk_x');
const saved = await saveBuffer(stdioCfg, Buffer.from('abc'), target, false);
check('stdio: saveBuffer writes', readFileSync(saved, 'utf8'), 'abc');

// --- authHeaders --------------------------------------------------------------
check('key admin headers', authHeaders(stdioCfg), { 'X-API-Key': 'clk_x' });
check('legacy admin headers', authHeaders(base), { 'X-API-Key': 'clk_x' });
check('legacy employee headers', authHeaders({ ...base, mode: 'employee', apiKey: 'emp_k' }), { 'X-Employee-Key': 'emp_k' });
check('key employee headers', authHeaders({ ...base, mode: 'employee', auth: { kind: 'key', key: 'emp_k' } }), { 'X-Employee-Key': 'emp_k' });
check('bearer headers', authHeaders(httpCfg), { Authorization: 'Bearer tok', 'X-Clokio-Mcp': 'sec' });
check('bearer headers with client ip',
  authHeaders({ ...httpCfg, auth: { ...httpCfg.auth, clientIp: '203.0.113.9' } }),
  { Authorization: 'Bearer tok', 'X-Clokio-Mcp': 'sec', 'X-Clokio-Mcp-Client-Ip': '203.0.113.9' });
check('bearer employee connection still bearer',
  authHeaders({ ...httpCfg, mode: 'employee' }), { Authorization: 'Bearer tok', 'X-Clokio-Mcp': 'sec' });

// request(): bearer on the wire, no key header, and an extra header cannot
// replace or duplicate the credential.
await request({ ...httpCfg, baseUrl: url, auth: { ...httpCfg.auth, clientIp: '203.0.113.9' } }, '/me', {
  headers: { authorization: 'Bearer evil', 'x-clokio-mcp': 'evil', 'Idempotency-Key': 'k1' },
});
const h = srv.last.headers;
check('request: Authorization bearer', h['authorization'], 'Bearer tok');
check('request: X-Clokio-Mcp', h['x-clokio-mcp'], 'sec');
check('request: client ip', h['x-clokio-mcp-client-ip'], '203.0.113.9');
check('request: no X-API-Key', h['x-api-key'], undefined);
check('request: no X-Employee-Key', h['x-employee-key'], undefined);
check('request: other extra header kept', h['idempotency-key'], 'k1');
srv.close();

// --- Task 9 (ruling 4): download wording follows the transport ---------------
// Over HTTP there is no save_path, so no message may tell the model to pass it.
const asText = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const downloads = [
  ['binary', Buffer.alloc(16, 1), 'application/octet-stream', 'x.bin'],
  ['long text', Buffer.from('a'.repeat(100_001)), 'text/plain', 'x.txt'],
  ['broken zip', Buffer.from('not a zip'), 'application/zip', 'x.zip'],
  ['broken pdf', Buffer.from('not a pdf'), 'application/pdf', 'x.pdf'],
  ['large image', Buffer.alloc(4 * 1024 * 1024 + 1), 'image/png', 'x.png'],
];
for (const [label, buf, type, fileName] of downloads) {
  const viaHttp = asText(await renderDownload(httpCfg, buf, type, { fileName }));
  const viaStdio = asText(await renderDownload(stdioCfg, buf, type, { fileName }));
  check(`renderDownload ${label}: http never says save_path`, viaHttp.includes('save_path'), false);
  check(`renderDownload ${label}: stdio still offers save_path`, viaStdio.includes('Pass save_path'), true);
}
check('renderDownload binary over http still points at Clokio',
  asText(await renderDownload(httpCfg, Buffer.alloc(16, 1), 'application/octet-stream', { fileName: 'x.bin' })).includes('open it in Clokio'), true);

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAILED`);
process.exit(fails ? 1 : 0);
