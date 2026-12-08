// Timers in employee mode (0.46.1, backend 2026-12-08): with CLOKIO_EMPLOYEE_KEY
// the four timer tools are offered and reach /api/employee/timer/*, carrying
// X-Employee-Key and no employee field; their descriptions speak of the key's
// own employee and name no scope (that surface has none). The organisation-key
// texts are unchanged.
//
// Run by hand:  npm run build && node test/employee-timer.mjs
import { checker, runTools } from './support/harness.mjs';

const { check, has, done } = checker();

const me = { employee_code: '00081', name: 'Anil Pujara', organization: { id: 1, name: 'Matat' }, key: { name: 'Laptop', expires_at: null } };
const E1 = { id: 11, task_id: 5, running: true, check_in: '2026-12-08T08:00:00Z', check_out: null };
const E2 = { id: 12, task_id: 6, running: true, check_in: '2026-12-08T08:30:00Z', check_out: null };
const TIMERS = ['clokio_start_timer', 'clokio_stop_timer', 'clokio_stop_all_timers', 'clokio_get_active_timer'];

const respond = (hit) => {
  if (hit.path === '/me') return { status: 200, json: { status: 'success', data: me } };
  if (hit.path === '/timer/active') return { status: 200, json: { status: 'success', data: { entry: E2, entries: [E1, E2] } } };
  if (hit.path === '/timer/stop-all') return { status: 200, json: { status: 'success', data: { entries: [E1, E2] } } };
  if (hit.path.startsWith('/timer/')) return { status: 200, json: { status: 'success', data: { entry: E2 } } };
  return undefined;
};

const r = await runTools({
  env: { CLOKIO_API_KEY: undefined, CLOKIO_EMPLOYEE_KEY: 'ek_test' },
  calls: [
    ['clokio_start_timer', { task_id: 6, description: 'Fix' }],
    ['clokio_get_active_timer', {}],
    ['clokio_stop_timer', { entry_id: 12 }],
    ['clokio_stop_all_timers', {}],
  ],
  respond,
});

const names = Object.keys(r.tools);
for (const n of TIMERS) check(`employee mode offers ${n}`, names.includes(n), true);
check('employee mode still offers clokio_log_time', names.includes('clokio_log_time'), true);
check('no attendance write leaks in', names.filter((n) => /clock_in|clock_out|break_|update_time_entry|delete_time_entry/.test(n)), []);

const timerHits = r.hits.filter((h) => h.path.startsWith('/timer/'));
check('every timer call went to /api/employee', timerHits.map((h) => h.prefix), ['/api/employee', '/api/employee', '/api/employee', '/api/employee']);
check('every timer call carried the employee key', timerHits.every((h) => h.employeeKey === 'ek_test' && h.key === null), true);
check('the calls, in order', timerHits.map((h) => `${h.method} ${h.path}`), ['POST /timer/start', 'GET /timer/active', 'POST /timer/stop', 'POST /timer/stop-all']);
check('start sends the task and description, no person', timerHits[0].body, { task_id: 6, description: 'Fix' });
check('stop sends the entry id', timerHits[2].body, { entry_id: 12 });
check('no call errored', r.out.map((_, i) => r.errored(i)), r.out.map(() => false));
has('active answers with the one-line summaries', r.text(1), 'entry_lines');

for (const n of TIMERS) {
  const d = r.tools[n].description;
  check(`${n} names no scope in employee mode`, /time_entries:|Full access/.test(d), false);
  check(`${n} does not speak of an API key's acting person`, /ACTING person/.test(d), false);
}
has('start says the time is the key\'s own employee\'s', r.tools.clokio_start_timer.description, "key's own employee");
has('start warns an older server answers 404', r.tools.clokio_start_timer.description, '2026-12-08');

// The organisation key keeps its texts.
const org = await runTools({ toolsets: 'attendance', calls: [], respond: () => undefined });
for (const n of TIMERS) check(`${n} is still in the attendance toolset`, Object.keys(org.tools).includes(n), true);
has('org start still names the scope', org.tools.clokio_start_timer.description, 'time_entries:write');
has('org stop still names the acting person', org.tools.clokio_stop_timer.description, "API key's ACTING person");
has('org active still names the read scope', org.tools.clokio_get_active_timer.description, 'time_entries:read');

done();
