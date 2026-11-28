// Task #7616, field report 2026-11-26: files inside a comment in EMPLOYEE mode.
//
// A personal X-Employee-Key session had clokio_add_task_comment with `body`
// only, so Claude could not put a file in a comment. The employee surface now
// has the comment-rights twins of the web's uploads: POST
// /tasks/{id}/comment-attachments (a document) and POST /tasks/{id}/media (an
// image or video shown inline). Never the Files-tab /attachments route, which
// needs edit rights and refused a person who may only comment.
//
// Run by hand:  npm run build && node test/comment-files-employee-7616.mjs
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checker, runTools } from './support/harness.mjs';

const { check, has, done } = checker();

const dir = mkdtempSync(join(tmpdir(), 'mcp-7616e-'));
const pdf = join(dir, 'assets.zip');
const png = join(dir, 'shot.png');
const rar = join(dir, 'backup.rar');
writeFileSync(pdf, 'zip');
writeFileSync(png, 'png');
writeFileSync(rar, 'rar');

const me = { employee_code: '00044', name: 'Coral Bitan', organization: { id: 1, name: 'Matat' }, key: { name: 'Laptop', expires_at: null } };

const r = await runTools({
  env: { CLOKIO_API_KEY: undefined, CLOKIO_EMPLOYEE_KEY: 'ek_test' },
  calls: [
    ['clokio_add_task_comment', { id: 7616, body: 'Here are the **files**', file_paths: [png, pdf] }],
    ['clokio_add_task_comment', { id: 7616, body: 'Just text' }],
    ['clokio_add_task_comment', { id: 7616, body: 'A refused type', file_paths: [png, rar] }],
  ],
  respond: (hit) => {
    if (hit.path === '/me') return { status: 200, json: { status: 'success', data: me } };
    if (hit.path === '/tasks/7616/media') {
      return { status: 201, json: { status: 'success', data: { url: '/tasks/media/tasks/org-1/7616/media/abc.png', path: 'tasks/org-1/7616/media/abc.png', file_name: 'shot.png' } } };
    }
    if (hit.path === '/tasks/7616/comment-attachments') {
      return { status: 201, json: { status: 'success', data: { id: 900, file_name: 'assets.zip', url: 'https://app.example.test/tasks/attachments/900/download' } } };
    }
    return undefined;
  },
});

const first = r.hits.filter((h) => h.callIndex === 0);
check('employee mode talks to /api/employee', first.every((h) => h.prefix === '/api/employee'), true);
check('uploads go to the comment-rights routes, then the comment', first.map((h) => h.path), ['/tasks/7616/media', '/tasks/7616/comment-attachments', '/tasks/7616/comments']);
check('never the Files-tab upload (edit rights)', r.hits.some((h) => h.path === '/tasks/7616/attachments'), false);
const body = first.find((h) => h.path === '/tasks/7616/comments')?.body ?? {};
has('the image is shown inline', body.body ?? '', '<img src="/tasks/media/tasks/org-1/7616/media/abc.png" alt="shot.png">');
has('the document is a 📎 link in the comment', body.body ?? '', '<a href="https://app.example.test/tasks/attachments/900/download">📎 assets.zip</a>');
has('the text comes first', body.body ?? '', '<strong>files</strong>');
check('no author field: the key is the identity', Object.keys(body).sort(), ['body']);
const upload = first.find((h) => h.path === '/tasks/7616/comment-attachments');
check('no uploaded_by field on the employee upload', upload?.body?.multipart?.includes('uploaded_by'), false);
check('no files: the body is the text alone', r.hits.find((h) => h.callIndex === 1 && h.path === '/tasks/7616/comments')?.body?.body, '<p>Just text</p>');
check('a refused type stops the call before any upload', [r.errored(2), r.hits.filter((h) => h.callIndex === 2).length], [true, 0]);
has('the tool tells the model about file_paths', r.tools.clokio_add_task_comment?.description ?? '', 'file_paths');

done();
