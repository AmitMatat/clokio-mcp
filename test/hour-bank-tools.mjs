// 0.48.0: the hour_bank toolset over /projects/{id}/hour-bank, `tag` on the
// time entries list and `tags` on an edit.
//
// Run by hand:  npm run build && node test/hour-bank-tools.mjs
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolsetsForScopes } from '../dist/toolsets.js';
import { checker, runTools } from './support/harness.mjs';

const { check, has, done } = checker();
const SAVE = join(mkdtempSync(join(tmpdir(), 'hour-bank-')), 'out', 'report.pdf');
const PDF = Buffer.from('%PDF-1.4 fake');

const run = await runTools({
  toolsets: 'hour_bank,attendance',
  calls: [
    ['clokio_get_hour_bank', { project_id: 42 }], // 0
    ['clokio_list_hour_bank_entries', { project_id: 42, package_id: 12 }], // 1
    ['clokio_list_hour_bank_entries', { project_id: 42, package_id: 12, tag: 'פגישה & co', per_page: 10, page: 2 }], // 2
    ['clokio_get_hour_bank_report', { project_id: 42 }], // 3
    ['clokio_get_hour_bank_report', { project_id: 42, package_id: 12, tag: 'meeting', names: true }], // 4
    ['clokio_get_hour_bank_report', { project_id: 42, package_id: 12, names: false, save_path: SAVE }], // 5
    ['clokio_get_hour_bank_report', { project_id: 42, save_path: SAVE }], // 6 exists: refused
    ['clokio_add_hour_package', { project_id: 42, hours: 20, starts_on: '2026-12-06', overage_decision: 'forgive', note: 'x' }], // 7
    ['clokio_add_hour_package', { project_id: 43, hours: 20 }], // 8 the 422 passes through
    ['clokio_update_hour_package', { project_id: 42, package_id: 11, overage_decision: null }], // 9
    ['clokio_list_time_entries', { from: '2026-12-01', to: '2026-12-13', tag: 'meeting' }], // 10
    ['clokio_update_time_entry', { id: 5, tags: [] }], // 11
    // refused locally, no request sent
    ['clokio_update_hour_package', { project_id: 42, package_id: 11 }], // 12
    ['clokio_add_hour_package', { project_id: 42, hours: 0 }], // 13
    ['clokio_add_hour_package', { project_id: 42, hours: 5, starts_on: '2026-02-30' }], // 14
    ['clokio_add_hour_package', { project_id: 42, hours: 5, overage_decision: 'waive' }], // 15
    ['clokio_get_hour_bank', { project_id: 0 }], // 16
  ],
  respond(hit) {
    if (hit.path.endsWith('/report') && hit.query.format !== 'json') {
      return { status: 200, bytes: PDF, headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Hour_Bank.pdf"' } };
    }
    if (hit.path === '/projects/43/hour-bank/packages') {
      return { status: 422, json: { status: 'error', message: 'This package is over by 5.38 hours. Choose Forgive or Carry before adding a new one.', data: {}, errors: {} } };
    }
    if (hit.path === '/time-entries') {
      return { status: 200, json: { status: 'success', data: [{ id: 5, date: '2026-12-08', work_hour: 1, employee_code: '00055', description: 'Call', tags: ['meeting', 'client'] }, { id: 6, date: '2026-12-08', work_hour: 1, description: 'Plain', tags: [] }], meta: {} } };
    }
  },
});

const h = run.hits;
const req = (i) => [h[i]?.method, h[i]?.path, decodeURIComponent(h[i]?.search ?? ''), h[i]?.body ?? null];
check('get', req(0), ['GET', '/projects/42/hour-bank', '', null]);
check('entries', req(1), ['GET', '/projects/42/hour-bank/packages/12/entries', '', null]);
check('entries: the filters, the tag encoded', [h[2]?.path, h[2]?.query], ['/projects/42/hour-bank/packages/12/entries', { tag: 'פגישה & co', per_page: '10', page: '2' }]);
check('report: the figures', req(3), ['GET', '/projects/42/hour-bank/report', '?format=json', null]);
check('report: every filter', req(4), ['GET', '/projects/42/hour-bank/report', '?format=json&package_id=12&tag=meeting&names=1', null]);
check('report: save_path asks for the PDF', req(5), ['GET', '/projects/42/hour-bank/report', '?package_id=12', null]);
check('report: the PDF is on disk', existsSync(SAVE) && readFileSync(SAVE).equals(PDF), true);
check('report: an existing file is refused', run.errored(6), true);
check('add: only the body fields', req(7), ['POST', '/projects/42/hour-bank/packages', '', { hours: 20, starts_on: '2026-12-06', note: 'x', overage_decision: 'forgive' }]);
check('add: the 422 is an error', run.errored(8), true);
has('add: and says by how much', run.text(8), 'over by 5.38 hours');
check('update: null clears the decision', req(9), ['PATCH', '/projects/42/hour-bank/packages/11', '', { overage_decision: null }]);
check('time entries: tag', req(10), ['GET', '/time-entries', '?from=2026-12-01&to=2026-12-13&tag=meeting', null]);
has('time entries: the tags are printed', run.text(10), 'Call | tags: meeting, client');
check('time entries: no tags, no label', run.text(10).includes('Plain | tags'), false);
check('update entry: [] clears the tags', req(11), ['PATCH', '/time-entries/5', '', { tags: [] }]);
for (const i of [12, 13, 14, 15, 16]) check(`call ${i} is refused locally`, run.errored(i), true);
check('nothing else was sent', h.length, 12);

check('reads are read only, writes are not', ['clokio_get_hour_bank', 'clokio_list_hour_bank_entries', 'clokio_get_hour_bank_report', 'clokio_add_hour_package', 'clokio_update_hour_package'].map((n) => run.tools[n]?.annotations?.readOnlyHint), [true, true, true, false, false]);
check('the scope reaches the toolset', [...toolsetsForScopes(['hour_bank:read'])], ['hour_bank']);
for (const n of ['clokio_add_hour_package', 'clokio_update_hour_package']) has(`${n}: a person decides`, run.tools[n]?.description, 'never choose forgive or carry yourself');

done();
