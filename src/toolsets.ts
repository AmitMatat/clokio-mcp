/**
 * The tool groups ("toolsets") and which of them a session registers.
 *
 * Shared by the stdio entry point (CLOKIO_TOOLSETS picks them) and the HTTP
 * mode (the connection's level and scopes pick them), so both register the
 * same tools through the same calls and neither keeps a list of tool names.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ClokioConfig } from './client.js';
import { registerTaskTools } from './tools/tasks.js';
import { registerProjectTools } from './tools/projects.js';
import { registerInvoiceTools } from './tools/invoices.js';
import { registerEmployeeTools } from './tools/employees.js';
import { registerAttendanceTools, registerTimerTools } from './tools/attendance.js';
import { registerDocTools } from './tools/docs.js';
import { registerEmployeeIdentityTools, registerEmployeeModeTools } from './tools/employee.js';
import { registerTicketTools } from './tools/tickets.js';
import { registerCrmLeadTools } from './tools/crm-leads.js';
import { registerCrmActivityTools } from './tools/crm-activities.js';
import { registerCrmCustomerTools } from './tools/crm-customers.js';
import { registerTodoTools } from './tools/todos.js';
import { registerFormTools } from './tools/forms.js';
import { registerHourBankTools } from './tools/hour-bank.js';
import { registerQuoteTools } from './tools/quotes.js';
import { withdrawTools } from './tools/helpers.js';

/**
 * The optional tool groups a session can turn OFF.
 *
 * tools/list is ~8k tokens with everything registered, and a task-focused
 * session never touches the 14 attendance/leave/time tools or the 5 employee
 * ones. Setting e.g. CLOKIO_TOOLSETS=tasks drops them, cutting the per-session
 * cost.
 *
 * `projects` is NOT selectable: it holds whoami and the reference lookups
 * (task statuses, labels, projects, locations) that the task tools depend on
 * to resolve names to ids, so it is always registered. Naming a toolset that
 * does not exist is refused at startup rather than silently ignored.
 */
export const OPTIONAL_TOOLSETS = ['tasks', 'employees', 'attendance', 'docs', 'tickets', 'invoices', 'crm', 'todos', 'forms', 'hour_bank', 'quotes'] as const;
export type Toolset = (typeof OPTIONAL_TOOLSETS)[number];

export function selectedToolsets(raw: string | undefined = process.env.CLOKIO_TOOLSETS): Set<Toolset> {
  raw = raw?.trim();
  if (!raw) {
    // Default: everything.
    return new Set(OPTIONAL_TOOLSETS);
  }

  const requested = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const unknown = requested.filter((s) => !(OPTIONAL_TOOLSETS as readonly string[]).includes(s));
  if (unknown.length) {
    throw new Error(
      `CLOKIO_TOOLSETS names unknown toolset(s): ${unknown.join(', ')}. ` +
        `Valid values are: ${OPTIONAL_TOOLSETS.join(', ')} (projects is always on).`
    );
  }

  return new Set(requested as Toolset[]);
}

export const EMPLOYEE_TOOLSETS = ['tasks', 'docs'] as const;

/**
 * Employee mode: the personal X-Employee-Key surface. Only tasks and docs
 * exist there, so CLOKIO_TOOLSETS may name those two and nothing else.
 */
export function selectedEmployeeToolsets(raw: string | undefined = process.env.CLOKIO_TOOLSETS): Set<Toolset> {
  raw = raw?.trim();
  if (!raw) return new Set(EMPLOYEE_TOOLSETS);
  // Its own check, never the admin one: that error lists the admin toolsets
  // and says "projects is always on", neither of which is true here.
  const requested = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const unsupported = requested.filter((t) => !(EMPLOYEE_TOOLSETS as readonly string[]).includes(t));
  if (unsupported.length) {
    throw new Error(
      `CLOKIO_TOOLSETS names toolset(s) the employee surface does not have: ${unsupported.join(', ')}. ` +
        `With CLOKIO_EMPLOYEE_KEY the choices are: ${EMPLOYEE_TOOLSETS.join(', ')} (clokio_whoami and clokio_list_projects are always on).`
    );
  }
  return new Set(requested as Toolset[]);
}

/**
 * The scope RESOURCES (the part before the first ':') that reach a toolset,
 * beyond the toolset's own name. Only the attendance toolset carries tools
 * behind scopes named otherwise: time entries and the timer
 * (time_entries:*) and leaves (leaves:read).
 */
const EXTRA_SCOPE_RESOURCES: Partial<Record<Toolset, readonly string[]>> = {
  attendance: ['time_entries', 'leaves'],
};

/**
 * The toolsets a list of Public API scopes reaches: a toolset is reached when
 * any scope's resource is its name (tasks:read -> tasks) or one of its
 * EXTRA_SCOPE_RESOURCES. "full" (every scope) reaches every toolset. The API
 * still judges each call against the key's real scopes; this only keeps tools
 * that could never succeed out of tools/list.
 */
export function toolsetsForScopes(scopes: readonly string[], among: readonly Toolset[] = OPTIONAL_TOOLSETS): Set<Toolset> {
  if (scopes.includes('full')) return new Set(among);
  const resources = new Set(scopes.map((s) => s.split(':')[0]));
  return new Set(among.filter((t) => resources.has(t) || (EXTRA_SCOPE_RESOURCES[t] ?? []).some((r) => resources.has(r))));
}

