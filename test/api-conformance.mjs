// Conformance test: every tool must call a path the API actually serves, with
// query parameters the API actually accepts.
//
// This exists because the first release shipped tools that could NEVER have
// worked, and nothing caught it:
//
//   - clokio_lookup_employee sent {name, email} to POST /employees/lookup,
//     which accepts only {pin}. Every call 422'd.
//   - clokio_get_balances called GET /balances. The route is /leaves/balances.
//   - clokio_list_time_entries sent start_date/end_date; the API wants
//     from/to, and REQUIRES them.
//   - clokio_list_tasks sent `assignee`; the parameter is
//     `assignee_employee_code`, and GET /tasks 422s on an unknown parameter.
//
// Every one of those was a description or a parameter name invented from
// plausibility rather than read from the contract. The OpenAPI spec is
// machine-readable and authoritative, so that guesswork is now a test failure
// instead of an integrator's afternoon.
//
// The spec is fetched from a live installation (CLOKIO_BASE_URL, default
// https://app.clokio.io) - it is served unauthenticated for exactly this kind
// of use. Run by hand:  node test/api-conformance.mjs

import { readFile } from 'node:fs/promises';

// Normally the LIVE spec, which is what integrators actually read. Point
// CLOKIO_SPEC_FILE at a local docs/api/openapi.json to check a tool change
// against a spec change before either is deployed.
const SPEC_FILE = process.env.CLOKIO_SPEC_FILE;
const BASE = (process.env.CLOKIO_BASE_URL || 'https://app.clokio.io').replace(/\/+$/, '');
const SPEC_URL = `${BASE}/api/v1/openapi.json`;

