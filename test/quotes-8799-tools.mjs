// 0.51.0 (task #8799): delete a draft, the email draft, line kinds and
// pick-one sections, and the note on an edit of a quote already sent.
//
// Run by hand:  npm run build && node test/quotes-8799-tools.mjs
import { checker, runTools } from './support/harness.mjs';

const { check, has, done } = checker();

const quote = (status) => ({
  id: status === 'sent' ? 128 : 130, number: 'Q-2026-0128', name: 'Example website quote', status, outcome: 'open', state: status,
  sections: [{ id: 302, title: 'Pricing', type: 'pricing', body: null, is_visible: true, pick_one: true, lines: [] }],
  totals: [],
});

const run = await runTools({
  toolsets: 'quotes',
  calls: [
    ['clokio_delete_quote_draft', { id: 130 }], // 0
    ['clokio_draft_quote_email', { id: 128 }], // 1
    ['clokio_draft_quote_email', { id: 128, inbox_id: 7 }], // 2
    ['clokio_draft_quote_email', { id: 128, text: 'Total 4500', subject: 'Price' }], // 3: no text reaches the server
    ['clokio_add_quote_line', { id: 128, section_id: 302, description: 'Credit for an earlier invoice', unit_price: 2040, kind: 'credit' }], // 4 sent: noted
    ['clokio_update_quote_section', { id: 130, section_id: 302, pick_one: true }], // 5 draft: no note
    ['clokio_update_quote_line', { id: 130, line_id: 911, is_default: true }], // 6
    ['clokio_update_quote_line', { id: 130, line_id: 911, kind: 'free' }], // 7 refused locally
  ],
  respond(hit) {
    if (hit.method === 'DELETE' && hit.path === '/quotes/130') {
      return { status: 200, json: { status: 'success', message: 'The draft is deleted.', data: { id: 130, deleted: true } } };
    }
    if (hit.path.endsWith('/email-draft')) {
      return { status: 201, json: { status: 'success', message: 'ok', data: { ticket_id: 71, draft_message_id: 901, url: 'https://app.example/tickets/71?use_draft=901', to: 'test.person@example.com', subject: 'Your quote', sent: false } } };
    }
    if (hit.path.startsWith('/quotes/128/')) {
      return { status: 200, json: { status: 'success', message: 'ok', data: { quote: quote('sent'), line_id: 912 } } };
    }
    if (hit.path.startsWith('/quotes/130/')) {
      return { status: 200, json: { status: 'success', message: 'ok', data: { quote: quote('draft') } } };
    }
  },
});

const h = run.hits;
const req = (i) => [h[i]?.method, h[i]?.path, decodeURIComponent(h[i]?.search ?? ''), h[i]?.body ?? null];

check('delete draft: a DELETE of the quote', req(0), ['DELETE', '/quotes/130', '', null]);
has('delete draft: the server\'s answer', run.text(0), '"deleted": true');
check('email draft: no body', req(1), ['POST', '/quotes/128/email-draft', '', {}]);
check('email draft: a mailbox', req(2), ['POST', '/quotes/128/email-draft', '', { inbox_id: 7 }]);
check('email draft: a text or subject a model adds never reaches the server', req(3), ['POST', '/quotes/128/email-draft', '', {}]);
has('email draft: the answer says nothing was sent', run.text(1), '"sent": false');
check('credit line', req(4), ['POST', '/quotes/128/sections/302/lines', '', { description: 'Credit for an earlier invoice', unit_price: 2040, kind: 'credit' }]);
has('an edit of a sent quote starts with the note', run.text(4).slice(0, 60), 'NOTE: this quote was already SENT');
check('pick one', req(5), ['PATCH', '/quotes/130/sections/302', '', { pick_one: true }]);
check('an edit of a draft has no note', run.text(5).includes('already SENT'), false);
check('default option', req(6), ['PATCH', '/quotes/130/lines/911', '', { is_default: true }]);
check('an unknown kind is refused locally', run.errored(7), true);
check('nothing else was sent', h.length, 7);

const t = run.tools;
check('delete draft is destructive', t.clokio_delete_quote_draft?.annotations?.destructiveHint, true);
has('delete draft: only a draft never sent', t.clokio_delete_quote_draft?.description, 'was never sent');
has('email draft: sends nothing', t.clokio_draft_quote_email?.description, 'NOTHING is sent');
has('email draft: never prices', t.clokio_draft_quote_email?.description, 'never include prices');
has('email draft: both scopes', t.clokio_draft_quote_email?.description, 'quotes:send AND tickets:write');
check('email draft takes the quote and a mailbox only', Object.keys(t.clokio_draft_quote_email?.inputSchema?.properties ?? {}), ['id', 'inbox_id']);
has('whatsapp draft points to the email tool', t.clokio_draft_quote_whatsapp?.description, 'clokio_draft_quote_email');
check('a line takes kind and is_default', ['kind', 'is_default'].every((k) => k in (t.clokio_add_quote_line?.inputSchema?.properties ?? {})), true);
check('a section takes pick_one', 'pick_one' in (t.clokio_update_quote_section?.inputSchema?.properties ?? {}), true);
check('a template section takes pick_one and its lines kind', ['pick_one', 'lines'].every((k) => k in (t.clokio_create_quote_template?.inputSchema?.properties?.sections?.items?.properties ?? {})), true);
has('get: the kinds are explained', t.clokio_get_quote?.description, 'credit (a positive amount taken OFF the total)');
for (const n of ['clokio_update_quote', 'clokio_add_quote_line', 'clokio_update_quote_line', 'clokio_delete_quote_section']) {
  has(`${n}: says a sent quote changes live`, t[n]?.description, 'live on the customer');
}

done();