/**
 * The organisation-wide (/api/v1) tools: `projects` always, then each
 * selected toolset.
 */
export function registerAdminToolsets(server: McpServer, config: ClokioConfig, toolsets: Set<Toolset>): void {
  registerProjectTools(server, config);

  if (toolsets.has('tasks')) registerTaskTools(server, config);
  if (toolsets.has('employees')) registerEmployeeTools(server, config, { tickets: toolsets.has('tickets') });
  if (toolsets.has('attendance')) registerAttendanceTools(server, config);
  if (toolsets.has('docs')) registerDocTools(server, config);
  if (toolsets.has('tickets')) registerTicketTools(server, config);
  if (toolsets.has('invoices')) registerInvoiceTools(server, config);
  // The CRM (/api/v1/crm): admin key only, so EMPLOYEE_TOOLSETS does not name it.
  registerV1ActingToolsets(server, config, toolsets);

  // Client forms (/api/v1/forms...): templates, forms on a project, actions, submissions. Acts as a person; never sends to a customer. Not in EMPLOYEE_TOOLSETS.
  if (toolsets.has('forms')) registerFormTools(server, config);
  // A project's hour bank (/api/v1/projects/{id}/hour-bank). Acts as a person. Not in EMPLOYEE_TOOLSETS.
  if (toolsets.has('hour_bank')) registerHourBankTools(server, config);
  // Quotes (/api/v1/quotes). Acts as a person, needs the CRM module. No tool signs a quote or sends the customer a message. Not in EMPLOYEE_TOOLSETS,
  // and not in EMPLOYEE_LEVEL_V1_TOOLSETS: an employee-level remote connection's acting scopes do not include quotes:*.
  if (toolsets.has('quotes')) registerQuoteTools(server, config);
}

/**
 * The CRM and My To-Do toolsets, which live on /api/v1 and act as a person.
 * `config` must route to /api/v1 (mode admin).
 */
function registerV1ActingToolsets(server: McpServer, config: ClokioConfig, toolsets: Set<Toolset>): void {
  if (toolsets.has('crm')) {
    registerCrmLeadTools(server, config);
    registerCrmActivityTools(server, config);
    registerCrmCustomerTools(server, config);
  }
  // My To-Do (/api/v1/todos): the key holder's own list. Served only to a key acting as its own issuer (403 otherwise); no CRM module gate. Not in EMPLOYEE_TOOLSETS.
  if (toolsets.has('todos')) registerTodoTools(server, config);
}

/** The personal /api/employee tools: identity always, then tasks and docs as selected. */
export function registerEmployeeToolsets(server: McpServer, config: ClokioConfig, toolsets: Set<Toolset>): void {
  registerEmployeeIdentityTools(server, config);
  if (toolsets.has('tasks')) {
    registerEmployeeModeTools(server, config);
    // The person's own timer (start, stop, stop all, active), on
    // /api/employee since the backend's 2026-12-08 change (0.46.1).
    registerTimerTools(server, config, { employee: true });
  }
  if (toolsets.has('docs')) registerDocTools(server, config);
}

/**
 * The toolsets an employee-level remote connection adds on /api/v1 beside
 * its /api/employee tools: tickets, the CRM and My To-Do, through the
 * connection's acting key (its "acting scopes").
 */
export const EMPLOYEE_LEVEL_V1_TOOLSETS = ['tickets', 'crm', 'todos'] as const satisfies readonly Toolset[];

/**
 * Ticket tools whose endpoints ALSO need a tasks:* scope (tasks:read or
 * tasks:write beside the tickets scope): the ticket's tasks, a task opened
 * from a ticket, and the contact's client with its tasks. The tickets toolset
 * is reached by tickets:* alone, so without this list these would be offered
 * to a connection whose every call of them is a 403. An employee-level
 * connection never has them: its acting scopes never include tasks:*. A
 * small explicit list, because the scope a tool needs is written only in its
 * description, not in anything the code could read.
 */
export const TICKET_TOOLS_NEEDING_TASK_SCOPES = [
  'clokio_list_ticket_tasks',
  'clokio_create_task_from_ticket',
  'clokio_get_contact_client',
] as const;

/**
 * Remote connector: withdraw TICKET_TOOLS_NEEDING_TASK_SCOPES when the
 * connection's scopes reach no tasks:* scope ("full" reaches them).
 */
export function withdrawTicketToolsWithoutTaskScopes(server: McpServer, scopes: readonly string[]): void {
  if (toolsetsForScopes(scopes, ['tasks']).has('tasks')) return;
  withdrawTools(server, TICKET_TOOLS_NEEDING_TASK_SCOPES);
}

/**
 * An employee-level remote connection: the person's own surface (tasks and
 * docs on /api/employee, through `employeeConfig`) plus, on /api/v1 through
 * `v1Config`, the acting toolsets its scopes reach.
 */
export function registerEmployeeLevelToolsets(
  server: McpServer,
  employeeConfig: ClokioConfig,
  v1Config: ClokioConfig,
  scopes: readonly string[]
): Set<Toolset> {
  const v1 = toolsetsForScopes(scopes, EMPLOYEE_LEVEL_V1_TOOLSETS);
  registerEmployeeToolsets(server, employeeConfig, new Set(EMPLOYEE_TOOLSETS));
  if (v1.has('tickets')) registerTicketTools(server, v1Config);
  registerV1ActingToolsets(server, v1Config, v1);
  return new Set([...EMPLOYEE_TOOLSETS, ...v1]);
}