// Tools call request() with a path; these are the calls the tools make. Kept
// as data rather than scraped from source so that a rename shows up here as a
// deliberate edit. `path` is the spec path (with {placeholders}); `query` is
// every query key the tool can send.
const TOOL_CALLS = [
  // attendance.ts
  { tool: 'clokio_attendance_daily', method: 'get', path: '/attendance/daily', query: ['date', 'employee_code'] },
  { tool: 'clokio_attendance_range', method: 'get', path: '/attendance/range', query: ['date_from', 'date_to', 'employee_code'] },
  { tool: 'clokio_attendance_for_employee', method: 'get', path: '/attendance/employee/{employeeCode}', query: ['month', 'year'] },
  { tool: 'clokio_attendance_employee_day', method: 'get', path: '/attendance/employee/{employeeCode}/today', query: ['date'] },
  { tool: 'clokio_attendance_today_detailed', method: 'get', path: '/attendance/today/detailed', query: ['date'] },
  { tool: 'clokio_attendance_summary', method: 'get', path: '/attendance/summary', query: ['month', 'year'] },
  { tool: 'clokio_clock_in', method: 'post', path: '/attendance/clock-in', query: [] },
  { tool: 'clokio_clock_out', method: 'post', path: '/attendance/clock-out', query: [] },
  { tool: 'clokio_break_start', method: 'post', path: '/attendance/break-start', query: [] },
  { tool: 'clokio_break_end', method: 'post', path: '/attendance/break-end', query: [] },
  { tool: 'clokio_list_time_entries', method: 'get', path: '/time-entries', query: ['from', 'to', 'employee', 'project_id', 'per_page'] },
  // Logging time (backend #5775). `body` lists every body key the tool can
  // send; it is checked against the spec's curated requestBody when one exists.
  { tool: 'clokio_log_time', method: 'post', path: '/time-entries', query: [], body: ['task_id', 'date', 'start', 'end', 'duration_minutes', 'description'] },
  { tool: 'clokio_start_timer', method: 'post', path: '/timer/start', query: [], body: ['task_id', 'description', 'force', 'replace_entry_id'] },
  { tool: 'clokio_stop_timer', method: 'post', path: '/timer/stop', query: [], body: ['entry_id'] },
  { tool: 'clokio_stop_all_timers', method: 'post', path: '/timer/stop-all', query: [] },
  { tool: 'clokio_get_active_timer', method: 'get', path: '/timer/active', query: [] },
  { tool: 'clokio_update_time_entry', method: 'patch', path: '/time-entries/{id}', query: [], body: ['task_id', 'date', 'start', 'end', 'duration_minutes', 'description'] },
  { tool: 'clokio_delete_time_entry', method: 'delete', path: '/time-entries/{id}', query: [] },
  { tool: 'clokio_list_leaves', method: 'get', path: '/leaves', query: ['from', 'to', 'employee', 'status', 'per_page'] },
  // 0.23.0 L4: the year to count (task #5808).
  { tool: 'clokio_get_leave_balances', method: 'get', path: '/leaves/balances', query: ['employee', 'year'] },
  // 0.25.0 N3: the new name of the same call (the old one stays as an alias).
  { tool: 'clokio_get_leave_days_taken', method: 'get', path: '/leaves/balances', query: ['employee', 'year'] },

  // employees.ts
  { tool: 'clokio_list_employees', method: 'get', path: '/employees', query: ['search', 'email', 'status', 'department', 'per_page'] },
  { tool: 'clokio_lookup_employee_by_pin', method: 'post', path: '/employees/lookup', query: [] },
  { tool: 'clokio_get_employee_task_stats', method: 'get', path: '/employees/{employeeCode}/task-stats', query: ['stale_days', 'definitions'] },
  { tool: 'clokio_get_inbox', method: 'get', path: '/employees/{employeeCode}/inbox', query: ['since', 'field_changes_limit'] },
  // 0.23.0 #9e: with the tickets toolset, the acting employee's open tickets.
  { tool: 'clokio_get_inbox', method: 'get', path: '/me', query: [] },
  { tool: 'clokio_get_inbox', method: 'get', path: '/tickets', query: ['assignee', 'state', 'per_page'] },
  { tool: 'clokio_create_employee', method: 'post', path: '/employees', query: [] },
  { tool: 'clokio_set_employee_status', method: 'patch', path: '/employees/{employeeCode}/status', query: [] },

  // projects.ts
  { tool: 'clokio_list_projects', method: 'get', path: '/projects', query: ['search', 'status', 'per_page'] },
  { tool: 'clokio_get_project_statuses', method: 'get', path: '/projects/{projectId}/statuses', query: [] },
  { tool: 'clokio_get_project_custom_fields', method: 'get', path: '/projects/{projectId}/custom-fields', query: [] },
  // 0.27.0 (backend #5874 part 4): board configuration writes.
  { tool: 'clokio_create_project_custom_field', method: 'post', path: '/projects/{projectId}/custom-fields', query: [], body: ['name', 'type', 'options', 'is_required', 'actor_employee_code'] },
  { tool: 'clokio_update_project_custom_field', method: 'patch', path: '/projects/{projectId}/custom-fields/{fieldKey}', query: [], body: ['name', 'type', 'options', 'is_required', 'actor_employee_code'] },
  { tool: 'clokio_create_project_status', method: 'post', path: '/projects/{projectId}/statuses', query: [], body: ['name', 'color', 'position', 'actor_employee_code'] },
  { tool: 'clokio_update_project_status', method: 'patch', path: '/projects/{projectId}/statuses/{slug}', query: [], body: ['name', 'color', 'category', 'position', 'actor_employee_code'] },
  // 0.27.1 (backend #5874 QA round 1): deletes with the web's rules.
  { tool: 'clokio_delete_project_status', method: 'delete', path: '/projects/{projectId}/statuses/{slug}', query: [], body: ['move_to', 'actor_employee_code'] },
  { tool: 'clokio_delete_project_custom_field', method: 'delete', path: '/projects/{projectId}/custom-fields/{fieldKey}', query: [], body: ['confirm', 'actor_employee_code'] },
  { tool: 'clokio_get_project_contacts', method: 'get', path: '/projects/{projectId}/contacts', query: [] },
  { tool: 'clokio_get_client', method: 'get', path: '/clients/{clientId}', query: [] },
  { tool: 'clokio_add_client_contact', method: 'post', path: '/clients/{clientId}/contacts', query: [] },
  { tool: 'clokio_list_task_statuses', method: 'get', path: '/task-statuses', query: [] },
  { tool: 'clokio_list_task_labels', method: 'get', path: '/task-labels', query: [] },
  { tool: 'clokio_list_locations', method: 'get', path: '/locations', query: [] },
  { tool: 'clokio_list_webhooks', method: 'get', path: '/webhooks', query: ['active'] },
  { tool: 'clokio_whoami', method: 'get', path: '/me', query: [] },

  // tasks.ts
  {
    tool: 'clokio_list_tasks',
    method: 'get',
    path: '/tasks',
    query: [
      'project_id', 'status', 'priority', 'assignee_employee_code', 'label', 'search',
      'open', 'recurring', 'series_of', 'parent_task_id', 'created_before', 'created_after', 'due_before', 'due_after', 'updated_since',
      'include_comments', 'per_page', 'page', 'cursor', 'sort', 'compact',
      // 0.27.0 (backend #5874 part 3). custom_field is sent as custom_field[<key>]=<value>.
      'no_due_date', 'no_assignee', 'custom_field', 'search_in', 'updated_before',
      // 0.27.1 (backend #5874 QA round 1).
      'fields',
    ],
  },
  { tool: 'clokio_get_project_task_summary', method: 'get', path: '/projects/{projectId}/task-summary', query: ['include_closed', 'top_level', 'stale_days', 'group_by_custom_field'] },
  // 0.27.0 (backend #5874 part 4). `action` goes out as action[]=...
  { tool: 'clokio_list_project_activity', method: 'get', path: '/projects/{projectId}/activities', query: ['since', 'until', 'action', 'cursor', 'per_page'] },
  { tool: 'clokio_get_task', method: 'get', path: '/tasks/{id}', query: ['comments_limit'] },
  { tool: 'clokio_create_task', method: 'post', path: '/tasks', query: [] },
  // 0.26.0 (backend #5874): the spec now curates both bodies, so every key the
  // tool can send is checked against them.
  { tool: 'clokio_update_task', method: 'patch', path: '/tasks/{id}', query: [], body: ['title', 'description', 'if_updated_at', 'description_append', 'description_replace', 'priority', 'status', 'due_date', 'start_date', 'estimated_hours', 'project_id', 'actor_employee_code', 'is_recurring', 'recurrence_rule', 'recurrence_after_done', 'label_names', 'add_label_names', 'remove_label_names', 'custom_fields', 'parent_task_id', 'assignee_employee_codes', 'assignee_mode'] },
  { tool: 'clokio_delete_task', method: 'delete', path: '/tasks/{id}', query: [] },
  { tool: 'clokio_set_task_assignees', method: 'patch', path: '/tasks/{id}/assignees', query: [], body: ['employee_codes', 'mode', 'actor_employee_code'] },
  { tool: 'clokio_list_project_people', method: 'get', path: '/projects/{projectId}/people', query: [] },
  { tool: 'clokio_list_task_comments', method: 'get', path: '/tasks/{id}/comments', query: [] },
  { tool: 'clokio_add_task_comment', method: 'post', path: '/tasks/{id}/comments', query: [] },
  { tool: 'clokio_update_task_comment', method: 'patch', path: '/tasks/{id}/comments/{commentId}', query: [] },
  { tool: 'clokio_delete_task_comment', method: 'delete', path: '/tasks/{id}/comments/{commentId}', query: [] },
  { tool: 'clokio_list_task_description_versions', method: 'get', path: '/tasks/{id}/description-versions', query: [] },
  { tool: 'clokio_get_task_description_version', method: 'get', path: '/tasks/{id}/description-versions/{version}', query: [] },
  { tool: 'clokio_restore_task_description_version', method: 'post', path: '/tasks/{id}/description-versions/{version}/restore', query: [] },
  { tool: 'clokio_purge_task_description_versions', method: 'post', path: '/tasks/{id}/description-versions/purge', query: [] },
  { tool: 'clokio_set_project_aliases', method: 'put', path: '/projects/{projectId}/aliases', query: [] },
  { tool: 'clokio_list_task_attachments', method: 'get', path: '/tasks/{id}/attachments', query: [] },
  { tool: 'clokio_download_task_attachment', method: 'get', path: '/tasks/{id}/attachments/{attachmentId}', query: [] },
  { tool: 'clokio_download_task_media', method: 'get', path: '/tasks/{id}/media', query: ['path'] },
  // Bulk download first LISTS the task's attachments, then fetches each by id
  // (the same two endpoints the single list + download tools use). The list
  // endpoint is the one its own request() call hits; the per-file GETs go
  // through the already-covered download path.
  { tool: 'clokio_download_task_attachments', method: 'get', path: '/tasks/{id}/attachments', query: [] },
  { tool: 'clokio_upload_task_attachment', method: 'post', path: '/tasks/{id}/attachments', query: [] },
  { tool: 'clokio_upload_task_media', method: 'post', path: '/tasks/{id}/media', query: [] },
  { tool: 'clokio_get_task_activity', method: 'get', path: '/tasks/{id}/activity', query: ['from', 'to', 'per_page', 'page'] },
  { tool: 'clokio_list_task_dependencies', method: 'get', path: '/tasks/{id}/dependencies', query: [] },
  { tool: 'clokio_add_task_dependency', method: 'post', path: '/tasks/{id}/dependencies', query: [] },
  { tool: 'clokio_remove_task_dependency', method: 'delete', path: '/tasks/{id}/dependencies/{depId}', query: [] },
  { tool: 'clokio_set_task_custom_field', method: 'patch', path: '/tasks/{id}/custom-fields', query: [] },
  { tool: 'clokio_bulk_update_tasks', method: 'patch', path: '/tasks/bulk', query: [], body: ['ids', 'status', 'priority', 'due_date', 'estimated_hours', 'actor_employee_code', 'add_label_names', 'remove_label_names'] },
  // Backend task #5874 part 2: the same custom field values on many tasks.
  { tool: 'clokio_bulk_set_task_custom_field', method: 'patch', path: '/tasks/bulk/custom-fields', query: [], body: ['ids', 'custom_fields', 'actor_employee_code'] },

  // docs.ts - /api/v1/docs, acting as the key's effective actor. Tools that
  // pick a route by argument (member by code vs by id) list BOTH calls.
  // `awaits` names query parameters the 0.18.1 backend fixes add; until that
  // backend is deployed these checks FAIL, labelled "waits on backend". Drop
  // the `awaits` field once they pass.
  { tool: 'clokio_list_docs', method: 'get', path: '/docs', query: ['project_id', 'parent_id', 'q', 'archived', 'page', 'per_page'] },
  { tool: 'clokio_get_doc_tree', method: 'get', path: '/docs', query: ['tree', 'project_id', 'archived', 'page', 'per_page'] },
  { tool: 'clokio_search_docs', method: 'get', path: '/docs/search', query: ['q', 'project_id', 'limit'] },
  { tool: 'clokio_get_doc', method: 'get', path: '/docs/{id}', query: ['format', 'include_title'] },
  { tool: 'clokio_create_doc', method: 'post', path: '/docs', query: [] },
  { tool: 'clokio_update_doc_content', method: 'put', path: '/docs/{id}/content', query: [] },
  { tool: 'clokio_update_doc_meta', method: 'patch', path: '/docs/{id}', query: [] },
  { tool: 'clokio_move_doc', method: 'post', path: '/docs/{id}/move', query: [] },
  { tool: 'clokio_archive_doc', method: 'post', path: '/docs/{id}/archive', query: [] },
  { tool: 'clokio_restore_doc', method: 'post', path: '/docs/{id}/restore', query: [] },
  { tool: 'clokio_delete_doc', method: 'delete', path: '/docs/{id}', query: [] },
  { tool: 'clokio_list_doc_templates', method: 'get', path: '/docs/templates', query: [] },
  { tool: 'clokio_create_doc_from_template', method: 'post', path: '/docs/from-template', query: [] },
  { tool: 'clokio_list_doc_members', method: 'get', path: '/docs/{id}/members', query: ['include_avatars'] },
  { tool: 'clokio_list_doc_shareable_teams', method: 'get', path: '/docs/{id}/shareable-teams', query: [] },
  { tool: 'clokio_add_doc_member', method: 'post', path: '/docs/{id}/members', query: [] },
  { tool: 'clokio_update_doc_member', method: 'patch', path: '/docs/{id}/members', query: [] },
  { tool: 'clokio_update_doc_member', method: 'patch', path: '/docs/{id}/members/{employeeId}', query: [] },
  { tool: 'clokio_remove_doc_member', method: 'delete', path: '/docs/{id}/members', query: ['employee_code'] },
  { tool: 'clokio_remove_doc_member', method: 'delete', path: '/docs/{id}/members/{employeeId}', query: [] },
  { tool: 'clokio_add_doc_team', method: 'post', path: '/docs/{id}/teams', query: [] },
  { tool: 'clokio_update_doc_team', method: 'patch', path: '/docs/{id}/teams/{teamId}', query: [] },
  { tool: 'clokio_remove_doc_team', method: 'delete', path: '/docs/{id}/teams/{teamId}', query: [] },
  { tool: 'clokio_create_doc_share_link', method: 'post', path: '/docs/{id}/share-link', query: [] },
  { tool: 'clokio_revoke_doc_share_link', method: 'delete', path: '/docs/{id}/share-link', query: [] },
  { tool: 'clokio_list_doc_comments', method: 'get', path: '/docs/{id}/comments', query: ['filter', 'block_id'] },
  { tool: 'clokio_add_doc_comment', method: 'post', path: '/docs/{id}/comments', query: [] },
  { tool: 'clokio_resolve_doc_comment', method: 'post', path: '/docs/{id}/comments/{commentId}/resolve', query: [] },
  { tool: 'clokio_reopen_doc_comment', method: 'post', path: '/docs/{id}/comments/{commentId}/reopen', query: [] },
  { tool: 'clokio_list_doc_versions', method: 'get', path: '/docs/{id}/versions', query: [] },
  { tool: 'clokio_get_doc_version', method: 'get', path: '/docs/{id}/versions/{versionId}', query: ['format', 'include_title'] },
  { tool: 'clokio_restore_doc_version', method: 'post', path: '/docs/{id}/versions/{versionId}/restore', query: [] },
  { tool: 'clokio_list_doc_attachments', method: 'get', path: '/docs/{id}/attachments', query: [] },
  { tool: 'clokio_upload_doc_attachment', method: 'post', path: '/docs/{id}/attachments', query: [] },
  { tool: 'clokio_download_doc_attachment', method: 'get', path: '/docs/{id}/attachments/download', query: ['path'] },
  // tickets.ts
  // 0.25.0 #9: label_ids go out as repeated label_ids[] (applyQuery), the name the spec lists.
  { tool: 'clokio_list_tickets', method: 'get', path: '/tickets', query: ['state', 'inbox_id', 'assignee', 'label_id', 'label_ids[]', 'contact_id', 'updated_since', 'created_after', 'created_before', 'needs_reply', 'sort', 'q', 'per_page', 'cursor'] },
  // 0.25.0 #5: a new outbound ticket (sent or draft).
  { tool: 'clokio_create_ticket', method: 'post', path: '/tickets', query: [], body: ['channel', 'inbox_id', 'to', 'cc', 'bcc', 'subject', 'body', 'body_format', 'template', 'contact_id', 'assignee_employee_code', 'draft', 'attachment_ids'] },
  // 0.30.0: files for an outgoing email, uploaded ahead (multipart `file`).
  { tool: 'clokio_upload_ticket_attachment', method: 'post', path: '/tickets/attachments', query: [] },
  { tool: 'clokio_get_ticket', method: 'get', path: '/tickets/{id}', query: [] },
  { tool: 'clokio_get_ticket', method: 'get', path: '/tickets/{id}/messages', query: ['per_page'] },
  { tool: 'clokio_list_ticket_messages', method: 'get', path: '/tickets/{id}/messages', query: ['cursor', 'per_page'] },
  { tool: 'clokio_reply_ticket', method: 'post', path: '/tickets/{id}/replies', query: [] },
  { tool: 'clokio_add_ticket_note', method: 'post', path: '/tickets/{id}/notes', query: [] },
  // 0.23.0 #2c: the state is read first, for the resolved / spam warning.
  { tool: 'clokio_create_reply_draft', method: 'get', path: '/tickets/{id}', query: [] },
  { tool: 'clokio_create_reply_draft', method: 'post', path: '/tickets/{id}/drafts', query: [] },
  // 0.23.0 (task #5808, backend feature/mcp-5808-api): delete your own pending
  // draft, and the ticket-task link (both POST scopes: tickets:write + tasks:write).
  { tool: 'clokio_delete_reply_draft', method: 'delete', path: '/tickets/{id}/drafts/{messageId}', query: [] },
  // 0.33.0 (ticket #6567): edit a draft in place, move an email ticket to another mailbox.
  { tool: 'clokio_update_reply_draft', method: 'patch', path: '/tickets/{id}/drafts/{messageId}', query: [], body: ['html', 'subject', 'recipients'] },
  { tool: 'clokio_move_ticket', method: 'post', path: '/tickets/{id}/move', query: [], body: ['inbox_id'] },
  { tool: 'clokio_list_ticket_tasks', method: 'get', path: '/tickets/{id}/tasks', query: [] },
  { tool: 'clokio_create_task_from_ticket', method: 'post', path: '/tickets/{id}/tasks', query: [], body: ['project_id', 'title', 'description', 'priority', 'status', 'due_date', 'assignee_employee_codes', 'attachment_ids'] },
  { tool: 'clokio_download_ticket_attachment', method: 'get', path: '/tickets/{id}/attachments/{attachmentId}', query: [] },
  { tool: 'clokio_update_ticket', method: 'patch', path: '/tickets/{id}', query: [] },
  { tool: 'clokio_add_ticket_label', method: 'post', path: '/tickets/{id}/labels', query: [] },
  { tool: 'clokio_remove_ticket_label', method: 'delete', path: '/tickets/{id}/labels/{labelId}', query: [] },
  { tool: 'clokio_list_contacts', method: 'get', path: '/contacts', query: ['q', 'page'] },
  { tool: 'clokio_get_contact', method: 'get', path: '/contacts/{id}', query: [] },
  // 0.30.0 (task #6204): the contact's client, projects and tasks (tickets:read + tasks:read).
  { tool: 'clokio_get_contact_client', method: 'get', path: '/contacts/{id}/client', query: ['all'] },
  { tool: 'clokio_update_contact', method: 'patch', path: '/contacts/{id}', query: [] },
  { tool: 'clokio_create_contact', method: 'post', path: '/contacts', query: [], body: ['name', 'email', 'phone'] },
  { tool: 'clokio_list_inboxes', method: 'get', path: '/inboxes', query: [] },
  // 0.25.0: a number's approved templates, for clokio_create_ticket.
  { tool: 'clokio_list_whatsapp_templates', method: 'get', path: '/inboxes/{id}/whatsapp-templates', query: [] },
  { tool: 'clokio_list_ticket_labels', method: 'get', path: '/ticket-labels', query: [] },
  { tool: 'clokio_create_ticket_label', method: 'post', path: '/ticket-labels', query: [], body: ['name', 'color'] },
  { tool: 'clokio_list_saved_replies', method: 'get', path: '/saved-replies', query: ['inbox_id'] },
  // Ticket reports (backend #5807 phase 5).
  { tool: 'clokio_ticket_report_overview', method: 'get', path: '/reports/tickets/overview', query: ['from', 'to', 'inbox_id', 'label'] },
  { tool: 'clokio_ticket_report_agents', method: 'get', path: '/reports/tickets/agents', query: ['from', 'to', 'inbox_id', 'label', 'team_id'] },
  { tool: 'clokio_ticket_report_satisfaction', method: 'get', path: '/reports/tickets/satisfaction', query: ['from', 'to', 'inbox_id', 'label', 'team_id'] },
  { tool: 'clokio_ticket_report_satisfaction_ratings', method: 'get', path: '/reports/tickets/satisfaction/ratings', query: ['from', 'to', 'inbox_id', 'label', 'team_id', 'page', 'low'] },
  { tool: 'clokio_ticket_report_workload', method: 'get', path: '/reports/tickets/workload', query: ['from', 'to', 'inbox_id', 'label', 'team_id'] },
  { tool: 'clokio_list_calls', method: 'get', path: '/calls', query: ['from', 'to', 'direction', 'outcome', 'agent', 'inbox_id', 'q', 'per_page', 'cursor'] },
  // 0.34.0: invoices toolset (read only).
  { tool: 'clokio_list_invoices', method: 'get', path: '/invoices', query: ['client_id', 'number', 'from_month', 'to_month', 'status', 'min_total', 'per_page', 'page'] },
  { tool: 'clokio_get_invoice', method: 'get', path: '/invoices/{id}', query: ['include'] },
  { tool: 'clokio_get_task_billing', method: 'get', path: '/tasks/{id}/billing', query: [] },
  { tool: 'clokio_get_client_billing_summary', method: 'get', path: '/clients/{id}/billing-summary', query: ['from_month', 'to_month'] },
  // 0.36.0: billing month page + per_page.
  // 0.35.0: billing month filters and compact; include on get_invoice is a comma list.
  { tool: 'clokio_get_billing_month', method: 'get', path: '/invoices/month', query: ['month', 'client_ids', 'only_not_invoiced', 'exclude_dismissed', 'min_billable_hours', 'compact', 'per_page', 'page'] },
  { tool: 'clokio_get_client_unbilled', method: 'get', path: '/clients/{id}/unbilled', query: ['month', 'include'] },
  // 0.37.0: the crm toolset, leads (crm-leads.ts; backend /api/v1/crm/leads).
  { tool: 'clokio_list_leads', method: 'get', path: '/crm/leads', query: ['tab', 'status_id', 'channel', 'owner_employee_code', 'page'] },
  { tool: 'clokio_get_lead_options', method: 'get', path: '/crm/leads/options', query: [] },
  { tool: 'clokio_get_lead', method: 'get', path: '/crm/leads/{id}', query: [] },
  { tool: 'clokio_list_lead_history', method: 'get', path: '/crm/leads/{id}/history', query: ['cursor', 'limit'] },
  { tool: 'clokio_create_lead', method: 'post', path: '/crm/leads', query: [], body: ['name', 'phone', 'email', 'company_name', 'description', 'channel', 'owner_employee_code'] },
  { tool: 'clokio_take_lead', method: 'post', path: '/crm/leads/{id}/take', query: [], body: ['seen_owner_employee_code'] },
  { tool: 'clokio_assign_lead', method: 'post', path: '/crm/leads/{id}/assign', query: [], body: ['owner_employee_code'] },
  { tool: 'clokio_set_lead_status', method: 'post', path: '/crm/leads/{id}/status', query: [], body: ['status_id'] },
  { tool: 'clokio_close_lead', method: 'post', path: '/crm/leads/{id}/close', query: [], body: ['reason_id', 'note', 'recontact_on'] },
  { tool: 'clokio_reopen_lead', method: 'post', path: '/crm/leads/{id}/reopen', query: [], body: [] },
  { tool: 'clokio_convert_lead', method: 'post', path: '/crm/leads/{id}/convert', query: [], body: ['mode', 'client_id', 'company_name'] },
  { tool: 'clokio_update_lead', method: 'patch', path: '/crm/leads/{id}', query: [], body: ['company_name', 'description', 'channel', 'name', 'phone', 'email'] },
  { tool: 'clokio_delete_lead', method: 'delete', path: '/crm/leads/{id}', query: [] },
  // 0.37.0: CRM activities (crm-activities.ts; backend /api/v1/crm/activities).
  { tool: 'clokio_list_crm_activities', method: 'get', path: '/crm/activities', query: ['assignee', 'period', 'type_id', 'priority', 'page'] },
  { tool: 'clokio_get_crm_activity', method: 'get', path: '/crm/activities/{id}', query: [] },
  { tool: 'clokio_list_crm_activity_types', method: 'get', path: '/crm/activity-types', query: [] },
  { tool: 'clokio_create_crm_activity', method: 'post', path: '/crm/companies/{id}/activities', query: [], body: ['type_id', 'due_on', 'subject', 'notes', 'due_time', 'all_day', 'duration_minutes', 'contact_ids', 'participant_employee_codes', 'priority', 'location', 'video_url', 'outcome', 'assignee_employee_code', 'done'] },
  { tool: 'clokio_create_crm_activity', method: 'post', path: '/crm/contacts/{id}/activities', query: [], body: ['type_id', 'due_on', 'subject', 'notes', 'due_time', 'all_day', 'duration_minutes', 'contact_ids', 'participant_employee_codes', 'priority', 'location', 'video_url', 'outcome', 'assignee_employee_code', 'done'] },
  { tool: 'clokio_create_crm_activity', method: 'post', path: '/crm/leads/{id}/activities', query: [], body: ['type_id', 'due_on', 'subject', 'notes', 'due_time', 'all_day', 'duration_minutes', 'contact_ids', 'participant_employee_codes', 'priority', 'location', 'video_url', 'outcome', 'assignee_employee_code', 'done'] },
  { tool: 'clokio_update_crm_activity', method: 'patch', path: '/crm/activities/{id}', query: [], body: ['type_id', 'due_on', 'subject', 'notes', 'due_time', 'all_day', 'duration_minutes', 'contact_ids', 'participant_employee_codes', 'priority', 'location', 'video_url', 'outcome'] },
  { tool: 'clokio_complete_crm_activity', method: 'post', path: '/crm/activities/{id}/done', query: [], body: ['outcome'] },
  { tool: 'clokio_reopen_crm_activity', method: 'post', path: '/crm/activities/{id}/reopen', query: [], body: [] },
  { tool: 'clokio_reassign_crm_activity', method: 'post', path: '/crm/activities/{id}/assignee', query: [], body: ['assignee_employee_code'] },
  { tool: 'clokio_delete_crm_activity', method: 'delete', path: '/crm/activities/{id}', query: [] },
  { tool: 'clokio_get_crm_next_step', method: 'get', path: '/crm/companies/{id}/next-step', query: [] },
  { tool: 'clokio_get_crm_next_step', method: 'get', path: '/crm/contacts/{id}/next-step', query: [] },
  { tool: 'clokio_get_crm_next_step', method: 'get', path: '/crm/leads/{id}/next-step', query: [] },
  // 0.37.0: companies, CRM notes and CRM files (crm-customers.ts).
  { tool: 'clokio_list_companies', method: 'get', path: '/crm/companies', query: ['search', 'status', 'activity', 'sort', 'page'] },
  { tool: 'clokio_get_company', method: 'get', path: '/crm/companies/{id}', query: [] },
  { tool: 'clokio_create_company', method: 'post', path: '/crm/companies', query: [], body: ['name', 'address', 'color', 'website', 'company_number', 'custom_fields'] },
  { tool: 'clokio_update_company', method: 'patch', path: '/crm/companies/{id}', query: [], body: ['name', 'address', 'color', 'website', 'company_number', 'custom_fields', 'is_active'] },
  { tool: 'clokio_list_crm_notes', method: 'get', path: '/crm/companies/{id}/notes', query: ['cursor', 'limit'] },
  { tool: 'clokio_add_crm_note', method: 'post', path: '/crm/companies/{id}/notes', query: [], body: ['body_html'] },
  { tool: 'clokio_list_crm_files', method: 'get', path: '/crm/companies/{id}/files', query: ['cursor', 'limit'] },
  { tool: 'clokio_upload_crm_file', method: 'post', path: '/crm/companies/{id}/files', query: [] },
  { tool: 'clokio_list_crm_notes', method: 'get', path: '/crm/contacts/{id}/notes', query: ['cursor', 'limit'] },
  { tool: 'clokio_add_crm_note', method: 'post', path: '/crm/contacts/{id}/notes', query: [], body: ['body_html'] },
  { tool: 'clokio_list_crm_files', method: 'get', path: '/crm/contacts/{id}/files', query: ['cursor', 'limit'] },
  { tool: 'clokio_upload_crm_file', method: 'post', path: '/crm/contacts/{id}/files', query: [] },
  { tool: 'clokio_list_crm_notes', method: 'get', path: '/crm/leads/{id}/notes', query: ['cursor', 'limit'] },
  { tool: 'clokio_add_crm_note', method: 'post', path: '/crm/leads/{id}/notes', query: [], body: ['body_html'] },
  { tool: 'clokio_list_crm_files', method: 'get', path: '/crm/leads/{id}/files', query: ['cursor', 'limit'] },
  { tool: 'clokio_upload_crm_file', method: 'post', path: '/crm/leads/{id}/files', query: [] },
  { tool: 'clokio_update_crm_note', method: 'patch', path: '/crm/notes/{id}', query: [], body: ['body_html'] },
  { tool: 'clokio_download_crm_file', method: 'get', path: '/crm/files/{id}', query: [] },
  // 0.37.0: the key holder's own to-dos (todos.ts).
  { tool: 'clokio_list_todos', method: 'get', path: '/todos', query: ['completed'] },
  { tool: 'clokio_create_todo', method: 'post', path: '/todos', query: [], body: ['title', 'description', 'due_date', 'due_time', 'recurrence'] },
  { tool: 'clokio_update_todo', method: 'patch', path: '/todos/{id}', query: [], body: ['title', 'description', 'due_date', 'due_time', 'recurrence'] },
  { tool: 'clokio_complete_todo', method: 'post', path: '/todos/{id}/complete', query: [], body: [] },
  { tool: 'clokio_reopen_todo', method: 'post', path: '/todos/{id}/reopen', query: [], body: [] },
  { tool: 'clokio_delete_todo', method: 'delete', path: '/todos/{id}', query: [] },
  // 0.38.0: the forms toolset (forms.ts; backend /api/v1/forms and /projects/{projectId}/forms).
  { tool: 'clokio_list_forms', method: 'get', path: '/forms', query: ['archived'] },
  { tool: 'clokio_get_form', method: 'get', path: '/forms/{id}', query: [] },
  { tool: 'clokio_create_form', method: 'post', path: '/forms', query: [], body: ['name', 'kind', 'schema', 'description', 'email_subject', 'email_message', 'is_default_for_new_projects'] },
  { tool: 'clokio_update_form', method: 'put', path: '/forms/{id}', query: [], body: ['name', 'kind', 'schema', 'base_version', 'description', 'email_subject', 'email_message'] },
  { tool: 'clokio_duplicate_form', method: 'post', path: '/forms/{id}/duplicate', query: [], body: ['name'] },
  { tool: 'clokio_archive_form', method: 'delete', path: '/forms/{id}', query: [] },
  { tool: 'clokio_restore_form', method: 'post', path: '/forms/{id}/restore', query: [] },
  { tool: 'clokio_set_default_form', method: 'post', path: '/forms/{id}/default', query: [] },
  { tool: 'clokio_set_default_form', method: 'delete', path: '/forms/{id}/default', query: [] },
  { tool: 'clokio_list_project_forms', method: 'get', path: '/projects/{projectId}/forms', query: ['archived'] },
  { tool: 'clokio_get_project_form', method: 'get', path: '/forms/instances/{id}', query: [] },
  { tool: 'clokio_add_form_to_project', method: 'post', path: '/projects/{projectId}/forms', query: [], body: ['form_id', 'name', 'link_enabled'] },
  { tool: 'clokio_update_project_form', method: 'patch', path: '/forms/instances/{id}', query: [], body: ['name', 'link_enabled'] },
  { tool: 'clokio_regenerate_form_link', method: 'post', path: '/forms/instances/{id}/regenerate-link', query: [] },
  { tool: 'clokio_archive_project_form', method: 'delete', path: '/forms/instances/{id}', query: [] },
  { tool: 'clokio_restore_project_form', method: 'post', path: '/forms/instances/{id}/restore', query: [] },
  { tool: 'clokio_update_project_form_questions', method: 'put', path: '/forms/instances/{id}/schema', query: [], body: ['schema', 'base_version'] },
  { tool: 'clokio_get_form_actions', method: 'get', path: '/forms/instances/{id}/actions', query: [] },
  { tool: 'clokio_set_form_actions', method: 'put', path: '/forms/instances/{id}/actions', query: [], body: ['task', 'team_email'] },
  { tool: 'clokio_get_form_action_options', method: 'get', path: '/projects/{projectId}/forms/action-options', query: [] },
  { tool: 'clokio_retry_form_action', method: 'post', path: '/forms/instances/{id}/actions/{action}/retry', query: [] },
  { tool: 'clokio_list_form_submissions', method: 'get', path: '/forms/instances/{id}/submissions', query: ['page', 'per_page'] },
  { tool: 'clokio_download_form_file', method: 'get', path: '/forms/instances/{id}/files/{fileId}', query: [] },
];

