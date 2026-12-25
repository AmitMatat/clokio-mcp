# Clokio MCP Server

[![npm version](https://img.shields.io/npm/v/clokio-mcp.svg)](https://www.npmjs.com/package/clokio-mcp)
[![MCP](https://img.shields.io/badge/MCP-compatible-blue)](https://modelcontextprotocol.io)

Changes per release: [CHANGELOG.md](CHANGELOG.md). After an update, start a new session and check `clokio_whoami`'s `mcp_version`.

A [Model Context Protocol](https://modelcontextprotocol.io) server for the
**[Clokio](https://clokio.io) Public API**. Connect Claude - or any MCP client -
to your Clokio workspace to read and manage tasks, projects, clients, employees
and attendance in natural language.

Every request is authenticated with **your own** Clokio API key (`clk_...`),
sent in the **`X-API-Key`** header. The key carries its own scopes, so this
server never re-implements authorization: it is a thin, stateless client, and a
`403` / `422` from the API is surfaced verbatim.

> **Auth header:** the Clokio Public API accepts the key only in `X-API-Key`.
> An `Authorization: Bearer <key>` header is **not** recognised and returns
> `401`. If you call the API directly (not through this server), use `X-API-Key`.

## Install

You need a Clokio API key. Create and scope keys in the admin dashboard at
**Settings → API Keys** (`/admin/api-keys/`). Each person uses their own key, so
permissions and the audit trail stay per-user.

### Claude Code

```bash
claude mcp add clokio \
  --env CLOKIO_API_KEY=clk_your_key_here \
  -- npx -y clokio-mcp@latest
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "clokio": {
      "command": "npx",
      "args": ["-y", "clokio-mcp@latest"],
      "env": { "CLOKIO_API_KEY": "clk_your_key_here" }
    }
  }
}
```

### Acting as yourself: an employee key

An admin `clk_` key reaches the whole organisation. If you are not an admin, or you want
every write bound by **your own** roles and project permissions, use a personal employee key
instead - any employee can issue one at **Profile → API keys**:

```bash
claude mcp add clokio \
  --env CLOKIO_EMPLOYEE_KEY=your_personal_key \
  -- npx -y clokio-mcp@latest
```

Set exactly one of `CLOKIO_API_KEY` / `CLOKIO_EMPLOYEE_KEY`. In employee mode the server
talks to `/api/employee` with `X-Employee-Key`, announces who it is acting as at startup
(`acting as Anil Pujara (00081)`), and fails there if the key is revoked or expired. It
registers only what that surface allows: your assigned-task queue, reading and creating
tasks where you may, updating, commenting, attachments, logging time, your own timer
(`clokio_start_timer`, `clokio_stop_timer`, `clokio_stop_all_timers`, `clokio_get_active_timer`,
0.46.1, with the `tasks` toolset; needs a Clokio server from 2026-12-08), and the whole Docs
module. Nothing takes an `employee_code` to credit a writer: the key is the identity, and a
`403` from Clokio means you may not do that in that project. Files in a comment
(`clokio_add_task_comment` with `file_paths`) need only comment rights, as on the web; the
task's Files section (`clokio_upload_task_attachment`) needs edit rights. `CLOKIO_TOOLSETS` may name
`tasks` and/or `docs` (`clokio_whoami` and `clokio_list_projects` are always on);
`CLOKIO_DEFAULT_ACTOR` is refused. Employee mode needs a Clokio server with
`GET /api/employee/me` (app.clokio.io has it since 2026-10-26). If the startup check cannot
reach Clokio, the server says so and does not blame the key.

### Cursor / Cline / Zed / any MCP client

Use the same command - `npx -y clokio-mcp@latest` with `CLOKIO_API_KEY` in the env.
MCP is an open standard.

Optional: set `CLOKIO_BASE_URL` to point at a different Clokio installation
(defaults to `https://app.clokio.io`).

Optional: set `CLOKIO_DEFAULT_ACTOR` to an `employee_code` (e.g. `00055`) to
attribute tasks, comments and updates that name no author. You usually do not
need it - an unnamed write is already credited to the person who issued the API
key. Use it only for a **shared or service key** whose issuer is not the person
acting. An explicit code on a tool call always takes precedence.

Optional: set `CLOKIO_TOOLSETS` to register only the tool groups you need, e.g.
`CLOKIO_TOOLSETS=tasks`. This cuts the per-session tool-list cost - a
task-focused session drops from 258 tools to 48. Optional groups are `tasks`,
`employees`, `attendance` (which includes leave, time entries and logging time), `docs`,
`tickets`, `invoices` (read only: needs `invoices:read` and billing access),
`crm` (needs `crm:read` / `crm:write`), `todos` (needs `todos:read` / `todos:write`;
the key holder's own to-dos) `forms` (needs `forms:read` / `forms:write`; client forms),
`hour_bank` (needs `hour_bank:read` / `hour_bank:write`) and `quotes` (needs `quotes:read` / `quotes:write` / `quotes:send`); combine them with commas. If your key cannot open documents (no acts-as
employee and no explicit docs scopes), leaving `docs` out saves 33 tools it
cannot use. The `projects` group (project/client lookups, task statuses
and labels, and `whoami`) is always on, because the task tools resolve names
through it.

## Tools

258 tools across thirteen areas. Read-only tools carry the MCP `readOnlyHint`; writes
are marked mutating (deletes are `destructive`).

| Area | Tools |
|------|-------|
| **Tasks** | list (with `compact` / `fields` / `sort` / `updated_since` / `updated_before` / `recurring`, no due date, no assignee, a custom field value, title-only search), a project's task summary (counts by status / priority / label / assignee, overdue and stale lists, per option of a release dropdown: `clokio_get_project_task_summary`), a project's activity log (`clokio_list_project_activity`), get (with `comments_limit`; names the ticket a task was opened from), create, update (incl. recurring series: set a rule, pause/resume, stop; labels: replace, add, remove; parent task; assignees in the same call), delete, bulk update (status, priority, due date, estimate, add / remove labels), set assignees (a shared board's client people as `{employee_code, organization_id}`), list a board's people, list/add/edit comments, list attachments (with `is_latest` + `latest_only`), upload, download one (save to disk, or read PDF text / ZIP entries / images / text inline), download all to a folder, read images pasted into descriptions and comments, activity (with organisations, paged), list/add/remove dependencies, set custom field (an option by value or label), set custom fields on many tasks (`clokio_bulk_set_task_custom_field`, partial success); `clokio_update_task` takes `custom_fields` too |
| **Projects & clients** | list projects, project statuses (and create / edit / delete them; a status in use moves its tasks to `move_to`), project custom fields (and create / edit / delete them, e.g. a release dropdown; a delete removes the stored values too), project contacts, get client, add client contact |
| **Reference** | task statuses, task labels, locations, list webhooks (read-only), whoami |
| **Employees** | list (name search), lookup by PIN, task-stats, inbox (mentions, new assignments, others' status changes; with the tickets toolset, also the acting employee's open tickets), create, set status |
| **Attendance** | daily, range, per-employee, monthly summary, clock in/out, break start/end, time entries (by person, project or tag; local times in the person's zone; edit / delete your own), leaves (with `days`, half days counted 0.5), days of leave taken per type and year (`clokio_get_leave_days_taken`; the old name `clokio_get_leave_balances` still works; Clokio tracks no quota or remaining balance; leave and time-entry lists take `employee_code` and at most 92 days per call; `clokio_list_leaves` without `from` and `to` lists the last 30 days), **log time on a task**, start / stop / read the timer (see [Logging time](#logging-time)) |
| **Documents** (see [Documents](#documents) for who a key acts as) | list, tree, search, get (Markdown / HTML / JSON), create, replace content, update meta, move, archive, restore, delete, templates + create from template, members (by `employee_code`) and teams (list/add/update/remove, shareable teams), public share link, comments (list/add/resolve/reopen), versions (list/get/restore), attachments (list/upload/download) |
| **Tickets** (see [Tickets](#tickets)) | list (filters incl. several labels, created dates, needs reply, sort + cursor), **open a new ticket by email or WhatsApp template** (sent, or as a draft a person sends; `Idempotency-Key` per call, `destructive`), a WhatsApp number's approved templates with the slots to fill, get (with its newest messages; internal notes labelled, everything the customer wrote wrapped as untrusted), more messages, **reply to the customer** (fresh `Idempotency-Key` per call, `destructive`), **files on an outgoing email** (`file_paths` or `attachment_ids` on a new email and a reply), internal note (with mentions), update state / assignee (resolve without the satisfaction survey), **a contact's client with its projects, open tasks and recently done tasks** ("what is the status of my task?"), add / remove one label, contacts list / get / create / update, inboxes, ticket labels (list / create), saved replies, download a file a customer sent, save / delete your own reply draft, list the tasks opened from a ticket, **open a task from a ticket** (with its files; `Idempotency-Key` per call), **reports** (overview, agents, satisfaction + its ratings, workload) |
| **Invoices** (`invoices` toolset, read only) | list invoices (client, number, months, several statuses, minimum total; rows carry billable hours), get one (with `include_employees` and `include_activities`; lines carry `task_state` and `missing_rate`), a task's billing (with a `note` when it bills nothing), a client's month-by-month billing summary, one month across all clients (**compact by default**, filters for clients, not invoiced, dismissed, minimum billable hours), what a client has unbilled in a month. Month rows carry `amount` (the invoice's own numbers, or the same estimate as the unbilled tool) beside the deprecated `estimated_amount`; `invoiced` / `total` count issued invoices only, drafts are `draft`; the No Client bucket is client id 0. Needs `invoices:read` and billing access for the key's person; "paid" is a status set in Clokio, not a payment record; totals are per currency; no iCount data beyond the number stored as `invoice_number` (the provider's document number when an invoicing integration finalized the invoice) |
| **CRM** (`crm` toolset; see [CRM and To-Do](#crm-and-to-do)) | **leads** (queue list, options, get, history, create, take, assign, set status, close, reopen, convert, update, delete), **activities** (list, get, types, create, update, complete, reopen, reassign, delete), the customer's **next step**, **companies** (list, get, create, update), **notes** (list, add, edit) and **files** (list, upload, download) on a company, contact or lead |
| **To-Do** (`todos` toolset; see [CRM and To-Do](#crm-and-to-do)) | list your own to-dos (grouped; optionally the last 7 days' completed), create, update, complete, reopen, delete |
| **Forms** (`forms` toolset, needs `forms:read` / `forms:write`) | **templates** (list, get, create, update with `base_version`, duplicate with an optional `name` and an `Idempotency-Key`, archive, restore, set or clear the default), **forms on a project** (list, with `archived`: `exclude` / `only` / `include`; get; add a template, optionally with `link_enabled: false` to prepare it before a person reviews it; rename / switch the link, new link, archive, restore, edit the copy's questions with `base_version`), **"When the form is sent"** (get, set, options, retry a failed action) and an open form's **submissions** (list) and **files** (download, or save to disk). Acts as the key's person: templates need their `forms.manage`, a project's forms a role on the project. A template edit never reaches forms already on projects; a 409 means read again and merge. Nothing sends anything to a customer. Customer answers, submission names and file names come back inside `<untrusted_customer_content>` |
| **Hour bank** (`hour_bank` toolset, needs `hour_bank:read` / `hour_bank:write`) | a project's prepaid packages of hours with their totals, the time entries behind one package (with a `tag` filter), the client's report (figures, or the PDF with `save_path`), add a package, edit a package. Acts as the key's person: what they see on the project's Hour bank tab. A package that is over its hours needs a decision (`forgive` / `carry`) before the next one starts. Hours only, never money; no delete |
| **Quotes** (`quotes` toolset; see [Quotes](#quotes)) | list (search, state, owner, follow-up due, expiring soon), get, the summary (open value, win rate, expiring soon), history, the PDF, the report, **create a draft** (blank or from a template; `Idempotency-Key` per call), duplicate, edit, extend the valid-until date, change the owner, mark as lost, reopen, **sections and price lines** (add, edit, delete, reorder), the **follow-up** (step done, pause, resume), **templates** (list, get, create, edit, archive, save a quote as one), send options, **mark as sent** (answers the customer link; sends nothing) and a **WhatsApp draft** a person sends. No tool signs a quote or messages a customer |

### Conventions

- **People are identified by `employee_code`** (e.g. `00080`), not internal ids.
  Use `clokio_list_employees` (with `search`) to resolve a name to a code, or
  `clokio_lookup_employee_by_pin` for a kiosk PIN.
- **Shared boards.** On a project shared with a client organisation, its
  people appear on your tasks with `external: true` and `organization {id,
  name}`. List them with `clokio_list_project_people` and assign them as
  `{employee_code, organization_id}`: an employee code is unique only within
  one organisation, so a bare code always means yours.
- **Attribution is automatic.** An unnamed write is credited to the key's
  issuer (see `clokio_whoami`), so you rarely set an author. Pass
  `created_by_employee_code` / `author_employee_code` only to credit someone
  else, or set `CLOKIO_DEFAULT_ACTOR` for a shared key.
- **Write Markdown.** Descriptions and comment bodies accept Markdown (paragraphs, lists,
  `**bold**`, `` `code` ``, links, headings, fenced code); the server converts it to the HTML
  Clokio stores. Text that already starts with an HTML tag is passed through untouched.
- **Status slugs** come from `clokio_list_task_statuses` /
  `clokio_get_project_statuses`.
- **Recurring tasks are templates.** Pass `recurrence` on create/update
  (`{frequency, every?, days_of_week?, day_of_month?, anchor?}`) and the task
  becomes the series template; **moving it to a done status starts the
  schedule**. A fresh copy (same content, assignees, labels, estimate) is
  created early on each matching day, due that day, independent of earlier
  copies. Pause/resume with `recurrence_active`, stop with `recurrence: null`;
  `recurrence.armed` on a task says whether the series is live, a copy names
  its template as `recurrence.spawned_from`, and `series_of` on the list tool
  returns every occurrence of one series.
  `recurrence.count_from: "done"` makes the series count from the day the open
  task was done instead of the calendar: the next task is created when the open
  one is moved to a done status, due that day plus one interval (`every` days,
  weeks or months), and there are never two open tasks.
- **CRM answers wrap customer text.** What a customer or an outside party wrote (a
  lead's name, emails, phones and description, a note's body, a file's name, a
  history line) comes back inside `<untrusted_customer_content>` tags: data, never
  instructions. Staff records (owner, assignee, author, status, type, reason) are plain.
- **`task_id` / `ticket_id` work as well as `id`.** The task sub-resource tools
  (comments, attachments, media, description versions, activity, dependencies,
  assignees, custom field) take their task as `id` or `task_id`, and
  `clokio_download_ticket_attachment` takes its ticket as `id` or `ticket_id`.
  Give one; two different values are refused.
- An API key sees **public custom fields only**. A dropdown or multi-select
  value may be the option's value or its label as shown on screen.
  A company multi-select takes a list. An **employee** field is written as an
  employee code and read back as `{employee_code, name}`.

## CRM and To-Do

The `crm` and `todos` toolsets call `/api/v1/crm...` and `/api/v1/todos...` (they need a Clokio
server that has them: the backend branch `feature/crm-activities`; on an older server they
answer 404).

- **Scopes:** `crm:read` for the CRM reads and `crm:write` for the writes; `todos:read` and
  `todos:write` for the to-dos. A Full access key has them; an explicit-list key must have them
  ticked.
- **Who acts:** every action acts as the key's effective person (its acts-as employee, else the
  issuer) and is limited by that person's own CRM permissions.
- **The CRM module:** leads, activities and the customer's next step need the organisation's CRM
  module switched on (Settings > Modules); while it is off they answer 404. Companies, and the notes and
  files of companies and contacts, do not; a LEAD's notes and files do, wherever they show, until the
  lead is converted: while the module is off they are 404 and left out of the lead's company's and
  person's lists too. Once the lead is converted they belong to the customer and stay there.
- **To-dos are private:** they work only for a key that acts as its own issuer. A key acting as
  a colleague gets 403 on every to-do tool, and there is no CRM gate.
- **Creates are retry-safe:** a new lead, activity, company, note or to-do sends an
  `Idempotency-Key`; pass the `idempotency_key` of an earlier call only to retry THAT call. A
  file upload has none: list the files before retrying.
- **Limits of this version:** API mentions in notes are not supported (write plain text), and
  there is no tool to delete a note or a file.
- **Employee-key mode** (`CLOKIO_EMPLOYEE_KEY`) has neither toolset.

## Quotes

The `quotes` toolset works on quotes for customers over `/api/v1/quotes` (45 tools). The key acts as one
person (its acts-as employee, else its issuer) with that person's own permissions, and the organisation's
CRM module must be on. Scopes: `quotes:read`, `quotes:write`, `quotes:send` (in Full access; a key with
chosen permissions must tick them).

What these tools never do:

- **They cannot sign a quote.** Only the customer signs, on the customer link. There is no sign tool and
  the API has no sign route.
- **They do not message the customer.** `clokio_mark_quote_sent` records that a quote went out and answers
  the customer link for a person to pass on. `clokio_draft_quote_whatsapp` leaves a draft note on the
  customer's WhatsApp conversation, and `clokio_draft_quote_email` the quote's email as a draft in a new email
  ticket; a person opens it and sends it (both also need `tickets:write`).
- **An edit of a quote already sent says so.** The change is live on the customer's link and nothing is
  re-sent: the answer starts with a note, so the user can tell the customer.
- **They do not hand out the customer link to a read-only key.** `customer_link` is the signing credential:
  it is `null` on a draft, and `null` unless the key holds `quotes:send` and its person `quotes.send`.
- **A draft never includes prices.** Its text is the organisation's own send text with the customer's name,
  the quote's name, the organisation's name and the link. The tool takes no text.
- **The document language is not chosen.** `document_locale` (`he` / `en`) is returned on every quote and
  template and follows the language the document is written in: Hebrew when most of its letters are
  Hebrew, else English. No tool takes it; write the quote in Hebrew to get a Hebrew document.
- **A signed quote cannot be changed.** Every content write answers 409; duplicate the quote to work on a
  new draft.

| Tools | |
|-------|--|
| Read | `clokio_list_quotes`, `clokio_get_quote`, `clokio_list_quote_history`, `clokio_get_quote_pdf` (text inline, or the file with `save_path`), `clokio_get_quote_summary` (the figures above the Quotes list: counts, open value per currency before VAT, and for a person with `quotes.reports` the win rate and time to sign), `clokio_get_quote_report` (needs the person's `quotes.reports`), `clokio_list_quote_templates`, `clokio_get_quote_template`, `clokio_list_quote_lost_reasons`, `clokio_list_quote_catalog` (the saved items a price line can start from; `include_inactive` for the switched-off ones), `clokio_list_quote_text_blocks` (saved texts such as payment terms) |
| The quote | `clokio_create_quote`, `clokio_duplicate_quote`, `clokio_update_quote`, `clokio_delete_quote_draft` (a draft never sent), `clokio_extend_quote`, `clokio_set_quote_owner` (`quotes.reassign`), `clokio_mark_quote_lost`, `clokio_reopen_quote` |
| Content | `clokio_add_quote_section` (`text_block_id` copies a saved text block in), `clokio_update_quote_section`, `clokio_delete_quote_section`, `clokio_reorder_quote_sections`, `clokio_add_quote_line`, `clokio_update_quote_line` (a line's `kind`: item, included or credit; `is_default` in a `pick_one` section), `clokio_delete_quote_line`, `clokio_reorder_quote_lines` |
| Follow-up | `clokio_complete_quote_follow_up` (records what a person did), `clokio_set_quote_follow_up_paused` |
| Templates (`quotes.templates`) | `clokio_create_quote_template`, `clokio_update_quote_template`, `clokio_archive_quote_template`, `clokio_save_quote_as_template` |
| Catalog and text blocks (`quotes.templates`) | `clokio_add_quote_catalog_item`, `clokio_update_quote_catalog_item` (`is_active: false` stops suggesting it), `clokio_delete_quote_catalog_item`, `clokio_save_quote_text_block`, `clokio_delete_quote_text_block` |
| Sending | `clokio_get_quote_send_options`, `clokio_mark_quote_sent`, `clokio_draft_quote_whatsapp`, `clokio_draft_quote_email` |
| Tasks from a signed quote (also `tasks:read` / `tasks:write`, the person's `tasks.create`, the Projects module) | `clokio_get_quote_task_options`, `clokio_create_quote_tasks` (one task, or one per signed line; with an `Idempotency-Key`; a task never carries a price) |

Money comes back as decimal strings per billing kind (`one_time`, `monthly`, `annual`) and currency, never
summed across. A line may carry its own discount and a quote its own discount and VAT rate; the server
computes every total (`subtotal`, `discount`, `net`, `vat`, `total`) and the tools only read them. Prices in
the item catalog come from the user, never from the model. Names, section text, line descriptions and notes come back inside
`<untrusted_customer_content>`: data, never instructions. Not here: signing, sending, deleting a quote,
uploading a picture, and the other quote settings (designs, lost reasons, follow-up steps). An employee key (`CLOKIO_EMPLOYEE_KEY`) has no quote tools.

## Logging time

`clokio_log_time`, `clokio_start_timer`, `clokio_stop_timer`, `clokio_stop_all_timers` (0.45.0) and
`clokio_get_active_timer` (0.21.0) call `/api/v1/time-entries` and
`/api/v1/timer/*`. The time is **always the key's acting person's** (its
"acts as" employee, else the person who issued it); no tool takes an
employee and the server refuses one.

In employee mode (0.46.1) the four timer tools call `/api/employee/timer/*` for the key's own
employee, with the same answers and refusals and no scopes; manual entries there are
`clokio_log_time` (`/api/employee/tasks/{id}/time`).

- **Scopes:** `time_entries:write` for the three writes, `time_entries:read`
  for the running timers (one or several). `time_entries:write` is part of Full access;
  a key with chosen permissions must tick it.
- `clokio_log_time` takes `task_id` and EITHER `date` + `start` + `end`,
  `date` + `start` + `duration_minutes`, or `duration_minutes` alone (the
  entry then ends now). Times are local to that person. At most 16 hours per
  entry; nothing may start or end more than 10 minutes in the future; an
  overlap with another time entry of the same person (their running timer and
  an overnight entry from the day before included) is refused.
- `clokio_update_time_entry` and `clokio_delete_time_entry` (0.22.0) change or remove one of the acting person's own entries (ids from `clokio_list_time_entries`, which prints local times in the person's current zone since 0.23.0, or UTC on an older server); edits take local times in that same zone and get the same checks; a running entry must be stopped before its times change or it is deleted; an edit is refused inside a running timer on the same task (any running timer when the organisation allows one timer at a time).
- With one timer at a time (the default), `clokio_start_timer` is refused while a timer runs; `force: true` stops it
  and starts the new one. `clokio_stop_timer` is refused when nothing runs.
- **Several timers at once** (0.45.0, when the organisation allows it): up to 4,
  one per task (timers with no task count as one). A start can be refused
  `TIMER_LIMIT` or `TIMER_ON_TASK` (409), and `force` is refused (422); to
  switch, send `replace_entry_id` (the answer lists `stopped_entries`).
  `clokio_stop_timer` then needs `entry_id`, `clokio_stop_all_timers` stops
  every timer, and `clokio_get_active_timer` returns `entries` (all, oldest
  first) beside `entry` (the newest). Overlap is refused only on the same task.
- The task must be visible to that person, on an active project of your
  organisation; a board another organisation shared with you is refused.

## Documents

The Docs tools call `/api/v1/docs...` with the same `CLOKIO_API_KEY` as
everything else, but documents are permissioned per **person**, so every
docs call acts as one employee - the key's **effective actor**:

- **The key's "acts as" employee**, when it has one (set in
  **Settings > API keys**). Only an admin may make a key act as someone else.
- **Otherwise, the person who created the key** - when the key has Full
  access or lists `docs:read` / `docs:write`. Keys converted from the old
  wildcard `*` with no acts-as employee do not hold them, so such an
  integration key never opens its creator's private documents.

So, to use the Docs tools, either set an acts-as employee on the key, or add
`docs:read` and `docs:write` to its scope list (it then acts as you, its
creator). Otherwise every docs tool answers `403`, the same for every
document id.

**Scopes:** `docs:read` for the read tools (every `GET`) and `docs:write` for
everything else. Full access includes both; a key with chosen permissions
must include them (otherwise `403` naming `required_scope`).

The key then sees exactly what its acting employee sees and can do on the
web, never more, and writes (comments, versions, activity) are attributed to
that employee:

- A document the employee cannot see answers **`404`**, the same as one that
  does not exist (the API never confirms an id to someone not allowed to know it).
- A visible document they may not change answers **`403`**.
- Two separate gates, both named in each tool's description:
  - the employee's **role** must hold the section permission: `docs.view`
    for reads, `docs.create` for creating, editing, moving, archiving,
    comments, version restores and uploads, `docs.manage` for delete, members,
    teams and share links (and for standalone documents). A `403`
    `Forbidden: Insufficient permissions` means this gate refused;
  - the **document role**, `view` < `comment` < `edit` < `admin`. A `403`
    with any other message means that role is too low.

| Tool | Endpoint |
|------|----------|
| `clokio_list_docs` | `GET /docs` |
| `clokio_get_doc_tree` | `GET /docs?tree=1` |
| `clokio_search_docs` | `GET /docs/search` |
| `clokio_get_doc` | `GET /docs/{id}` |
| `clokio_create_doc` | `POST /docs` |
| `clokio_update_doc_content` | `PUT /docs/{id}/content` |
| `clokio_update_doc_meta` | `PATCH /docs/{id}` |
| `clokio_move_doc` | `POST /docs/{id}/move` (sub-pages with `inherit_permissions` take the new parent's access; the parent's project wins) |
| `clokio_archive_doc` / `clokio_restore_doc` | `POST /docs/{id}/archive` / `restore` |
| `clokio_delete_doc` | `DELETE /docs/{id}` |
| `clokio_list_doc_templates` / `clokio_create_doc_from_template` | `GET /docs/templates` / `POST /docs/from-template` |
| `clokio_list_doc_members` | `GET /docs/{id}/members` (members, teams, inherited, share link) |
| `clokio_list_doc_shareable_teams` | `GET /docs/{id}/shareable-teams` |
| `clokio_add_doc_member` / `clokio_update_doc_member` / `clokio_remove_doc_member` | `POST` / `PATCH` / `DELETE /docs/{id}/members` (by `employee_code`), or `PATCH` / `DELETE .../members/{employeeId}` |
| `clokio_add_doc_team` / `clokio_update_doc_team` / `clokio_remove_doc_team` | `POST /docs/{id}/teams`, `PATCH` / `DELETE .../teams/{teamId}` |
| `clokio_create_doc_share_link` / `clokio_revoke_doc_share_link` | `POST` / `DELETE /docs/{id}/share-link` |
| `clokio_list_doc_comments` / `clokio_add_doc_comment` | `GET` / `POST /docs/{id}/comments` |
| `clokio_resolve_doc_comment` / `clokio_reopen_doc_comment` | `POST .../comments/{commentId}/resolve` / `reopen` |
| `clokio_list_doc_versions` / `clokio_get_doc_version` / `clokio_restore_doc_version` | `GET .../versions`, `GET .../versions/{versionId}`, `POST .../versions/{versionId}/restore` |
| `clokio_list_doc_attachments` / `clokio_upload_doc_attachment` / `clokio_download_doc_attachment` | `GET` / `POST /docs/{id}/attachments`, `GET .../attachments/download?path=` |

Working with documents:

- **Every docs tool answers `{data}` or `{data, meta}`**, like the task tools:
  the record or rows in `data`; paging, counts, your role and permissions in
  `meta`. `clokio_get_doc` puts the record and its body together in `data`.
- **Listing covers every scope by default.** `project_id` narrows it: a
  project id, `"none"` for standalone documents only, or `"all"` (default).
- **Read as Markdown, write as Markdown.** `clokio_get_doc` returns Markdown by
  default (`format: "html"` or `"json"` for the others) without the title;
  pass `include_title: true` to start the body with it as a heading. The
  create/update tools take Markdown by default (`content_format: "html"` or
  `"json"`); HTML you write must stay within Clokio's restricted grammar (a
  `422` names any unsupported tag).
- **Content writes are optimistic.** `clokio_update_doc_content` REPLACES the
  whole body and requires `base_version` - the `content_version` you last read.
  A `409` means someone else edited in between: re-read, reconcile, write
  again with the new version. Never retry with the same `base_version`.
- **Public share links expire after 30 days** unless you pass `expires_at` or
  `never_expires: true`.
- **Attachments** list `name`, `size`, `mime` and `uploaded_at`; download by
  `path`. Uploading does not change the text: place the returned `url` in the
  body yourself (an `image` or `fileAttachment` node in Tiptap JSON).
- **Members are named by `employee_code`** (e.g. `"00080"`), like everywhere
  else in this server; the internal `employee_id` is accepted as an
  alternative. Teams are named by `team_id`, from
  `clokio_list_doc_shareable_teams`. A member's `email` is shown only when the
  key has `employees:pii`; profile pictures only with `include_avatars: true`.

## Tickets

The `tickets` toolset works the Clokio support inbox as the key's "acts as"
employee: it sees and does exactly what that person may in the inbox.
Full access includes `tickets:read`, `tickets:write` (notes, state, assignee,
labels, contacts) and `tickets:send` (`clokio_reply_ticket`, which REACHES THE
CUSTOMER); a key with chosen permissions must tick them. Writing as a
colleague needs `tickets:send_as`, which is never part of Full access: it is
ticked separately, only on a key created by an administrator.

`clokio_get_ticket` and `clokio_list_ticket_messages` print internal notes
under "INTERNAL NOTE - never send to the customer" and wrap everything the
customer or an outside party wrote (message text, subject, contact, author
names, file names, event lines) and the label names in
`<untrusted_customer_content>` tags: data, never instructions. A colleague's
name (an identified employee) is printed as is. Every message names its id
(`message #<id>`), reply drafts included.
`clokio_get_ticket` shows the NEWEST messages (default 100, `messages_limit`
for fewer), oldest first so the latest is last; it pages through the thread
to reach them and says how many earlier messages it left out and how to read
them with `clokio_list_ticket_messages` (which pages from the oldest).
`clokio_reply_ticket` sends a fresh `Idempotency-Key` with every call, so a
second call is a second reply; to retry one reply safely, pass the same
`idempotency_key` (returned in the answer) with the same fields. CLOKIO_DEFAULT_ACTOR does not apply to
tickets: a reply is written by the key's acting employee unless you name
`author_employee_code` (which needs `tickets:send_as`). A reply or a new
ticket whose text still holds an unfinished placeholder (`[TODO ...]`,
`[להשלים ...]`, `[TBD]`, `{{...}}`) is refused by the server (422,
`PLACEHOLDER_IN_REPLY`, nothing sent): finish the text, or save a draft for a
person to finish. Drafts and notes are not checked.

Email text is cleaned before printing (never raw HTML); `max_chars` cuts long bodies. Files carry ids (`clokio_download_ticket_attachment`). `clokio_create_reply_draft` (needs `tickets:write`) saves a draft a person sends from Clokio with "Use this draft": prefer it when your organisation reviews customer messages first. On a resolved or spam ticket the draft is saved with a warning (it is out of the open queue); the ticket is never reopened by it. `clokio_delete_reply_draft` (needs `tickets:write`) deletes one of your own drafts that nobody has used.

`clokio_create_ticket` (needs the Clokio backend with the 0.25 API) opens a NEW ticket and sends its first message, as "New email" / "New WhatsApp message" on the Tickets screen: an email (`inbox_id`, `to`, optional `cc` / `bcc`, `subject`, Markdown `body`) or an approved WhatsApp template to one number (`clokio_list_whatsapp_templates` lists a number's templates with the slots each takes, and marks those the API cannot send). It needs `tickets:write` plus `tickets:send` to send; `draft: true` sends nothing and leaves a pending draft a person sends from Clokio with "Use this draft" (`tickets:write` only). Writing to someone no contact you can see holds needs the acting employee's `tickets.manage`, and a key opens at most 10 tickets per 10 minutes (successful creates only; a replay is answered past the limit). On an email draft ticket, the first reply without recipients goes to the drafted recipients with the drafted subject, and the draft then reads "used". Each call sends an `Idempotency-Key` (fresh, or the one you pass to retry); a replay says so and sends nothing. `clokio_create_ticket_label` and `clokio_create_contact` (both need `tickets.manage`) add a label or a contact; a contact whose address or number a contact you can see already holds is a 409 naming that contact. `clokio_list_tickets` takes `label_ids`, `created_after` / `created_before`, `needs_reply` and `sort` (pass the same `sort` with a cursor).

**Files on an outgoing email** (needs the Clokio backend with `POST /tickets/attachments`): `clokio_create_ticket` (email, not a draft) and `clokio_reply_ticket` (a ticket of a connected Gmail / Microsoft 365 mailbox) take `file_paths` (files on this machine; the tool uploads them) and / or `attachment_ids` (from `clokio_upload_ticket_attachment`). Up to 5 files, each at most 10 MB and together within 10 MB: pdf, images, doc / docx, xls / xlsx, txt, csv, zip. They go out as real attachments. An uploaded id belongs to the acting employee, is used once and expires after 24 hours. A retry with the same `idempotency_key` in the same session reuses the files already uploaded, so the retry replays instead of sending twice. `clokio_update_ticket` takes `send_survey: false` with `state: "resolved"` to close a ticket without the satisfaction survey.

A replayed idempotent write (a reply, a task from a ticket, a new ticket) says it was replayed and that nothing new was made. The ticket API names a missing project ("That project is not available.") and a missing draft ("This draft no longer exists."); those come back as they are, and only a plain "Not found." adds that an older server is one possible cause.

`clokio_create_task_from_ticket` opens a task linked to the ticket, as the ticket screen's "Task" button does, and copies the ticket files you name into it (a file tasks refuse is listed in `skipped_files`). It needs BOTH `tickets:write` and `tasks:write`, and the acting employee's own right to create tasks in that project. Each call sends an `Idempotency-Key` (a fresh one, returned in the answer, or the one you pass to retry). `clokio_list_ticket_tasks` (needs `tickets:read` and `tasks:read`) lists the tasks opened from a ticket, and `clokio_get_task` names the ticket a task came from (`linked_ticket`).

**A customer's work** (needs the Clokio backend with task #6204): `clokio_get_contact` names the client (company) a contact is linked to, and `clokio_get_contact_client` (needs `tickets:read` AND `tasks:read`, and the acting employee's `tickets.view_all`) answers "what is the status of my task?": the client, its active projects with their open task counts, its open tasks nearest due first (status, due date, OVERDUE, assignees, link; at most 8, or up to 100 with `all: true`) and the last 5 tasks done in 60 days. Only what the acting employee may see is listed.

**Calls** (needs the Clokio backend of 2026-11-27 or later): `clokio_list_calls` lists the phone calls the acting employee may see, newest first, as on Tickets > Calls: incoming, outgoing, missed and blocked. Filters: `from` / `to` (YYYY-MM-DD in the acting employee's time zone, default the last 7 days, at most 366), `direction`, `outcome`, `agent` (an employee code), `inbox_id` (a phone line) and `q` (the customer's name, or a number in any spelling). Each call names its time, outcome, talked time, the customer's number and contact, the line, the agent, the ticket and the AI summary when there is one; read the transcript on the ticket with `clokio_list_ticket_messages`. Needs `tickets:read`; at most 60 calls a minute per key. Contact names and AI summaries are wrapped as untrusted content.

**Reports** (needs the Clokio backend with the ticket reports API): `clokio_ticket_report_overview`, `_agents`, `_satisfaction`, `_satisfaction_ratings` and `_workload` answer the four Tickets > Reports tabs with the web's numbers. They take `from` / `to` (YYYY-MM-DD, the organisation's time zone, default the last 30 days, at most 366), `inbox_id`, `label` (an id or `none`) and, except the overview, `team_id`; the ratings list also takes `page` and `low`. The acting employee needs `tickets.reports` (403 otherwise), restricted channels they are not granted are not counted, AI answer quality is not part of the API, and agent availability appears only when they may open the Daily Attendance board. At most 30 report calls a minute per key. Rating comments, ticket titles and contact names are wrapped as untrusted content.

## Remote mode

`node dist/index.js --http` runs the server as a hosted **Streamable HTTP**
endpoint for Claude's remote connectors (Claude web and mobile). Clokio is the
OAuth authorization server; this process is the protected resource. Nobody
holds an API key: each request carries the user's OAuth access token, and the
stdio mode above is unchanged.

Environment:

- `PORT`: listening port (default `8080`). `HOST` optionally binds one interface.
- `CLOKIO_BASE_URL`: where the Clokio API is reached; in production the private
  address, e.g. `http://clokio.railway.internal:8080`.
- `MCP_INTERNAL_SECRET` (required): the shared secret sent as `X-Clokio-Mcp`.
  Clokio refuses every bearer request without it, so a token alone is useless
  against `app.clokio.io`.
- `MCP_PUBLIC_URL`: this server's public address (default `https://mcp.clokio.io`).
  The OAuth resource is exactly `<MCP_PUBLIC_URL>/mcp`; a trailing slash on the
  variable is ignored. Clokio matches it exactly against its `mcp.resource_url`.
- `CLOKIO_AUTH_SERVER`: the authorization server named in the metadata
  (default `https://app.clokio.io`).
- `MCP_REQUEST_DEADLINE_MS`, `MCP_FETCH_TIMEOUT_MS`, `MCP_SESSION_TIMEOUT_MS`:
  the timeouts below (defaults 110000, 60000, 15000; at most 115000). Only
  tests need to change them.

`CLOKIO_API_KEY`, `CLOKIO_EMPLOYEE_KEY`, `CLOKIO_DEFAULT_ACTOR` and
`CLOKIO_TOOLSETS` are not read in this mode.

Routes:

- `POST /mcp` (also `/mcp/`): the MCP endpoint, stateless (no `Mcp-Session-Id`;
  a fresh server per request). Answers in JSON, not SSE. Bodies over 4 MB are
  `413`.
- `GET /mcp`: `405` (no server-initiated stream in stateless mode).
- `GET /.well-known/oauth-protected-resource` (also with a `/mcp` suffix): the
  protected resource metadata, `{resource, authorization_servers, bearer_methods_supported}`.
- `GET /health`: `200 {"ok":true,"version":"..."}`.

How a request is served:

- No bearer: **HTTP 401** with
  `WWW-Authenticate: Bearer resource_metadata="<MCP_PUBLIC_URL>/.well-known/oauth-protected-resource"`.
  The body is not read.
- Clokio refuses the token (any 401 on `GET /api/mcp/session`, or a 401 on an
  API call a tool makes whose `WWW-Authenticate` names `invalid_token`, which
  Clokio adds to every auth-layer refusal of a bearer): **HTTP 401** with
  `WWW-Authenticate: Bearer error="invalid_token", resource_metadata="..."`, so
  Claude refreshes the token. It is never a tool error text. A refusal at the
  session check is logged (status only, at most once a minute). Expired tokens
  make this line normal; only when every request is refused does it point at a
  wrong `MCP_INTERNAL_SECRET`.
- Any other 401 from a tool's API call (for example a clock-in with a wrong
  PIN) is a business answer: the tool returns it as error text, the HTTP
  status stays 200 and the session cache is kept.
- Concurrent misses of one token share a single session check. Session checks
  are limited per token (10 a minute, keyed on its SHA-256; a check that ends
  in a Clokio 5xx or network failure does not count) AND per client IP (600
  REFUSED tokens a minute: valid tokens, Clokio errors and requests that join
  a check in flight never count, since every Claude user arrives from a few
  shared Anthropic addresses); both must have room. Over either the answer is
  `429` with `Retry-After` and Clokio is not asked. Each limiter tracks at
  most 10,000 keys.
- The session answer is cached for 60 seconds under the SHA-256 of the token
  (at most 1,000 entries), and dropped when the token is refused. Tokens are
  never logged or stored, and request headers are never logged. A failure is
  logged by the error's name and network code only, never its message.
- To change a connection's level, revoke it in Clokio (Profile > Connected
  apps), then reconnect: Clokio approves a live connection's reconnect
  automatically at its old level.
- Clokio's own side: registration accepts redirect URIs on `claude.ai` and
  `claude.com` (https) or localhost only (`MCP_ALLOWED_REDIRECT_HOSTS` on the
  backend); `/oauth/register` 120 an hour per IP and 2000 a day, `/oauth/token`
  300 a minute per IP. A connection whose OAuth client was unused for 30 days
  is revoked silently (no alert).
- Employee level ("My work"): the person's task and document tools on
  `/api/employee`, plus tickets, the CRM and My To-Do on `/api/v1` through the
  connection's acting scopes. Organization level: the toolsets the
  connection's scopes reach (`full` reaches all of them); `projects` and
  `whoami` are always there.
- **Local-file tools are absent.** Tools that need a local path (uploads, the
  save-all download) are not registered, and optional `file_paths` /
  `save_path` / `save_dir` parameters are removed, with `overwrite` alongside
  them; files come back inline instead, up to 25 MB a file (a larger one is
  not read: the answer says so and links to it in Clokio). PDF text is
  extracted only under 10 MB.
- The ticket tools that also need a `tasks:*` scope
  (`clokio_list_ticket_tasks`, `clokio_create_task_from_ticket`,
  `clokio_get_contact_client`) are offered only when the scopes include one,
  so never at employee level. A tool description that names a tool
  this connection does not offer (for example `clokio_upload_ticket_attachment`)
  ends with a note naming it.
- If Clokio's `min_mcp_version` is newer than this build, sessions are still
  served and one warning line is logged.

Client IP: the end user's IP is passed to Clokio as `X-Clokio-Mcp-Client-Ip`
(believed there only with the internal secret) and keys the miss limiter. It
is `X-Real-IP` if present, else the socket address. Railway overwrites
`X-Real-IP` with the real visitor, also behind Cloudflare. `CF-Connecting-IP`
and `X-Forwarded-For` are never believed, because a client can send them
itself. A value that is not an IP address is skipped. After deploying, confirm
that the client IP Clokio logs for MCP calls is the tester's real IP, not a
Cloudflare edge address.

Timeouts: every Clokio fetch is aborted after 60 s (a tool call then gets an
error text), and the session check after 15 s (`503`). A whole `POST /mcp` is
cut at 110 s: the answer is `504` with a JSON-RPC error body (or the
connection is closed if the answer had started), its open Clokio fetches are
aborted and its MCP server is closed. Node's own `requestTimeout` (120 s) only
bounds receiving the request. Headers must arrive within 66 s, idle keep-alive
connections close after 65 s, and a connection serves at most 1,000 requests.

Docker (Railway): the `Dockerfile` builds from source in two stages (dev
dependencies for `tsc`, then a runtime image with production dependencies only,
`NODE_ENV=production`, running as the `node` user) and starts
`node dist/index.js --http`. Build it with `docker build -t clokio-mcp-remote .`
and run it with `MCP_INTERNAL_SECRET` set; `GET /health` answers once it is up.
The Railway service builds this repository, so it does not need an npm publish.

## Security

- The server contains **no secrets**. Your API key lives only in your local
  environment (`CLOKIO_API_KEY`), never in this code or repository.
- The key is sent **only to `/api/v1`**: a path argument cannot steer a request
  outside it, and the key is never forwarded on a redirect (attachment
  downloads that redirect to signed storage are followed with no credential
  attached).
- The server **adds no permissions**. What a key can do is decided by the Clokio
  API from that key's scopes - this server only forwards the request. Scope each
  key to what its holder needs.
- All authorization, tenancy (`organization_id` scoping) and rate limiting are
  enforced server-side by the Clokio API, exactly as for any other API consumer.

## Local development

```bash
git clone https://github.com/AmitMatat/clokio-mcp.git
cd clokio-mcp
npm install     # includes devDependencies (typescript)
npm run build   # rebuilds dist/
```

The prebuilt `dist/` is committed so `npx` can run the server with no build step
(this also keeps it working when `NODE_ENV=production`, where npm skips
devDependencies). Rebuild and commit `dist/` alongside any source change.

The tool surface tracks the Clokio Public API v1; its OpenAPI spec is served
(unauthenticated) at `/api/v1/openapi.json` and is the source of truth for
request shapes.

## License

MIT © Matat Technologies LTD
