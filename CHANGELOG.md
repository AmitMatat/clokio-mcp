# Changelog

## 0.52.0

Recurring tasks that count from the day the work was done (tasks #9093, #9361). **Backend dependency:** the
backend's `recurrence_after_done` on `POST /tasks` and `PATCH /tasks/{id}` and `recurrence.after_done` on the
task (branch `feature/recurring-after-done`); an older backend ignores the field, and the tool then says so
in its answer instead of reporting a setting that was not saved.

- `recurrence.count_from` on `clokio_create_task` and `clokio_update_task`: `calendar` (the default, a copy on
  each date the rule names while the template sits in a done status) or `done` (the next task is made the
  moment the open one is moved to a done status, due that day plus one interval; never two open tasks).
- With `count_from: "done"` the interval is `every` days / weeks / months (`quarterly` = 3 months,
  `semiannual` = 6 months, `yearly` = 1 year). A weekday, a day of the month or an anchor is refused there
  with a sentence: the next due date follows the done date.
- A task's `recurrence.after_done` says which kind the series is.
- 258 tools. Tests: `test/recurrence.mjs`.

## 0.51.0

Quotes (task #8799). **Backend dependency:** the backend's quotes Public API with line `kind` /
`is_default`, section `pick_one` and `POST /quotes/{id}/email-draft` (branch `feature/quotes`); an older
backend refuses the new fields (422) and answers 404 to the email draft.

- `clokio_draft_quote_email`: leaves the quote's email as a DRAFT in a new email ticket (a note the customer
  never sees). Nothing is sent: a person sends it from the ticket, and only that marks the quote sent by
  email. The tool takes no text, so no price can reach the draft. Needs `quotes:send` and `tickets:write`.
- `clokio_delete_quote_draft`: deletes a quote that is still a draft and was never sent (anything else is a
  422 from the server). Destructive; the model is told to ask first.
- Lines take `kind` (`item`, `included`: shown in grey and counted nowhere, `credit`: a positive amount taken
  off the total) and `is_default`; pricing sections take `pick_one` (the customer picks one option). Also on
  template sections and lines.
- An edit of a quote already SENT answers with a note first: the change is live on the customer's link and
  nothing was re-sent, so the user should tell the customer.
- Still no tool signs a quote or sends the customer a message.
- 258 tools (45 in `quotes`). Tests: `test/quotes-8799-tools.mjs`.

## 0.50.0

Quotes: the item catalog, saved text blocks and tasks from a signed quote. **Backend dependency:** the
backend's quotes Public API with `/quotes/catalog` writes, `/quotes/text-blocks` and `/quotes/{id}/tasks`
(branch `feature/quotes`); an older backend answers 404 or 405 to the new tools.

- The item catalog can be written: `clokio_add_quote_catalog_item`, `clokio_update_quote_catalog_item`
  (`is_active: false` keeps an item but stops suggesting it) and `clokio_delete_quote_catalog_item`, for a
  person with `quotes.templates`. `clokio_list_quote_catalog` takes `include_inactive` (the same permission)
  and wraps item names as untrusted text. Prices come from the user, never from the model.
- Saved text blocks: `clokio_list_quote_text_blocks`, `clokio_save_quote_text_block`,
  `clokio_delete_quote_text_block`, and `text_block_id` on `clokio_add_quote_section` (a text section holding
  a copy of the block; `title` and `type` are then not needed, and `type` / `body` are refused before any
  request).
- Tasks from a signed quote: `clokio_get_quote_task_options` (`quotes:read` and `tasks:read`) and
  `clokio_create_quote_tasks` (`quotes:write` and `tasks:write`, the person's `tasks.create`, the Projects
  module; one task or one per signed line, with an `Idempotency-Key`). A task links to the quote and never
  carries a price; the quote is not changed and the customer is told nothing.
- Still no tool signs a quote or sends the customer a message.
- 256 tools (43 in `quotes`). Tests: `test/quotes-library-tools.mjs`.

## 0.49.0

Quotes. **Backend dependency:** the Clokio backend with the quotes Public API (`/api/v1/quotes`, branch
`feature/quotes`); an older backend answers 404 to every quote tool. Guide: `docs/api/public-api-quotes.md`
in the backend.

- New `quotes` toolset, 35 tools (needs `quotes:read` / `quotes:write` / `quotes:send`: in Full access,
  ticked on a key with chosen permissions), acting as the key's person with their own quote permissions;
  the CRM module must be on. Read: list, get, history, PDF (`save_path` for the file), report, templates,
  lost reasons, the item catalog. Write: create a draft (blank or from a template, with an `Idempotency-Key`), duplicate,
  edit, extend, owner, lost, reopen, sections and price lines (add, edit, delete, reorder), follow-up (step
  done, pause, resume), templates (create, edit, archive, save a quote as one). Send: send options, mark as
  sent, a WhatsApp draft (also needs `tickets:write`).
- No tool signs a quote and none sends the customer a message: `clokio_mark_quote_sent` records the send
  and answers the customer link, and `clokio_draft_quote_whatsapp` leaves a note a person sends. A draft's
  text never includes prices (the tool takes no text). A signed quote refuses every change (409). Each
  tool's description says so.
- `customer_link` (the signing credential) is returned only to a key holding `quotes:send` whose person
  holds `quotes.send`; with `quotes:read` alone it is `null` on every quote and list row. The quote PDF is
  limited to 30 calls a minute per person (429).
- Customer choices and questions (read only): a line answers `is_selected` (an optional line the customer
  ticked when signing), a quote `optional_totals` (what the optional lines in no total would add), a list
  row `has_optional`, and `clokio_list_quote_history` includes `question` rows (a question the customer
  sent from the quote page, wrapped as untrusted text). No tool ticks a line, answers a question or sends
  the customer anything.
- The pipeline figures (read only): `clokio_list_quotes` takes `expiring` (sent, not signed or lost, valid
  until today or one of the next 7 days) and its rows answer `expires_in_days` / `expiring_soon`;
  `clokio_get_quote_summary` answers the figures above the Quotes list (`GET /quotes/summary`): the
  counters, the open value per billing and currency before VAT, and, for a person with `quotes.reports`,
  the win rate and the average days to sign over the last 90 days. The server computes every figure.
- Text people wrote (names, section text, line descriptions, notes, a signer's typed name) comes back
  inside `<untrusted_customer_content>`.
- The document language is not an input. `document_locale` is returned on every quote and template and
  follows the language the document is written in (its name, section titles, line descriptions and text):
  Hebrew when most of its letters are Hebrew, else English. No tool takes it (the API answers 422 when it is
  sent); to get a Hebrew document, write it in Hebrew.
- Discounts and VAT: a price line takes `discount_type` (`percent` or `amount`) with `discount_value`,
  `clokio_update_quote` takes the quote's own discount and its `vat_rate`, and every quote answers the
  breakdown per billing kind and currency (`subtotal`, `discount`, `net`, `vat_rate`, `vat`, `total`). The
  server computes all of it; the tools tell the model to read totals and never to invent a discount.
- `clokio_list_quote_catalog`: the organisation's saved items a price line can start from (read only; the
  catalog is managed in Settings > Quotes).
- Not on the employee key, and not offered to an employee-level remote connection.
- 248 tools. Tests: `test/quotes-tools.mjs`.
- Designs: `clokio_list_quote_designs` (the looks a quote can have, with the organisation's colours and its
  default, read only), `design` on `clokio_create_quote`, `clokio_update_quote` and the two template writes,
  and `design` in every quote and template answer.
  The list also holds the organisation's own designs (made in Settings > Quotes > Designs: `custom` true,
  key `own-` and a number, `base` the built-in design it is drawn as), and `design` takes those keys too.

## 0.48.0