let fails = 0;
const fail = (msg) => {
  fails++;
  console.log(`FAIL ${msg}`);
};

let spec;
let source;
if (SPEC_FILE) {
  spec = JSON.parse(await readFile(SPEC_FILE, 'utf8'));
  source = SPEC_FILE;
} else {
  const res = await fetch(SPEC_URL, { redirect: 'error' });
  if (!res.ok) {
    console.log(`Could not read the spec at ${SPEC_URL} (HTTP ${res.status}).`);
    process.exit(2);
  }
  spec = await res.json();
  source = SPEC_URL;
}

// Spec paths carry the /api/v1 prefix; tool paths are relative to it, because
// client.js adds the prefix itself.
const specPaths = new Map(
  Object.entries(spec.paths).map(([p, ops]) => [p.replace(/^\/api\/v1/, ''), ops])
);

console.log(`Spec: ${source} (${specPaths.size} paths)\n`);

for (const call of TOOL_CALLS) {
  const ops = specPaths.get(call.path);
  if (!ops) {
    fail(`${call.tool}: path ${call.path} is not in the API spec`);
    continue;
  }
  const op = ops[call.method];
  if (!op) {
    fail(`${call.tool}: the API serves ${call.path} but not ${call.method.toUpperCase()} on it`);
    continue;
  }

  const known = new Set((op.parameters ?? []).map((p) => p.name));
  const unknown = call.query.filter((q) => !known.has(q));
  if (unknown.length) {
    const waiting = unknown.filter((q) => (call.awaits ?? []).includes(q));
    fail(
      `${call.tool}: ${call.method.toUpperCase()} ${call.path} does not accept ` +
        `${unknown.join(', ')} (it accepts: ${[...known].join(', ') || 'no query parameters'})` +
        (waiting.length === unknown.length ? ' [waits on backend 0.18.1 fixes]' : '')
    );
    continue;
  }

  // A REQUIRED parameter the tool can never send is a tool that always 422s.
  const missingRequired = (op.parameters ?? [])
    .filter((p) => p.required && p.in === 'query')
    .map((p) => p.name)
    .filter((n) => !call.query.includes(n));
  if (missingRequired.length) {
    fail(`${call.tool}: cannot send REQUIRED parameter(s) ${missingRequired.join(', ')}`);
    continue;
  }

  // A body key the endpoint does not list is refused (422) by routes that
  // allow-list their bodies; check it against the curated schema.
  const props = op.requestBody?.content?.['application/json']?.schema?.properties;
  if (call.body && props) {
    const extra = call.body.filter((k) => !(k in props));
    if (extra.length) {
      fail(`${call.tool}: sends body field(s) ${extra.join(', ')} that ${call.path} does not accept`);
      continue;
    }
  }

  console.log(`PASS ${call.tool} -> ${call.method.toUpperCase()} ${call.path}`);
}

// Every tool the server registers must appear above, or a new tool could ship
// unchecked - which is exactly how the broken ones got out.
const registered = new Set();
for (const file of ['tasks', 'projects', 'employees', 'attendance', 'docs', 'tickets', 'invoices', 'crm-leads', 'crm-activities', 'crm-customers', 'todos', 'forms']) {
  const src = await readFile(new URL(`../src/tools/${file}.ts`, import.meta.url), 'utf8');
  for (const m of src.matchAll(/name:\s*'(clokio_[a-z_]+)'/g)) registered.add(m[1]);
}
const covered = new Set(TOOL_CALLS.map((c) => c.tool));
for (const name of registered) {
  if (!covered.has(name)) fail(`${name} is registered as a tool but has no conformance entry`);
}
for (const name of covered) {
  if (!registered.has(name)) fail(`${name} has a conformance entry but is not a registered tool`);
}

console.log(
  fails === 0
    ? `\nALL PASS (${covered.size} tools, ${TOOL_CALLS.length} calls checked against the live spec)`
    : `\n${fails} FAILED`
);
process.exit(fails === 0 ? 0 : 1);