The hour bank of a project (Clokio task #8077). **Backend dependency:** deploy the Clokio backend branch
`feature/hour-bank-api` first; an older backend answers 404 to the new tools, ignores `tag` on the time
entries list (it returns every entry) and refuses `tags` on an edit (422).

- New `hour_bank` toolset (needs `hour_bank:read` / `hour_bank:write`: in Full access, ticked on a key with
  chosen permissions), acting as the key's person with what they see on the project's Hour bank tab:
  `clokio_get_hour_bank`, `clokio_list_hour_bank_entries` (with `tag`), `clokio_get_hour_bank_report` (the
  figures, or the client's PDF with `save_path`; figures only on the remote connector),
  `clokio_add_hour_package`, `clokio_update_hour_package`. No delete: the web only.
- `clokio_list_time_entries`: `tag`, and each line prints the entry's tags.
- `clokio_update_time_entry`: `tags`, the whole new list of your own entry's tags.
- 213 tools. Tests: `test/hour-bank-tools.mjs`.

## 0.47.0

Remote mode for Claude's connectors (Claude web and mobile). **Backend dependency:** the Clokio backend
with OAuth for MCP and `GET /api/mcp/session` (branch `feature/remote-mcp`); stdio users are not affected.

- `node dist/index.js --http`: a stateless Streamable HTTP server (`POST /mcp`, `GET /mcp` 405,
  `/.well-known/oauth-protected-resource`, `/health`). Each request carries the user's OAuth bearer token;
  the session check is cached for 60 s under the token's SHA-256, and concurrent misses of one token share
  one check. Env: `PORT`, `CLOKIO_BASE_URL`, `MCP_INTERNAL_SECRET`, `MCP_PUBLIC_URL`, `CLOKIO_AUTH_SERVER`
  (and `MCP_REQUEST_DEADLINE_MS` / `MCP_FETCH_TIMEOUT_MS` / `MCP_SESSION_TIMEOUT_MS` for tests). See
  "Remote mode" in the README.
- The client IP is `X-Real-IP`, else the socket address; `CF-Connecting-IP` and `X-Forwarded-For` are
  never believed. Session checks are limited to 10 a minute per token (a check ending in a Clokio 5xx or
  network failure does not count) and to 600 REFUSED tokens a minute per client IP (valid tokens, errors
  and requests that join a check in flight never count); over either, 429 with `Retry-After`.
- Any 401 on the session check, and a 401 during a tool call whose `WWW-Authenticate` names
  `invalid_token`, is answered as HTTP 401 with `WWW-Authenticate: Bearer error="invalid_token",
  resource_metadata=...`, never as a tool error. Any other 401 during a tool call (a wrong clock-in PIN)
  stays a tool error with HTTP 200. No token at all is 401 with `resource_metadata` only.
- Timeouts: each Clokio fetch 60 s, the session check 15 s (503), a whole request 110 s (504 with a
  JSON-RPC error; its fetches are aborted).
- Downloads in HTTP mode read at most 25 MB of a file (a larger one is described with a link to open it in
  Clokio, never buffered), and extract PDF text only under 10 MB.
- Employee level: task and document tools, and the person's own timer (0.46.1), on `/api/employee` plus tickets, CRM and to-dos on `/api/v1`
  (without the ticket tools that also need `tasks:*`). Organization level: the toolsets the connection's
  scopes reach; those three ticket tools only when the scopes include a `tasks:*` scope.
- `@modelcontextprotocol/sdk` floor raised to `^1.25.0` (the first with `webStandardStreamableHttp.js`);
  a stdio start does not load the HTTP server.
- In HTTP mode, tools whose optional local file parameter is removed (with `overwrite`) say so in their
  description, a description naming a tool the connection does not offer says so, and download messages
  no longer suggest `save_path`.
- The toolset selection moved from `index.ts` to `toolsets.ts`; stdio behaves as before.
- Tests: `test/http-server.mjs`, `test/http-deadlines.mjs`, `test/http-review-2.mjs`;
  `test/http-local-files.mjs` now pins the exact six tools absent over HTTP.

## 0.46.1

Timers in employee mode (an employee's request, 2026-12-08). **Backend dependency:** the Clokio
backend with `GET /api/employee/timer/active` and `POST /api/employee/timer/start|stop|stop-all`
(branch `feature/employee-key-timer`); an older server answers 404 on those tools.

- With `CLOKIO_EMPLOYEE_KEY` and the `tasks` toolset, `clokio_start_timer`, `clokio_stop_timer`,
  `clokio_stop_all_timers` and `clokio_get_active_timer` are offered. They are the attendance
  toolset's tools (`registerTimerTools()` in `src/tools/attendance.ts`), on the employee surface:
  the key's own employee, no scopes; the descriptions say so.
- Test: `test/employee-timer.mjs`.

## 0.46.0

Several running timers. **Backend dependency:** the Clokio backend with `feature/parallel-timers`
(`replace_entry_id`, `entry_id`, `POST /timer/stop-all`, `entries` on `GET /timer/active`); an older server
ignores or refuses the new fields.

- `clokio_start_timer` takes `replace_entry_id` (stop that timer and start the new one). `force` is refused
  (422 `FORCE_NEEDS_ENTRY`) when the organisation runs several timers. A refused start can be
  `TIMER_LIMIT` or `TIMER_ON_TASK` (409). The answer lists `stopped_entries`.
- `clokio_stop_timer` takes `entry_id`; with several timers running and no id it is refused
  (422 `ENTRY_ID_REQUIRED`).
- New `clokio_stop_all_timers` (`POST /timer/stop-all`, attendance toolset, not offered in employee mode, which
  has no timer tools): stops every running timer, answers `entries` and `entry_lines`.
- `clokio_get_active_timer` returns `entries` (every running timer, oldest first) and `entry` (the newest).
- Descriptions no longer assume a single timer: with several timers an overlap is refused only on the same task, and `clokio_update_time_entry` names that rule. `clokio_stop_timer` documents the backend's 404 `ENTRY_NOT_FOUND` for an `entry_id` that is not the person's running timer (409 stays for nothing running with no id). `clokio_stop_all_timers` needs a backend with `POST /api/v1/timer/stop-all`.
- Test: `test/parallel-timers.mjs`.

## 0.45.0

Voice notes and phone calls in a ticket (ticket 5328, 2026-12-07).
**Backend dependency:** the Clokio backend with `attachments[].transcript` on ticket messages
(branch `fix/transcription-out-of-credit`); an older server sends no transcript, and nothing breaks.

- `clokio_get_ticket` and `clokio_list_ticket_messages` print a voice note's transcript under its
  files line (`[voice note #id transcript:]`), wrapped as untrusted customer content. Only notes
  someone already transcribed in Clokio carry one; reading never transcribes. `max_chars` cuts it.
- A phone call's facts, AI summary and transcript are now printed. The server always sent `call`,
  and the tool description pointed at `call.transcript`, but the printout dropped it.
- An outgoing call nobody answered (`kind: call`) is printed as `INTERNAL CALL`, never as a reply
  to the customer.
- Test: `test/voice-transcript-045.mjs`.

## 0.44.0

Files inside a comment in employee mode (task #7616, field report 2026-11-26).
**Backend dependency:** the Clokio backend with `POST /api/employee/tasks/{id}/comment-attachments`
and `POST /api/employee/tasks/{id}/media` (branch `fix/employee-comment-files`); an older server
answers 404 to a comment with files.

- Employee mode (`CLOKIO_EMPLOYEE_KEY`): `clokio_add_task_comment` takes `file_paths`, as in admin
  mode. An image or video is shown inline (`/tasks/{id}/media`), a document becomes a 📎 link
  (`/tasks/{id}/comment-attachments`). Both need only the right to comment, like the comment box on
  the web; the Files-tab upload, which needs edit rights and answered 403 to a person who may only
  comment, is no longer used for this. The same checks run before anything is uploaded.
- Employee mode: `clokio_upload_task_attachment` says it needs edit rights and points at `file_paths`.
- `clokio_add_task_comment` (employee mode) says a file attached in a chat window is not on disk and
  must be saved first (the field report's `ENOENT`).
- A server without the two routes (a 404 that is not "Task not found.") now gets a clear error: the
  server does not support files in comments for personal keys yet, nothing was posted.
- When an upload fails after documents already went in, the error lists them as now in the task's
  Files section and says removing them may need someone with edit rights.
- Test: `test/comment-files-employee-7616.mjs`.
- CRM activities: `outcome` on `clokio_create_crm_activity` and `clokio_complete_crm_activity` takes a multi-line
  meeting summary up to 5000 characters (was 500, one line). **Backend dependency:** the server release with
  `feature/crm-meeting-summary`; an older server refuses an outcome over 500 characters.

## 0.43.0

Phone calls (Tickets > Calls). **Backend dependency:** the Clokio backend with
`GET /api/v1/calls` (2026-11-27); an older server answers 404.

- New `clokio_list_calls` (tickets toolset, read only, needs `tickets:read`):
  the phone calls the acting employee may see, newest first, with the same
  visibility as the Calls screen (a call with a ticket when its ticket is
  visible; a blocked call only for someone who sees the whole queue). Filters:
  `from` / `to` (the acting employee's time zone, default the last 7 days),
  `direction`, `outcome`, `agent` (employee code), `inbox_id` (phone line),
  `q` (name or number in any spelling), `per_page`, `cursor`. One line per
  call: time, direction, outcome, talked time, the customer's number and
  contact, the line, the agent, the ticket, recorded or not, and the AI
  summary. Contact names and summaries are wrapped as untrusted content.
- Test: `test/calls-log.mjs`; `test/api-conformance.mjs` and `test/toolsets.mjs` updated.

## 0.42.0

- Assigning through the API now notifies the people added and removed, as the
  app does (server change of 2026-11-25, task #7687). `clokio_set_task_assignees`,
  `clokio_create_task` and `clokio_update_task` take `notify` (default true);
  `notify: false` keeps a change silent. The line "Assigning through the API
  sends the assignee no notification" is gone from the tool description.
  Needs the server change; an older server refuses `notify` on
  `clokio_update_task` and ignores it elsewhere.

## 0.41.0

Files inside a task comment (task #7616).

- `clokio_add_task_comment` takes `file_paths` (up to 10 files on this machine): an image or video is uploaded as task media and shown inline; a document the server accepts (PDF, Office, text, csv, zip, md, json, html, js, diff) is uploaded as a task attachment and linked in the comment as "📎 name". Every file is checked first (exists, readable, a type the server accepts, under 94 MB; a video over 50 MB goes as a link) and the body's room for them, so a bad file or an over-long body refuses the call before anything is uploaded. If an upload still fails midway, no comment is posted and the error names the files already uploaded, each marked as a task attachment or as inline media (which is not listed among the task's attachments). The link is absolute (the app opens links with launchUrl); an upload is credited to the key's default actor, never to `author_employee_code`.
- `clokio_upload_task_attachment`: the description names the answer's `url` (the link for people) and the 94 MB limit, and points at `file_paths`.
- Works against the current backend (the link is built from the attachment id on `CLOKIO_BASE_URL`); the backend change of the same task adds an absolute `url` to the upload answer, which is preferred when present.
- Test: `test/comment-files-7616.mjs`.

## 0.40.0

New custom field type `employee` (one person). **Backend dependency:** the Clokio backend released 2026-11-23 (employee custom fields).

- `clokio_create_project_custom_field` / `clokio_update_project_custom_field`: `type` accepts `employee` (takes no options).
- A task, company or support-contact value is written as an employee code (find codes with `clokio_list_employees`; an id is refused) and read back as `{employee_code, name}`. The value schemas are unchanged; the descriptions of the task, company and contact tools say so.
- Tests extended: `test/board-structure-027.mjs`, `test/custom-fields-5874.mjs`, `test/crm-customers-tools.mjs`.

Multi-select company fields. **Backend dependency:** the Clokio backend released 2026-11-23 (multi-select company fields, `receives_invoices`).

- `clokio_create_company` / `clokio_update_company`: a `custom_fields` value may now be a list of strings (option values or labels; `[]` or null clears). Reads return a list of option values.
- `clokio_add_client_contact`: new optional `receives_invoices` (default true, sent only when given). `false` links the person without making them an invoice recipient.

## 0.39.0

Follow-ups to the forms toolset and a few smaller fixes. **Backend dependency:** the Clokio backend with branch `feature/forms-api-followups` for the new forms parameters (`archived` on a project's forms list, `link_enabled` on add, `name` and the `Idempotency-Key` on duplicate), the placeholder refusal on ticket replies and the optional leaves range. On an older server the new forms parameters can be refused (422 naming the unknown field) or ignored, and `clokio_list_leaves` without `from` / `to` is refused (give both).

- `clokio_list_project_forms`: new `archived` (`exclude`, the default, sends nothing; `only` sends `archived=1`; `include` sends `archived=include`), named like the docs tools' `archived`. Rows carry `archived_at` (null on a live row); an archived row has no `link_url`. Restore one with `clokio_restore_project_form`.
- `clokio_add_form_to_project`: new `link_enabled` (default true). `false` adds the form with the client's link off, to prepare it before a person reviews it; switch it on later with `clokio_update_project_form`. An archived template must be restored first (the server's 422 on `form_id` passes through).
- `clokio_duplicate_form`: new optional `name` (150 at most), and every call now sends an `Idempotency-Key` (a fresh `mcp-<uuid>`, or the `idempotency_key` you pass to retry), the same way the create tools do; a replay says nothing new was created. The body is `{}` when no name is given.
- Descriptions: an open form's entry holds no answers itself, so its progress is 0/0 (progress is per submission); `questions_count` does not count information blocks; `clokio_move_doc` says sub-pages with `inherit_permissions` true take the new parent's visibility and access, and the parent's project wins when moving across projects.
- `task_id` / `ticket_id` aliases: every task sub-resource tool that takes its task as `id` (comments: list, add, update, delete; description versions: list, get, restore, purge; attachments: list, download one, download all, upload; media: download, upload; activity; dependencies: list, add, remove; set assignees; set custom field; and the employee-mode comment, upload, download and log time tools) also accepts `task_id`, and `clokio_download_ticket_attachment` accepts `ticket_id`. Give one; both with different values is an error before any request. `id` keeps working. One shared helper (`withIdAlias` in `tools/helpers.ts`).
- `clokio_list_leaves`: `from` and `to` are optional; leave both out and the server answers the last 30 days (nothing is sent). One without the other is left to the server. The 92-day check still runs when both are given.
- `clokio_reply_ticket` and `clokio_create_ticket`: the descriptions say the server refuses a text holding an unfinished placeholder (`[TODO ...]`, `[להשלים ...]`, `[TBD]`, `{{...}}`; 422 `PLACEHOLDER_IN_REPLY`, nothing sent); finish the text or save a draft for a person to finish. The server's message passes through as-is.
- New tests: `test/id-alias-039.mjs`, `test/followups-039.mjs`; `test/forms-tools.mjs` extended. `test/api-conformance.mjs` lists the new forms parameters, so it fails against a spec that does not have them yet.
- After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.39.0.

## 0.38.0

New toolset `forms` (22 tools: client form templates, forms on a project, "When the form is sent", an open form's submissions and files), over the new `/api/v1/forms...` and `/api/v1/projects/{id}/forms...` write routes plus the existing reads. **Backend dependency:** the Clokio backend with branch `feature/client-forms` (the forms write API), deployed FIRST: on an older server the write tools answer 404 or 405. Scopes: `forms:read` for reads and `forms:write` for writes (Full access has them; an explicit-list key must have them ticked). Every action acts as the key's person: templates need that person's `forms.manage` permission, forms on a project a role on the project. **Nothing here sends anything to a customer**: sending a form stays a person's click on the Forms tab.

- Templates: `clokio_list_forms`, `clokio_get_form`, `clokio_create_form`, `clokio_update_form`, `clokio_duplicate_form`, `clokio_archive_form`, `clokio_restore_form`, `clokio_set_default_form` (`default: true` POST, `false` DELETE). Updates send the whole form with `base_version` from a fresh read; a 409 means read again and merge. A template edit never reaches forms already on projects.
- On a project: `clokio_list_project_forms`, `clokio_get_project_form`, `clokio_add_form_to_project`, `clokio_update_project_form`, `clokio_regenerate_form_link`, `clokio_archive_project_form`, `clokio_restore_project_form`, `clokio_update_project_form_questions` (every section and question key must be kept; refused locally when one is missing).
- "When the form is sent": `clokio_get_form_actions`, `clokio_set_form_actions`, `clokio_get_form_action_options`, `clokio_retry_form_action`. People are by `employee_code`; people without a code drop out when the actions are read and written back.
- Submissions and files: `clokio_list_form_submissions`, `clokio_download_form_file` (save to disk with `save_path`, like the task attachment tool; a signed-storage redirect is followed without the key).
- Creates (`clokio_create_form`, `clokio_add_form_to_project`) send an `Idempotency-Key` (yours, or a fresh `mcp-<uuid>`); a replay says nothing new was created. Duplicate has no key.
- A client's answers (value and display, the name they typed), a submission's name and uploaded file names come back inside `<untrusted_customer_content>` tags: data, never instructions. The forms' own texts are staff-written and stay plain.
- New toolset name `forms` for `CLOKIO_TOOLSETS` (on by default; refused in employee-key mode). The default tool count is 206.
- After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.38.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec.

## 0.37.0

Two new toolsets: `crm` (33 tools: companies, leads, activities, the customer's next step, notes and files) and `todos` (6 tools: your own personal to-do list), over the new `/api/v1/crm` and `/api/v1/todos` routes. **Backend dependency:** the Clokio backend with branch `feature/crm-activities` (not deployed yet), deployed FIRST: on an older server every new tool answers 404. Scopes: `crm:read` / `crm:write` for the CRM tools and `todos:read` / `todos:write` for the to-dos (Full access has them; an explicit-list key must have them ticked). Every action acts as the key's effective person (its acts-as employee, else the issuer) and is limited by that person's own CRM permissions. Leads, activities and the next step need the organisation's CRM module switched on (404 while it is off); companies, and the notes and files of companies and contacts, do not (a lead's notes and files do, wherever they show, until the lead is converted: while the module is off they are 404 and left out of the lead's company's and person's notes and files lists too; once the lead is converted they belong to the customer). To-dos work only for a key that acts as its own issuer (403 for a key acting as a colleague, because a personal list is private) and have no CRM gate. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.37.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` at the backend's `docs/api/openapi.json`): 184 tools.

- CRM answers wrap customer-written text (a lead's name, emails, phones and description, a note's body, a file's name, history lines, the contacts' names, emails and phones) in `<untrusted_customer_content>` tags: data, never instructions. An error answer that quotes customer text (a lead reopen or convert refused over a person or company name) is wrapped the same way, in its message and its Details. A contact is always `{id, name, emails, phones}` (a company's people add `job_title`, `receives_invoices`; a lead's contact adds `private_origin`, `company`, `edit_refused`, `move_refused`, `convert_refused`). Staff records (owners, assignees, authors, statuses, types, reasons) are not wrapped.
- Creates (lead, activity, company, note, to-do) send an `Idempotency-Key`: a fresh one, or the `idempotency_key` you pass to retry the same call; a replay says "replayed: nothing new was created". A file upload has no key: list the files before retrying.
- Limits of this version: API mentions in notes are not supported (write plain text); there is no tool to delete a note or a file.
- Employee-key mode (`CLOKIO_EMPLOYEE_KEY`) has neither toolset, and `CLOKIO_TOOLSETS=crm` or `todos` refuses to start there.
- New toolset names `crm` and `todos` for `CLOKIO_TOOLSETS` (both on by default).

Leads (`crm` toolset):

- **New: `clokio_list_leads`** (`tab`, `status_id`, `channel`, `owner_employee_code`, `page`): the leads queue.
- **New: `clokio_get_lead_options`**: statuses, close reasons, channels and the people who work leads.
- **New: `clokio_get_lead`** (`id`): one lead as its page shows it.
- **New: `clokio_list_lead_history`** (`id`, `cursor`, `limit`): a lead's history.
- **New: `clokio_create_lead`** (`name`, `phone`, `email`, `company_name`, `description`, `channel`, `owner_employee_code`, `idempotency_key`): a new lead (phone or email required).
- **New: `clokio_take_lead`** (`id`, `seen_owner_employee_code`): become the owner; 409 if a colleague got there first.
- **New: `clokio_assign_lead`** (`id`, `owner_employee_code`): give a lead to an owner, or null to unassign.
- **New: `clokio_set_lead_status`** (`id`, `status_id`): move to another open status.
- **New: `clokio_close_lead`** (`id`, `reason_id`, `note`, `recontact_on`): close with a reason.
- **New: `clokio_reopen_lead`** (`id`): reopen a closed or converted lead.
- **New: `clokio_convert_lead`** (`id`, `mode`, `client_id`, `company_name`): convert to an existing company, a new one or a private customer.
- **New: `clokio_update_lead`** (`id`, `company_name`, `description`, `channel`, `name`, `phone`, `email`): edit a lead.
- **New: `clokio_delete_lead`** (`id`): delete a lead.

Activities and the next step (`crm` toolset):

- **New: `clokio_list_crm_activities`** (`assignee`, `period`, `type_id`, `priority`, `page`): activities, planned by default.
- **New: `clokio_get_crm_activity`** (`id`): one activity.
- **New: `clokio_list_crm_activity_types`**: the activity types.
- **New: `clokio_create_crm_activity`** (`customer_type`, `customer_id`, `type_id`, `due_on`, `assignee_employee_code`, `done`, `idempotency_key`): plan or log an activity on a company, contact or lead.
- **New: `clokio_update_crm_activity`** (`id`, `type_id`, `due_on` and the other editable fields): edit an activity.
- **New: `clokio_complete_crm_activity`** (`id`, `outcome`): mark done.
- **New: `clokio_reopen_crm_activity`** (`id`): mark open again.
- **New: `clokio_reassign_crm_activity`** (`id`, `assignee_employee_code`): hand it to someone else.
- **New: `clokio_delete_crm_activity`** (`id`): delete an activity.
- **New: `clokio_get_crm_next_step`** (`customer_type`, `customer_id`): the customer's next step.

Companies, notes and files (`crm` toolset; no CRM module needed for companies and for the notes and files of companies and contacts, a lead's notes and files need it, also where they show on its company and person, until the lead is converted, when they become the customer's):

- **New: `clokio_list_companies`** (`search`, `status`, `activity`, `sort`, `page`): the CRM's company list (not the key-wide `clokio_get_client`).
- **New: `clokio_get_company`** (`id`): one company with its people and field keys.
- **New: `clokio_create_company`** (`name`, `address`, `color`, `website`, `company_number`, `custom_fields`, `idempotency_key`): a new company.
- **New: `clokio_update_company`** (`id`, the same fields, `is_active`): edit or deactivate a company.
- **New: `clokio_list_crm_notes`** (`customer_type`, `customer_id`, `cursor`, `limit`): notes on a company, contact or lead.
- **New: `clokio_add_crm_note`** (`customer_type`, `customer_id`, `body` or `body_html`, `idempotency_key`): add a note.
- **New: `clokio_update_crm_note`** (`id`, `body` or `body_html`): edit a note (its author only).
- **New: `clokio_list_crm_files`** (`customer_type`, `customer_id`, `cursor`, `limit`): the files on a customer.
- **New: `clokio_upload_crm_file`** (`customer_type`, `customer_id`, `file_path`): upload a file from this machine.
- **New: `clokio_download_crm_file`** (`id`, `file_name`, `save_path`, `overwrite`): read a file (image, PDF text, ZIP entries, text) or save it to disk.

To-dos (`todos` toolset; the key holder's own list):

- **New: `clokio_list_todos`** (`completed`): your to-dos grouped (overdue, today, tomorrow, upcoming, no date).
- **New: `clokio_create_todo`** (`title`, `description`, `due_date`, `due_time`, `recurrence`, `idempotency_key`): a new to-do.
- **New: `clokio_update_todo`** (`id`, `title`, `description`, `due_date`, `due_time`, `recurrence`): edit a to-do.
- **New: `clokio_complete_todo`** (`id`): mark done.
- **New: `clokio_reopen_todo`** (`id`): mark open again.
- **New: `clokio_delete_todo`** (`id`): delete a to-do.

184 tools by default (48 with `CLOKIO_TOOLSETS=tasks`). Tests: `test/crm-leads-tools.mjs`, `test/crm-activities-tools.mjs`, `test/crm-customers-tools.mjs`, `test/todos-tools.mjs`, toolsets counts, conformance entries.

## 0.36.1

From the owner's live test of 0.36.0 (2026-11-09). Descriptions only in the MCP; one backend change. **Backend:** the numeric activity values come from the Clokio backend with branch `feature/invoices-round4`; on an older server they are still strings such as `"69.00"` and nothing else changes. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.36.1.

- **Answer shape of `clokio_get_billing_month` (changed in 0.36.0, now stated):** `{data: {month, clients, not_invoiced, totals}, meta}`. This differs from the 0.35 answer, which had no `meta` block; read the rows at `data.clients` and the paging at `meta`.
- **`clokio_get_invoice`** activities: `quantity`, `unit_price`, `line_total` and `vat_rate` values are numbers (`69`, not `"69.00"`), beside the boolean `is_billable` and integer `client_id`.
- Still 145 tools by default (48 with `CLOKIO_TOOLSETS=tasks`).

## 0.36.0

Invoices round 3, from the owner's live test of 0.35.0 (2026-11-08). **Backend dependency:** the Clokio backend with branch `feature/invoices-round3`, deployed FIRST: on an older server `clokio_get_billing_month` is refused (the `per_page` it now always sends is an unknown parameter there: 422), and the new activity and item fields are simply absent. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.36.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` at the backend's `docs/api/openapi.json`): 145 tools.

- **`clokio_get_billing_month`** takes `per_page` (1-200, **default 50 in the tool**) and `page`. The answer carries `meta {total, per_page, current_page, last_page}`; use `page` to continue. `not_invoiced` and `totals` still cover every matching client, not only the page.
- **`clokio_get_invoice`**: with `include_activities`, each activity has `field`, `old_value`, `new_value` (only for edits of the invoice or of a line) and `item_id`; external document events show action and time only. Each line has `origin` (`timer` or `custom`), and the description says that `task_state: none` is a hand-added line or a timer line logged without a task, never a deleted task.
- Still 145 tools by default (48 with `CLOKIO_TOOLSETS=tasks`). Tests: `test/invoices-tools.mjs`, conformance entries.

## 0.35.0

Invoices round 2, from the owner's live test of 0.34.0 (2026-11-08). **Backend dependency:** the Clokio backend with branch `feature/invoices-api-round2`, deployed FIRST: on an older server `clokio_get_billing_month` is refused (its new `compact` query key, sent by default, is an unknown parameter there: 422), `min_total` and `include_activities` are refused as unknown values, and the new fields are simply absent. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.35.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` at the backend's `docs/api/openapi.json`): 145 tools.

- **`clokio_get_billing_month`** takes `client_ids` (0 = No Client), `only_not_invoiced`, `exclude_dismissed`, `min_billable_hours` and `compact`. **Compact is the default** (the tool sends `compact=1` unless `compact: false`), because the full answer overflowed agents; compact rows are client, billable hours, `amount {source, total, currency}`, invoice `{id, status}`, dismissed, `missing_rate`. Rows, `not_invoiced` and totals are computed over the filtered rows.
- **`clokio_get_invoice`** takes `include_activities` (default false); with `include_employees` it sends one list, `include=employees,activities`. The activity trail is no longer in the answer by default; `activity_count` always is.
- **`clokio_list_invoices`** takes `min_total`, and `client_id: 0` (the invoices with no client).
- Descriptions explain the round-2 answers: `amount` (the invoice's own numbers, or exactly the unbilled tool's estimate) vs the deprecated `estimated_amount` (the screen's figure, VAT mixed in); `invoiced` / `total` count issued invoices only and `draft` is the drafts' total; the No Client bucket is client id 0 everywhere; `missing_rate`; `task_state` (linked / deleted / none); `employees_scope` (task / line); the task billing `note`; what `invoice_number` is.
- "No iCount data" now reads "no iCount data beyond the number stored as invoice_number": with an invoicing integration, finalize stores the provider's document number there (which is why numbers like `3529` sit beside `INV-2026-0012`). The `number` example is a format Clokio really generates.
- Still 145 tools by default (48 with `CLOKIO_TOOLSETS=tasks`). Tests: `test/invoices-tools.mjs` (exact query per call), conformance entries.

## 0.34.0

A read-only `invoices` toolset over the new `/api/v1/invoices` family (2026-11-08). **Backend dependency:** the Clokio backend with branch `feature/invoices-read-api`, deployed FIRST: on an older server the six tools answer 404. The key needs the `invoices:read` scope (Full access has it) AND the key's person needs billing access, otherwise the server answers 403 `NO_BILLING_ACCESS`. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.34.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE`): 145 tools.

- **New: `clokio_list_invoices`** (`client_id`, `number`, `from_month`, `to_month`, `status` as a list, `per_page` 1-100, `page`): Clokio's own invoices, paginated.
- **New: `clokio_get_invoice`** (`id`, `include_employees`): one invoice with its lines; `include_employees` adds who worked each line.
- **New: `clokio_get_task_billing`** (`task_id`): a task's invoice lines, totals by status and unbilled hours.
- **New: `clokio_get_client_billing_summary`** (`client_id`, `from_month`, `to_month`): a client's month-by-month billing; totals keyed by currency.
- **New: `clokio_get_billing_month`** (`month`): one month across all clients.
- **New: `clokio_get_client_unbilled`** (`client_id`, `month`, `include_employees`): what is still unbilled for a client (id 0 is the "No Client" bucket).
- Months are checked as `YYYY-MM` with a real month (01-12), as the server does: `2026-13` is refused locally. `clokio_get_invoice` names `include_employees` in its description.
- Every tool is a GET. Months are `YYYY-MM`, ids positive integers, `per_page` 1-100; a bad value is refused before any request. "paid" is a status someone set in Clokio, not a payment record; money totals are per currency; no iCount data.
- New toolset name `invoices` for `CLOKIO_TOOLSETS` (on by default). 145 tools by default (48 with `CLOKIO_TOOLSETS=tasks`). Tests: `test/invoices-tools.mjs`, toolsets count, conformance entries.

## 0.33.0

Reply drafts you can edit and send, moving a ticket to another mailbox, and the customer behind a no-reply relay (2026-11-03, the MCP field report on ticket #6567). **Backend dependency:** the Clokio backend with branch `feature/ticket-draft-api`, deployed FIRST: on an older server `clokio_update_reply_draft` and `clokio_move_ticket` answer 404 with a hint naming the 0.33 API, `draft_message_id` on `clokio_reply_ticket` is refused as an unknown field (a 422, nothing sent), and `clokio_get_ticket` prints no "Reply goes to" / "NOT SENT YET" line. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.33.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE`): 139 tools.

- **New: `clokio_update_reply_draft`** (`id`, `message_id`, `body` and/or `subject` + `recipients`): edits your own pending draft IN PLACE over `PATCH /tickets/{id}/drafts/{messageId}`. `subject` / `recipients` change what a draft ticket's first email will go out as (first draft, not yet sent); on any other draft the server refuses them. Prefer it over delete-and-recreate.
- **`clokio_reply_ticket`** takes `draft_message_id`: sends that pending draft as the screen's "Use this draft" does (no `body`: the draft's text as it stands; with `body`: the given text) and the server marks the draft used (`used_draft_message_id`, printed as `draft_note`). `body` is now optional when `draft_message_id` is given; neither is refused before any request.
- **Deleting a draft ticket's first draft is refused by the server** while the ticket has not been sent (it holds the subject and recipients); `clokio_delete_reply_draft`'s description says so and points at the edit.
- **`clokio_get_ticket`** on an email ticket prints `Reply goes to: <address>` (the server's `reply_to`: the customer named by a no-reply relay's "Reply directly to" line, else the latest customer sender, else the contact's address; the line says when it is not the sender) and, on a draft ticket, `NOT SENT YET: ... subject ..., to ..., held by draft message #N` with how to send or edit it. A pending draft row names how to send and edit it, and a first draft names its subject and recipients (`draft.compose`).
- **New: `clokio_move_ticket`** (`id`, `inbox_id`): moves an EMAIL ticket to another connected mailbox the acting employee may send from (`POST /tickets/{id}/move`, `tickets:write` + the person's `tickets.manage`), so later replies go out from there on the same ticket. The description states the known limit (an answer to a message sent from the old mailbox opens a new ticket there) and says to move before replying.
- **`clokio_update_time_entry`**'s description follows the server (backend branch `fix/timer-edit-overlap`, owner decision 2026-11-03): an edit may overlap the person's finished entries (only the running timer still refuses), and the cap is 16 hours (it said 12 since 2026-10-24).
- 139 tools by default (48 with `CLOKIO_TOOLSETS=tasks`; both new tools are in the tickets group). Tests: `test/ticket-drafts-033.mjs`, toolsets counts, conformance entries.

## 0.32.0

Safer description edits, description history, and smaller field reports (2026-11-02). **Backend dependency:** the Clokio backend with branch `feature/mcp-task-safety`, deployed FIRST: on an older server `if_updated_at` and the partial writes are refused as unknown fields (a 422, never a silent overwrite), and the new tools answer 404. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.32.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE`): 137 tools.

- **`clokio_update_task`** takes `if_updated_at` (a task changed since is a 409 `TASK_CHANGED` naming who and when, and nothing is saved), `description_append` and `description_replace {find, replace}` (applied to the current text under a lock; `find` must occur exactly once in the stored HTML, and `replace` is sent as written). Its description tells agents to read first and use them. Existing calls behave as before.
- **New: description history.** `clokio_list_task_description_versions`, `clokio_get_task_description_version`, `clokio_restore_task_description_version` (adds a version, keeps later ones, requires `if_updated_at`) and `clokio_purge_task_description_versions` (several versions or a range; needs `tasks:comments:delete`).
- **New: `clokio_delete_task_comment`**, behind `tasks:comments:delete`, a permission Full access does not include and no existing key holds.
- **`clokio_get_inbox`** adds `field_changes` and `field_changes_truncated`, with optional `field_changes_limit`: assignee and due date changes by others on tasks the person opened.
- **`clokio_list_tasks`**: `search_in: "description"`, `sort: "relevance"`, and `task_url` on compact rows and in `fields`.
- **`clokio_list_projects`** finds by client name and aliases and ignores spaces, dots and hyphens; rows list `aliases`. **New: `clokio_set_project_aliases`** (`projects:write`).
- 137 tools by default (48 with `CLOKIO_TOOLSETS=tasks`). Tests: `test/task-safety-032.mjs`, toolsets counts, conformance entries.

## 0.31.0

A support contact's client and its work (Clokio task #6204). **Backend dependency:** the Clokio backend with `feature/ticket-client-panel`. On an older server the contact has no `client` line, and `clokio_get_contact_client` answers "Not found." with a hint that the server lacks the route. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.31.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` pointing at the backend's `docs/api/openapi.json`): 131 tools, the conformance count printed by the test.

- **`clokio_get_contact`** (and the answers of `clokio_create_contact` / `clokio_update_contact`) print `Client: <name> (client #id ...)`, or `Client: none linked`. The name renders beside customer text, so it is wrapped as untrusted like a label. A server that sends no `client` prints no line.
- **New: `clokio_get_contact_client`** (`id`, optional `all`; `tickets` toolset, read-only) over `GET /contacts/{id}/client`, needing `tickets:read` AND `tasks:read` (and the acting employee's `tickets.view_all`). Answers "what is the status of my task?" for a customer: the client, its active projects with open task counts, its open tasks nearest due first (status, due date, OVERDUE, assignees, subtask, link), and the 5 done tasks most recently updated in the last 60 days. At most 8 open tasks; `all: true` sends `all=1` for up to 100 (the query carries nothing otherwise). Says so when the contact has no client, and when a section is empty. Only what the acting employee may see is listed.
- 131 tools by default (42 with `CLOKIO_TOOLSETS=tasks`; the new tool is in the tickets group). Tests: `test/contact-client.mjs`, toolsets counts, a conformance entry.

## 0.30.0

Files on outgoing emails, and closing a ticket without a survey. **Backend dependency:** the Clokio backend with `POST /tickets/attachments`, `attachment_ids` on `POST /tickets` and `POST /tickets/{id}/replies`, and `send_survey` on `PATCH /tickets/{id}` (branch `feature/api-ticket-attachments`). On an older server the upload is a 404 and `attachment_ids` / `send_survey` are refused as unknown fields. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.30.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec: 130 tools, 136 calls.

- `clokio_create_ticket` (email, not a draft) and `clokio_reply_ticket` take `file_paths` (local files, uploaded through `POST /tickets/attachments`) and / or `attachment_ids`: up to 5 files, together within 10 MB. They go out as real attachments; the create answer names them.
- A retry with the same `idempotency_key` reuses the ids its first call uploaded (each remembered as it succeeds, until the server's `expires_at`, for the life of the process), so the server sees the same body and replays instead of refusing it; a retry after a failed upload uploads only the files still missing. When the server refuses the ids (expired, used), they are forgotten and the next retry uploads afresh. After a restart, pass the `attachment_ids` the first answer listed.
- Nothing is uploaded before the call's own checks pass: an email without a subject or body, files on a draft or on WhatsApp, and (for a reply) a ticket that is not email are refused first.
- New tool `clokio_upload_ticket_attachment` (130 tools).
- `clokio_update_ticket` takes `send_survey` (false with `state: "resolved"` closes without the satisfaction survey or rating card).
- Tests: `test/ticket-email-files.mjs`; `test/api-conformance.mjs` and `test/toolsets.mjs` updated.

## 0.29.1

Dependency security update. No tool or behaviour changes; `dist/` is byte-identical to 0.29.0.

- `npm audit fix` (no `--force`): `hono` and `ip-address` (transitive, through the MCP SDK) move to their patched releases, clearing the moderate and high advisories they carried (GHSA-5r4p-p66f-jhc7 and related, GHSA-rxp7-6hxx-x8q5).
- Left on purpose: `zod` stays on 3.x. The fix for GHSA-mrhx-c7xc-m3w5 (memory use when validating oversized constrained collections) exists only in zod 4, a breaking major the MCP SDK's schema layer is not on. Exposure here is low: zod validates tool arguments sent by the local MCP client over stdio, so the only party who can send an oversized collection is the user's own client. Revisit when the SDK moves to zod 4.

## 0.29.0

**Employee mode** (Kamal Raj Silwal, PR #2): `CLOKIO_EMPLOYEE_KEY` instead of `CLOKIO_API_KEY` runs the server with a personal `X-Employee-Key`, acting as that one person within their own roles and project permissions. Any employee issues one at Profile -> API keys. **Backend dependency:** `GET /api/employee/me` (Clokio, PR #62, live on app.clokio.io since 2026-10-26); on an older server employee mode stops at startup saying the server needs a newer Clokio. Admin mode (`CLOKIO_API_KEY`) is unchanged: 129 tools, same names. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.29.0.

- Exactly one of the two keys; both or neither refuses to start and names them. `CLOKIO_DEFAULT_ACTOR` is refused in employee mode (the key is the actor).
- Startup calls `GET /me` (15 s limit) and announces `acting as <name> (<code>)`. Only a 401/403 says the key was refused; a network failure, a timeout, a 5xx, a 429 or a server without `/me` says so without telling the person to replace a working key.
- Tools, under the admin names where the contract is a subset: `clokio_whoami` (with `mcp_version`) and `clokio_list_projects` always on; with `tasks`: `clokio_list_tasks` (the assigned queue), `clokio_get_task`, `clokio_create_task`, `clokio_update_task`, `clokio_add_task_comment`, `clokio_upload_task_attachment`, `clokio_download_task_attachment`, `clokio_log_time`; with `docs`: the Docs tools unchanged. `CLOKIO_TOOLSETS` may name `tasks` and/or `docs`.
- `clokio_list_tasks` sends `include_done` as 1/0 (the server refuses the strings "true"/"false"). `clokio_update_task` takes `null` to clear the description, the dates and the estimate. A description or comment that is empty, or longer than 65535 characters, once converted from Markdown is refused before sending, in words.
- Tests: `test/employee-mode.mjs` (tool list per mode, headers and prefix, bodies, startup, and every review fix, break-verified). The test harness no longer lets a `CLOKIO_EMPLOYEE_KEY` exported in the shell break admin-mode runs.

## 0.28.1

QA of 0.28.0 (2026-10-21). **Backend dependency (for item 2 only):** the backend that answers `stopped_entry` on `POST /timer/start` (`fix/timer-start-stopped-entry`); on an older server a forced start answers as before, with no `stopped_first`. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.28.1.

- `clokio_delete_time_entry` names a project-only entry like every other line (`no task, project <name>`). The task / project / nothing wording is ONE helper, `entryTarget()`, used by the entry line and the delete answer.
- `clokio_start_timer` with `force: true` names the entry it stopped: `stopped_first: "Stopped first: <entry line>"`, and the same under-a-minute `warning` as `clokio_stop_timer` (so a mistaken few-second entry can be deleted).
- Tests: `test/qa-0281.mjs` (both items, break-verified).

## 0.28.0

Time without a task (Clokio task #5775, Erez 2026-10-19, owner approved 2026-10-20). **Backend dependency:** needs the Clokio backend with `feat/api-time-without-task`. On an older server a call without `task_id` is the server's 422 ("The task id field is required"), `project_id` is refused as an unknown field, and `task_id: null` on an update is a 422. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.28.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` pointing at the backend's `docs/api/openapi.json`): 129 tools, 135 calls.

- **`clokio_log_time` and `clokio_start_timer`**: `task_id` is optional and `project_id` is new (optional), like the web Timer page. Neither = a personal entry or timer with no project (not billable); `project_id` alone = on that project with no task (billable as the project is); both = the task decides and `project_id` must be the task's own project (the server's 422 otherwise). A project is an active project of your organisation (another organisation's is "Not found."); entries hold no client, so time for a client goes on one of the client's projects. The description defaults to the task title, empty without a task.
- **`clokio_update_time_entry`**: `project_id` (a project, or null to clear it) and `task_id: null` (unlinks the task, the project stays). On an entry that is on a task, `project_id` must be the task's own project; to move it elsewhere send `task_id: null` with it. Billable follows the resulting project.
- The entry line names the project when there is no task (`no task, project Website`).
- `clokio_start_timer` says how a personal timer is stopped: `clokio_stop_timer` stops any timer, while the web Timer page asks for a project and a description before its own Stop.
- **Server-side, no tool change:** `clokio_list_project_activity` names every status move `status_changed` and `action: ["status_changed"]` now also finds the moves a status template applied and older rows logged as `updated` (Liron's #5874 QA). Re-sending an entry's own project with `clokio_update_time_entry` no longer resets a billable override made on the web.
- Tests: `test/time-tools.mjs` (the no-task bodies and the explicit null, both break-verified), conformance.

## 0.27.1

QA round 1 for Clokio task #5874 (owner rulings 2026-10-19). **Backend dependency:** needs the Clokio backend with the #5874 QA round (`fix/api-5874-qa`). On an older server the two delete tools answer 405 (or 404), and `fields` on `clokio_list_tasks` is refused as an unknown query parameter (a 422 naming it). After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.27.1. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` pointing at the backend's `docs/api/openapi.json`): 129 tools, 135 calls.

- **New: `clokio_delete_project_status`** (project_id, slug, move_to, actor_employee_code; `destructive`, always on, `projects:write`) over `DELETE /projects/{projectId}/statuses/{slug}`. The web's rules: the default status and the completed status cannot be deleted. When live tasks use the status, `move_to` (another slug of the same project, of the same kind: active for active) is required: those tasks, deleted ones included, move there in the same step, each move written to the task's activity log and credited to the actor; without it the server answers how many tasks use it (`tasks_using`) and deletes nothing. `move_to` equal to `slug` is refused before any request. A project still using the organisation's statuses gets its own copy only when the delete happens.
- **New: `clokio_delete_project_custom_field`** (project_id, field_key, confirm, actor_employee_code; `destructive`, always on, `projects:write`) over `DELETE /projects/{projectId}/custom-fields/{fieldKey}`. The web's rule: the field goes TOGETHER WITH every stored value (no archive, a field in use is not refused), and the answer says how many tasks held one (`affected_task_count`). A field that holds any value needs `confirm: true` (without it the server answers the count and deletes nothing); a field with no values deletes without it. A private field answers not found.
- **`clokio_list_tasks` takes `fields`**: a list of keys (`id`, `title`, `status`, `priority`, `due_date`, `parent_id`, `project_id`, `assignee_codes`, `external_assignees`, `labels`, `updated_at`, `custom_fields`), sent as `fields=a,b,c`; rows then carry only those keys, in that order (implies compact). Duplicates are sent once; an unknown name is refused by the schema.
- **Server-side, no tool change:** an assignee change no longer shows an `assignees_updated` row of internal ids in `clokio_get_task_activity` or `clokio_list_project_activity` (only the named `assigned` / `unassigned` rows), and setting or clearing `parent_task_id` through `clokio_update_task` now logs `parent_changed` on the task itself.
- `clokio_update_project_status` no longer says statuses cannot be deleted. 129 tools by default (42 with `CLOKIO_TOOLSETS=tasks`; the delete tools are in the always-on projects group). Tests: `test/qa-0271.mjs`, toolsets counts, conformance entries.

## 0.27.0

List filters and a per-project task summary (Clokio task #5874 part 3), plus board structure and safety (parts 4 and 5), owner approved 2026-10-19. **Backend dependency:** needs the Clokio backend with task #5874 parts 3 to 5 (`feature/api-task-filters-summary`). On an older server `GET /tasks` refuses the five new filters as unknown query parameters (a 422 naming them), `clokio_get_project_task_summary` and the five new part 4 tools answer 404, and `PATCH /tasks/{id}` refuses `parent_task_id` / `assignee_employee_codes` / `assignee_mode` as unknown body fields. The board configuration tools need a key with the new `projects:write` scope (Full access includes it; tick it under Choose permissions). After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.27.0. Before publishing, run `node test/api-conformance.mjs` against the deployed spec (or `CLOKIO_SPEC_FILE` pointing at the backend's `docs/api/openapi.json`): it now checks the new filters, the summary route and every part 4 call (127 tools, 133 calls).

- **`clokio_list_tasks` filters** -
  - `no_due_date` (true: only tasks with no due date; false: only tasks with one). True together with `due_before` / `due_after` is refused before any request, as the server refuses it.
  - `no_assignee` (true: only tasks nobody holds; false: only held tasks). A client person on a shared board or a departed employee still counts as holding a task. True together with `assignee_employee_code` is refused before any request.
  - `custom_field`, an object of field_key -> value (1-20 fields, ANDed), sent as `custom_field[<field_key>]=<value>`. Needs `project_id` (refused before any request without it). Dropdown by option value or label (an ambiguous label is the server's 422 asking for the value), multi-select contains the option, checkbox true / false (sent as 1 / 0; false includes an unanswered checkbox), text, url and email exact ignoring case, number and date exact. A key that is not a public field of that project is the server's 422 naming it.
  - `search_in`: `title` (search the title only) or `all` (title and description, the default).
  - `updated_before` (exclusive), the other half of `updated_since`.
- **New: `clokio_get_project_task_summary`** - `project_id`, `include_closed`, `top_level`, `stale_days` (1-365, default 14) over `GET /projects/{projectId}/task-summary` (`tasks:read`). One board's counts by status (with `is_open`), priority, label and assignee (a task with several people counts for each), `unassigned`, `no_due_date`, and `overdue` / `stale` lists of compact rows (at most 50 each, with a `total`), plus a `definitions` block and the echoed `stale_days`. Open tasks only unless `include_closed`; subtasks counted unless `top_level`. Registered in the `tasks` toolset.
- **Part 4: `group_by_custom_field`** on `clokio_get_project_task_summary` - the field_key of a PUBLIC dropdown or multi-select adds `by_custom_field` (per option open / closed / total, plus `none`): "what is in each release". Any other field type, a private field or an unknown key is the server's 422.
- **New: board configuration** (always registered, beside the reads; `projects:write`) - `clokio_create_project_custom_field` (name, type, options for a dropdown / multi_select, is_required; a dropdown without options and a text field with options are refused locally), `clokio_update_project_custom_field` (by field_key: rename, type, is_required, or the WHOLE option list; removing an option tasks hold is the server's 422 naming it), `clokio_create_project_status` (name, color, position; always active) and `clokio_update_project_status` (by slug: name, color, category, position; no second completed status, the completed one cannot become active). field_key and slug are held to a safe shape before they reach the path. No delete tools: the API offers none in this round.
- **New: `clokio_list_project_activity`** - a board's activity log over `GET /projects/{projectId}/activities` (`tasks:read`), newest first, `since` / `until` (organisation's zone), `action` (sent as `action[]`), keyset `cursor`, `per_page` (1-100). One line per change naming the task; the answer ends with the cursor for the next page. Public custom fields only; internal comments never appear. Tasks toolset.
- **`clokio_update_task`** gains `parent_task_id` (same project, one level deep; null detaches) and `assignee_employee_codes` + `assignee_mode` (replace by default, add, remove; the same rules as `clokio_set_task_assignees`, and a refused person refuses the whole update). `assignee_mode` without codes is refused locally.
- **`clokio_bulk_update_tasks`** gains `estimated_hours` (0-9999.99, null clears), counted for "give at least one".
- **`clokio_set_task_assignees`** gains `actor_employee_code` (else CLOKIO_DEFAULT_ACTOR, else the key's issuer server-side).
- **Final review (2026-10-19):** every field_key input (the `custom_field` filter keys, `custom_fields` on update and bulk, `clokio_set_task_custom_field`, `group_by_custom_field`, the field editor) takes the backend's own key rule, `^[A-Za-z0-9_-]{1,50}$` (the route constraint on `{fieldKey}`), so a key such as `a]b` never reaches a query string; and `estimated_hours` is 0-9999.99 on create, update and bulk alike (the backend's one ceiling; the bulk said 10000). `clokio_update_task`'s `project_id` says how a move works: subtasks move with their parent, and a subtask moves only with `parent_task_id` in the same call (`null`, or a task on the new project). Tests: `test/final-review-027.mjs`.
- 127 tools by default (40 with `CLOKIO_TOOLSETS=tasks`). Tests: `test/board-structure-027.mjs`, toolsets counts, conformance entries.

## 0.26.0

Labels on an existing task (Clokio task #5874 part 1) and custom fields by option label, inside a task update and on many tasks at once (part 2), owner approved 2026-10-18. **Backend dependency:** needs the Clokio backend with task #5874 part 1 (`feature/api-task-labels-update`) and part 2 (`feature/api-custom-fields-bulk`). On an older server `PATCH /tasks/{id}` refuses the three label fields as unknown body fields (422 naming them), and `PATCH /tasks/bulk` ignores the two diff fields and, when they were the only change, answers "Provide at least one of: status, priority, due_date." After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.26.0. `node test/api-conformance.mjs` now checks both tools' body keys against the spec's curated request bodies (121 tools, 127 calls).

- **`clokio_update_task` takes labels** - `label_names` REPLACES the task's whole label set (an empty list removes every label); `add_label_names` / `remove_label_names` change it, keeping the rest. A name that does not exist in the organisation is CREATED, exactly as on `clokio_create_task`; names match case-insensitively; a remove never creates; adding a label the task carries or removing one it does not carry changes nothing. Each real change is written to the task's activity log (credited like any other edit) and the answer is the updated task with its labels. An empty add or remove list is not a change and is not sent; a call left with nothing to change is refused before any request. `label_names` together with a non-empty diff field is refused before any request; the same name (trimmed, case-insensitive) in both diff lists is refused before any request, and the server also refuses collation variants of an existing label ("Café" and "Cafe" count as one).
- **`clokio_bulk_update_tasks` takes `add_label_names` / `remove_label_names`** - alone or beside status / priority / due_date, which are now "at least one of" five (an empty list does not count; refused before any request when none is given). A missing name is created once for the whole batch, before any task changes. A task in `invalid_status` is skipped whole, its labels included. The answer is still `{updated, not_found, invalid_status}`, plus `labels_failed` when labels were sent: the ids whose label change could not be written after their other changes were saved (normally empty). Replacing a whole set is `clokio_update_task`'s `label_names`; the bulk tool has no such field.
- **Label names are at most 50 characters** (the Clokio column's width), on `clokio_create_task` too (it allowed 100; the server's new rule refuses 51 or more, where it used to fail with a 500). Up to 50 names per field on update and bulk.
- **An option by its label** - `clokio_set_task_custom_field` (and every custom field write below) accepts a dropdown or multi-select option's LABEL as shown on screen as well as its stored value: value first, then the exact label, then the label ignoring case and surrounding spaces. A label two options share is refused asking for the value; an unknown one is refused naming the field and listing its options. The tool now also takes `value: null` (clears the answer) and `actor_employee_code` (the server logs a `custom_field_changed` activity row; omitted, CLOKIO_DEFAULT_ACTOR or the key issuer is credited).
- **`clokio_update_task` takes `custom_fields`** - an object of field_key -> value, written in the same request as the other fields. Every field is checked before anything is written: one bad field refuses the whole update and nothing changes.
- **New: `clokio_bulk_set_task_custom_field`** - `ids` (1-200) and `custom_fields` (1-50 fields) over `PATCH /tasks/bulk/custom-fields`. Partial success, passed through as the server answers: `{updated, not_found, field_not_on_project, invalid_value, moved, errors}`; `moved` lists tasks that moved to another project while the request ran (nothing written, retry them) (fields are per project; per task it is all or nothing). Registered in the `tasks` toolset; 121 tools by default.

**Part 2 on an older server:** `custom_fields` on `clokio_update_task` is refused as an unknown key (422), a label is refused as "not an option", and `clokio_bulk_set_task_custom_field` answers 404 (or 405).

### Not in this release

- **Labels on the Employee API's task update**: the server's own Employee API (`PATCH /api/employee/tasks/{id}`) takes no labels; nothing here uses it.

## 0.25.0

From the QA notes on 0.22.1 + 0.23.0 (Clokio task #5808, "New small notes" N1-N4), plus #5 (a new outbound ticket) and #9 (smaller ticket gaps).

**Backend dependency:** needs the Clokio backend released with the 0.25 API (`feature/mcp-0.25-api`). On an older server the new routes (`POST /tickets`, `POST /ticket-labels`, `POST /contacts`, `GET /inboxes/{id}/whatsapp-templates`) answer 404 (or 405), the new `clokio_list_tickets` filters are refused as unknown parameters (422), and a replay is not marked. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.25.0. `node test/api-conformance.mjs` checks 120 tools (126 calls) against the deployed spec.

- **A 404 in the server's own words (E7, N1)** - the 0.25 API names a missing, other organisation's or invisible project (one the acting employee cannot see; a visible project without create rights stays 403) on `POST /tickets/{id}/tasks` ("That project is not available.") and a draft that is not on the ticket or was already deleted on `DELETE /tickets/{id}/drafts/{messageId}` ("This draft no longer exists."). `clokio_create_task_from_ticket` and `clokio_delete_reply_draft` show those sentences as they come. Only a plain "Not found." (the ticket is missing or the acting employee cannot open it) adds that, and names an older server as ONE possible cause. The follow-up reads of part 1 (`with404Cause`, up to 21 extra GETs) are gone.
- **A replay says so (E7, N4)** - the server marks a replayed idempotent answer (header `Idempotency-Replayed: true`, and `data.replayed: true`). `clokio_create_task_from_ticket` then answers "Task #N was already created from this ticket (replayed, no new task)"; `clokio_create_ticket` answers that the ticket was already created and nothing was sent again; `clokio_reply_ticket` adds a `replayed_note` that nothing new was sent.
- **`clokio_reply_ticket` takes `idempotency_key`** - optional; without it every call still gets a fresh key (a second call is a second reply). To retry safely after a timeout or a lost answer, pass the SAME key with the same fields within 24 hours: the first answer is replayed and nothing is sent twice. The answer returns the key used (`idempotency_key`).
- **An empty time-entry list claims no time zone (N2)** - `clokio_list_time_entries` with no entries answers "No time entries." and that `clokio_update_time_entry` takes the person's local date and times, instead of the UTC header an older server gets.
- **New name: `clokio_get_leave_days_taken` (N3)** - the tool returns days taken, not balances, so it has that name. `clokio_get_leave_balances` stays as a deprecated alias with the same input and answer; its description starts with "DEPRECATED: use clokio_get_leave_days_taken".
- **New: `clokio_create_ticket` (#5)** - opens a new ticket and sends its first message, as "New email" / "New WhatsApp message" on the Tickets screen, as the acting employee. Email: `inbox_id`, `to` (1-20), `cc` / `bcc`, `subject`, `body` (Markdown, converted to HTML). WhatsApp: `inbox_id`, `to` (one number with its country code) and `template` (`name`, `language`, `params` as a list or a map, `header_text`, `buttons`); a customer's open ticket on that number is reused, and the answer says so. Optional `contact_id`, `assignee_employee_code` and `draft` (default false). Needs `tickets:write`, plus `tickets:send` to send; a new address or number needs the acting employee's `tickets.manage`; at most 10 new tickets per 10 minutes per key, counting only successful creates (a refused one uses nothing), and a replay of a stored answer is answered even past the limit. `draft: true` creates the ticket with a pending draft and sends nothing: a person opens it in Clokio and clicks "Use this draft". On an email draft ticket, the first reply (from Clokio, or `clokio_reply_ticket` without `recipients`) goes to the drafted To/Cc/Bcc with the drafted subject, and the draft then reads "used" (it can no longer be deleted); `clokio_reply_ticket` and `clokio_delete_reply_draft` say so. Every call sends an `Idempotency-Key` (a fresh UUID, or `idempotency_key` to retry), returned in the answer. A field of the other channel, or a missing subject, body, template or recipient, is refused before any request. Marked destructive: a send reaches a customer.
- **New: `clokio_list_whatsapp_templates`** - the approved templates of one WhatsApp number (`GET /inboxes/{id}/whatsapp-templates`, `tickets:read`), with the slots to fill `template` on `clokio_create_ticket`: name and language, `params` (a list in order for a numbered template, a map by name for a named one), `header_text` when the header has a variable, and `buttons[index]` for a button that needs a URL suffix (with the `url_prefix` it is appended to) or a code. A template the API cannot send (for example a media header) is marked NOT SENDABLE with the server's reason. `clokio_create_ticket` and the WhatsApp part of `clokio_reply_ticket` point at it (the reply sends free text only; after the 24-hour window, a template goes through `clokio_create_ticket`, which reuses the customer's open ticket on that number).
- **`clokio_list_tickets` filters and sort (#9)** - `label_ids` (any of 1-20 labels), `created_after` / `created_before` (exclusive; without an offset in the organisation's time zone), `needs_reply` (true: the customer spoke last) and `sort` (`updated_desc` default, `updated_asc`, `created_desc`, `created_asc`). The cursor encodes its sort: the next-page line names the sort to pass with it.
- **New: `clokio_create_ticket_label` (#9)** - `name` (one line, max 40, unique) and `color` (`#rrggbb`); needs `tickets:write` and the acting employee's `tickets.manage`. The answer names the new `label_id`.
- **New: `clokio_create_contact` (#9)** - `name` with an `email` and / or a `phone`; needs `tickets:write` and `tickets.manage`. Never a merge: an address or number that a contact you can see holds is a 409, and the answer prints that contact's id and suggests `clokio_get_contact`.

### Not in this release

- **Ticket priority, snooze and subject editing** (owner decision E5): these are not features of the Clokio product yet. They come to the API and the MCP after the product has them.
- **A template on `clokio_reply_ticket`**: the public reply route takes text or HTML only; a template is sent with `clokio_create_ticket`.

### Output format changes

- **`clokio_create_task_from_ticket`** - `created` reads "Task #N was already created from this ticket (replayed, no new task)" on a replay. A plain 404 now reads "Not found. Ticket #N does not exist, or ..." followed by the older-server hint as one possible cause; the 0.25.0 part 1 cause texts (from follow-up reads) are gone.
- **`clokio_delete_reply_draft`** - the same for its plain 404; "This draft no longer exists." comes as the server sends it.
- **`clokio_reply_ticket`** - the answer object now carries the server's `replayed` field, the `idempotency_key` used, and `replayed_note` on a replay.
- **`clokio_list_tickets`** - the next-page line names the sort when one was given.

## 0.24.0

Adds the ticket reports tools and multi-select contact fields to 0.23.0. Needs the Clokio backend released 2026-10-17 with the ticket reports API (task #5807) and multi-select contact fields (task #5806); on an older server the report tools answer 404. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.24.0. `node test/api-conformance.mjs` checks 115 tools against the deployed spec.

- **New: ticket reports** - `clokio_ticket_report_overview`, `clokio_ticket_report_agents`, `clokio_ticket_report_satisfaction`, `clokio_ticket_report_satisfaction_ratings` and `clokio_ticket_report_workload` read the four Tickets > Reports tabs (same numbers as the web for the same filters) over `GET /reports/tickets/*`. Filters: `from`, `to`, `inbox_id`, `label` (id or `none`), `team_id` (not on the overview), plus `page` / `low` on the ratings. Needs `tickets:read` and the acting employee's `tickets.reports`; 30 calls a minute per key. AI answer quality is not exposed; availability only for an employee who may open the Daily Attendance board. Rating comments, ticket titles and contact names come wrapped as untrusted content. Needs the backend with the ticket reports API (task #5807 phase 5); on an older server these tools answer 404.
- **`clokio_update_contact`** - a multi-select contact field takes an array of option values (`{services: ["a", "b"]}`); an empty array clears it. Contacts read back the same array. Needs the backend that adds multi-select contact fields (#5806).

## 0.23.0

From the QA review of 0.22.0 (Clokio task #5808). Needs the Clokio backend released with task #5808 (feature/mcp-5808-api) or later; the new routes answer 404 on an older server. On an older server the time-entry tools print UTC as in 0.22; the leave and balance tools still answer text and say that the server sends no `days` / `taken`; and the three new ticket tools add to the server's 404 a hint that the server may predate task #5808. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.23.0.

Before publishing, run `node test/api-conformance.mjs` against the deployed spec: it now checks the new calls `DELETE /tickets/{id}/drafts/{messageId}`, `GET /tickets/{id}/tasks`, `POST /tickets/{id}/tasks` (with its body keys) and `GET /leaves/balances` with `year` (110 tools, 116 calls).

### Needs the #5808 backend

- **Local times on time entries** - `clokio_list_time_entries` prints each entry's local `HH:MM` from the server's `check_in_local` / `check_out_local`, in the person's CURRENT location zone (the zone `clokio_update_time_entry` reads; after a location change it can differ from where the entry was logged, owner decision D1). One zone on the page is named once in the header; a page that mixes zones names it on each row. `clokio_update_time_entry` and `clokio_delete_time_entry` print the same local line with its zone; `clokio_log_time`, `clokio_start_timer`, `clokio_stop_timer` and `clokio_get_active_timer` keep the API's object and add `entry_line` first; a refused start (409) names the running entry the same way. A server without the local fields gets the 0.22 UTC output. (#1)
- **New: `clokio_delete_reply_draft`** - delete one of your own reply drafts that nobody has used (`DELETE /tickets/{id}/drafts/{messageId}`, `tickets:write`, no `tickets.manage`, owner decision D3). Marked destructive. The server's refusals come back in its own words: not on this ticket (404), not a reply draft or already used (422), someone else's draft (403). `clokio_create_reply_draft` now names it in its answer. (#2a)
- **New: `clokio_list_ticket_tasks`** - the tasks opened from a ticket that the acting employee may see, one line each (`GET /tickets/{id}/tasks`, needs both `tickets:read` and `tasks:read`). (#4)
- **New: `clokio_create_task_from_ticket`** - open a task linked to the ticket, as the ticket screen does, with the server's own keys: `project_id`, `title`, `description` (Markdown converted to HTML), `priority`, `status`, `due_date`, `assignee_employee_codes` and `attachment_ids` (ticket files to copy). Needs both `tickets:write` and `tasks:write`, plus the acting employee's `tasks.create` permission and right to create tasks in the project (owner decision D4). Every call sends an `Idempotency-Key`: a fresh UUID, or `idempotency_key` when you pass one to retry; the answer returns the key used. The answer is compact (the task's key fields and link) and lists `skipped_files` (each with its reason; file names wrapped as customer content). (#4)
- **`clokio_get_task` names the linked ticket** - a task opened from a ticket starts with `linked_ticket: "ticket #<id> <url>"` (in place of the raw `ticket` object); a task with no ticket shows nothing (owner decision D5). (#4)
- **Leave rows with `days`** - `clokio_list_leaves` prints one line per request with the type's `day_value` (1 a full day, 0.5 a half day) and `days` (dates x day value, e.g. 1.5), beside `number_of_days` (the count of dates). A row without `days` (older server) says that a half-day type counts 1 per date there. (L1, owner decision D8)
- **Days taken in `clokio_get_leave_balances`** - the answer lists, per leave type, `taken` (approved) and `pending` days for the year, half days as 0.5, with an optional `year` (2000-2100, default the employee's current year). The description says Clokio counts days taken, half days included, and tracks no quota or remaining balance. The round-one interim wording is gone. An older server without `taken` gets a line saying so. (L4, owner decision D9)

- **Review fixes** - `clokio_create_reply_draft` says when the ticket's state could not be read (its check needs `tickets:read`), so "open" is never confused with "could not tell". A well-formed date that is not a real calendar day (`2026-02-30`) is refused before any request as a date error, on `clokio_list_leaves`, `clokio_list_time_entries`, `clokio_log_time`, `clokio_update_time_entry` and `clokio_create_task_from_ticket`. `clokio_create_task_from_ticket` asks for the agent's own task title, never the customer's subject pasted in.

### Needs no new backend

- **Message ids** - `clokio_get_ticket` and `clokio_list_ticket_messages` print `message #<id>` on every message, `REPLY DRAFT (pending)` lines included, so a draft or a message can be named. (#2b)
- **`clokio_create_reply_draft` on a resolved or spam ticket** - the tool reads the ticket's state first. On a resolved or spam ticket the draft is still saved, and the answer adds a warning: the draft will not appear in the open queue, and `clokio_update_ticket state=open` reopens the ticket if a person should pick it up. The ticket is never reopened automatically (owner decision D2). If the state cannot be read, the draft is saved without the warning. The answer now writes the draft as `message #<id>`. (#2c)
- **A colleague's name is no longer wrapped as untrusted** - in ticket threads an identified employee (author type employee with an employee_code) is printed as `Dana (00031)`; contacts, bots, the WhatsApp Business app and unknown authors stay inside `<untrusted_customer_content>`. A wrapper tag inside a colleague's name is still defused. (#3)
- **`clokio_get_inbox` shows tickets** - with the tickets toolset loaded, and when `employee_code` is the key's acting employee (`acting_as` from `/me`, else `issued_by`), the answer gains a `tickets` part: the open tickets assigned to that person (`GET /tickets?assignee=me&state=open`, one wrapped line each, first 50, the next cursor named) and which of them wait for our reply (`waiting_for_reply`, from `waiting_since`). For any other employee `tickets` only says why none are shown (ticket visibility is the acting employee's), and a failed tickets read is reported there without failing the task inbox. Without the tickets toolset nothing changes and no extra call is made. A "waiting for me" filter on the server (#9c) would make this exact; until then it lists what is assigned and open. (#9e)
- **`employee_code` on the leave and time-entry tools** - `clokio_list_leaves`, `clokio_get_leave_balances` and `clokio_list_time_entries` take `employee_code`, like every other tool, and still accept `employee` (the old name) as an alias. Both with different values is refused before any request. The descriptions now name the real parameters; the API query parameter is unchanged. (L2)
- **The 92-day limit** - `clokio_list_leaves` and `clokio_list_time_entries` say that `to - from` may be at most 92 days, and refuse a longer range before the request with the server's sentence ("Date range cannot exceed 92 days.") and a hint to split it. The tool does not split the range itself: leave rows carry no id, so a leave that crosses two windows could not be told apart. (L3)

### Output format changes

Callers that parse these tools' output must adjust:

- **`clokio_list_leaves`** now returns text, one line per request plus a page line, not JSON.
- **`clokio_get_leave_balances`** now returns text, one line per leave type, not JSON. Legacy `balances` rows, if any were inserted by hand, are printed as JSON on their own line.
- **`clokio_get_task`** replaces the `ticket` object with the `linked_ticket` line, and drops `ticket: null`.
- **`clokio_list_time_entries`, `clokio_update_time_entry`, `clokio_delete_time_entry`** print local times and the zone instead of UTC when the server sends them.
- **`clokio_log_time`, `clokio_start_timer`, `clokio_stop_timer`, `clokio_get_active_timer`** gain an `entry_line` field; the rest of the object is unchanged.
- **`clokio_get_ticket` / `clokio_list_ticket_messages`** - every message header carries ` message #<id>` after the timestamp, and an identified colleague's name is no longer inside the `<untrusted_customer_content>` tags.
- **`clokio_create_reply_draft`** - the answer writes `(message #N)` instead of `(message N)`, and may gain a "To discard it: clokio_delete_reply_draft ..." line, a WARNING line (resolved or spam ticket) and a NOTE line (the state could not be read).
- **`clokio_get_inbox`** - gains a top-level `tickets` key when the tickets toolset is loaded.
- **Other task-returning tools** (`clokio_create_task`, `clokio_update_task`, full `clokio_list_tasks` rows, and the `task` of `clokio_create_task_from_ticket`) now carry the server's raw `ticket` object (`{id, ticket_url}` or `null`) as it comes; only `clokio_get_task` turns it into the `linked_ticket` line.

### Already in 0.22.0, please re-test

- **#6** saved replies in one format, **#7** the compact `clokio_set_task_assignees` answer, **#8** the short-entry warning on `clokio_stop_timer`: all three were in the published 0.22.0 (and 0.22.1).

### Not in this release, and why

- **Starting a new outbound ticket (#5):** planned for 0.24, email only, through the web's own compose service and a required Idempotency-Key; no draft option for a new ticket (owner decision D7).
- **Ticket priority, snooze and subject edit (#9a):** none is an API gap; each is a missing product feature. Nothing writes or shows priority today (it would be a new feature on web, mobile and API first), snooze stays refused until a wake path exists, and the subject is read from the emails, so editing it is not recommended (owner decision D7).
- **Creating ticket labels and filtering by several labels (#9b):** server changes; the label rules live in the web controller and move into one shared class first. Not in the owner decisions for 0.23 (D7 does not list it), so it waits for the tickets API phase after the backend round.
- **Needs-reply and created-date filters and sort on `clokio_list_tickets` (#9c):** server changes (the "waiting on this person" rule must be shared with the sidebar badge first); sort needs a new cursor. Not in the owner decisions for 0.23 (D7 does not list it). `clokio_get_inbox` already shows `waiting_since` meanwhile.
- **Creating a contact (#9d):** no product path creates a contact today (contacts are born from inbound messages); deferred until outbound compose (#5) needs it (owner decision D7).

## 0.22.1

Needs the Clokio backend released on 2026-10-17 (main c0da1a3fc) or later.

- **`clokio_get_leave_balances`** - the description now says plainly that Clokio does not track leave balances: the answer is always an empty list, not "zero days left". Count taken days with `clokio_list_leaves` (status APPROVED, sum `number_of_days`).
- **`clokio_list_leaves`** - `status` also accepts `REVOKED` (approved, then withdrawn by an approver) and `CANCELLED` (withdrawn by the employee before a decision).

## 0.22.0 (unreleased)

From the QA review of 0.21.0 and two field reports. Needs the Clokio backend of 2026-10-16 or later (the new routes answer 404 on an older server), so publish only after that backend is deployed. After updating, start a NEW session and check that `clokio_whoami` reports `mcp_version` 0.22.0: a running session keeps the build it started with.

- **New: `clokio_update_time_entry`** - correct your own time entry (task, date, start/end or duration, description) with the same checks as logging time: nothing in the future, no overlap (including your running timer), at most 12 hours. A running entry takes only task and description. Moving the start keeps the length: sending only `start` shifts the entry, and `duration_minutes` alone keeps the start and sets the length. (#1)
- **New: `clokio_delete_time_entry`** - delete your own time entry; a running timer must be stopped first. (#1)
- **`clokio_list_time_entries`** - one line per entry with its `id` and RUNNING for a timer still running (times in UTC). (#2)
- **`clokio_stop_timer`** - warns when the stopped entry lasted under a minute and names the delete tool, in a `warning` field on the answer. Short entries are still saved, as on the web and mobile (product decision). (#3)
- **`clokio_get_task_activity`** - shows each person's organisation and whether they are external, like `clokio_get_task`; departed employees and coding agents are now named instead of blank. Adds `from`, `to`, `per_page`, `page`. (#4)
- **`clokio_set_task_assignees`** - returns only the task id, link and assignees instead of the whole task (see Output format changes). (#5)
- **`clokio_get_ticket` / `clokio_list_ticket_messages`** - email text is cleaned (no layout blank lines or table residue, never raw HTML), with an optional `max_chars` per message. (#6)
- **New: `clokio_download_ticket_attachment`**, and attachment ids on every ticket message - read screenshots and documents customers send (image inline, PDF text, or save to disk). (#7)
- **New: `clokio_create_reply_draft`** - save a reply as a draft for a person to review and send from Clokio ("Use this draft"); nothing reaches the customer. See Known gaps for when a draft counts as used. (#8)
- **`clokio_list_saved_replies`** - one format by default (`format: text|html`), `include_template`, and a `q` filter. (#11)
- **New: `clokio_download_task_media`**, and **`clokio_list_task_attachments` now answers `{attachments, inline_media}`** (a shape change: it used to answer the attachments alone). The images and videos pasted into a task's description or comments (customers' bug screenshots) are listed and readable; before, `/tasks/media/...` sent a key to the login page. Only media the task's description or a public comment contains is served. (field report F1)
- **Assignees** - a client's person written as one string like `"313:00002"` is refused with the exact object to send (`{"employee_code": "00002", "organization_id": 313}`). The object form itself has worked since 0.20.0; if it seemed missing, the session was running an older cached build (see `mcp_version` above). (field report F2)
- **API keys** - the wording now says a key has Full access or chosen permissions.
- **Ticket attachments are untrusted content** - `clokio_download_ticket_attachment` returns a text file, a PDF's extracted text and a ZIP's entry names inside `<untrusted_customer_content>` with the closing tag defused, like every other customer string in the thread. Images stay images; task and doc attachments are returned as before.

### Output format changes

Callers that parse these tools' output must adjust:

- **`clokio_get_task_activity`** now returns text, one line per activity plus a page line, not JSON. A value's newlines and runs of whitespace collapse to one space, so every activity stays on its own line.
- **`clokio_list_saved_replies`** now returns text lines, not JSON.
- **`clokio_list_time_entries`** prints one line per entry (`#id date in-out UTC hours | employee_code | task | description`), not JSON. Dropped from the output: project, client, tags, billable and the employee's name. Narrow by project with the `project_id` filter, and read a task's project with `clokio_get_task`; client, tags and billable are no longer shown by any list tool (the API still has them, and the object answers of `clokio_log_time`, `clokio_start_timer` and `clokio_stop_timer` still carry them for that one entry).
- **`clokio_set_task_assignees`** answers a compact object (task id, link, assignees), not the whole task.
- **`clokio_list_task_attachments`** answers `{attachments, inline_media}` instead of the attachments array. If the task or its comments cannot be read, `attachments` still comes back, with `inline_media: []` and an `inline_media_note` saying so; a failed attachments read still fails the tool.
- **`clokio_stop_timer`** always answers the API's object, like the other timer tools, with a `warning` field added when the entry lasted under a minute (it never answers a text string).

### Known gaps

- **Drafts (`clokio_create_reply_draft`):** a draft is marked used when the reply is written, not when it is delivered, and only when it is sent from the web composer. The mobile app shows drafts as plain internal notes.

### Not in this release, and why

- **Files on `clokio_reply_ticket` (#7, second half):** the inbox's file rules (one file vs WhatsApp's five, captions, size checks) still live inside the web reply controller; accepting files over the API now would make a second copy of them. They move into one shared class first; planned for 0.23. Meanwhile, draft the text with `clokio_create_reply_draft` and let the person attach the file.
- **Ticket-task links (#9):** the web flow is session-bound and the API creates tasks differently on purpose; it needs its own small design. Planned for 0.23.
- **Starting a new outbound ticket (#10):** email and WhatsApp compose (mailboxes, signatures, templates, contact matching) is a large surface of its own.
- **The smaller ticket gaps (#12):** priority, snooze, subject, creating labels and contacts, more list filters and tickets in `clokio_get_inbox` are all server changes; they go to a later tickets API phase.
- **Discarding sub-minute timer entries server-side (#3):** the web and the mobile app keep short entries too; changing that is a product decision across all three. 0.22.0 adds the warning and the delete tool instead.
