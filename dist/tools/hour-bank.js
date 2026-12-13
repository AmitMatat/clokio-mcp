import { z } from 'zod';
import { downloadHourBankReport } from '../attachments.js';
import { request, seg } from '../client.js';
import { calendarDate, registerTool } from './helpers.js';
/**
 * The hour bank of a project (0.48.0, backend task #8077): its prepaid
 * packages of hours, the time entries behind one, the client's report, and
 * adding or editing a package, over /projects/{id}/hour-bank. The server
 * counts; nothing is computed here. A package is deleted on the web only.
 */
const COUNTING = 'An entry counts in the package its DATE falls in, and only finished, billable timer entries count in used. ' +
    'carried_in is the overage carried from the package before; overage is used + carried_in beyond hours; left is what remains. ' +
    'overage_decision: forgive (waived), carry (moved into the next package) or null; undecided true is a closed package that is over with no decision. ' +
    'Numbers are computed on every read: editing an old entry, or making it non-billable, changes them, forgiven hours included. ';
const READS = 'Hours only, never money. Acts as the key\'s person, who must see the project\'s Hour bank tab (reports.team); a project with another budget type answers "This project has no hour bank.". ';
const NEEDS_READ = 'Needs hour_bank:read.';
const NEEDS_WRITE = 'The person must be able to manage the project. Needs hour_bank:write.';
const projectId = z.number().int().positive().describe('The project id (clokio_list_projects)');
const packageId = z.number().int().positive().describe('The package id from clokio_get_hour_bank (id, not seq: "Package #2" is seq 2)');
const tag = z.string().min(1).max(50);
const hours = z.number().positive().max(99999.99);
const quoteUrl = z.string().url().max(2048).nullable().optional().describe('A link to the quote; internal, never in the client\'s report');
const note = z.string().max(1000).nullable().optional().describe('Internal note, never in the client\'s report');
const overageNote = z.string().max(500).nullable().optional().describe('Why that decision; internal');
export function registerHourBankTools(server, config) {
    registerTool(server, config, {
        name: 'clokio_get_hour_bank',
        description: 'A project\'s hour bank: totals {purchased, used, forgiven, undecided} and every prepaid package, newest first (active true is the current one; ends_on null). ' +
            COUNTING + READS + NEEDS_READ,
        schema: { project_id: projectId },
        handler: (args, cfg) => request(cfg, `/projects/${seg(args.project_id)}/hour-bank`),
    });
    registerTool(server, config, {
        name: 'clokio_list_hour_bank_entries',
        description: 'The time entries behind one hour bank package, newest first: date, person, task, description, tags, hours and counted (false: a non-billable entry, which the package does not count). ' +
            'tag keeps only entries with that whole tag, in any letter case (e.g. "meeting"). meta.next_page is the next page, null on the last. ' +
            'For time across projects, or by person, use clokio_list_time_entries. ' +
            READS + 'The person also needs detailed reports (reports.detailed). ' + NEEDS_READ,
        schema: {
            project_id: projectId,
            package_id: packageId,
            tag: tag.optional(),
            per_page: z.number().int().min(1).max(100).optional().describe('1-100, default 50'),
            page: z.number().int().min(1).optional(),
        },
        handler: (args, cfg) => request(cfg, `/projects/${seg(args.project_id)}/hour-bank/packages/${seg(args.package_id)}/entries`, {
            query: { tag: args.tag, per_page: args.per_page, page: args.page },
        }),
    });
    registerTool(server, config, {
        name: 'clokio_get_hour_bank_report',
        description: 'The hour bank report meant for the client: per package the hours bought, used and left, the work by task and, with tag, the entries that carry it in a section of their own (tagged). ' +
            'Answers the figures; with save_path it writes the English PDF there instead (refused if the file exists unless overwrite). ' +
            'Only counted (billable) hours; notes, decision notes and quote links are never in it. Nothing is sent to the client. ' +
            READS + 'The person also needs detailed reports (reports.detailed). ' + NEEDS_READ,
        schema: {
            project_id: projectId,
            package_id: packageId.optional().describe('One package (its id, from clokio_get_hour_bank); omit for all of them'),
            tag: tag.optional().describe('List the entries with this tag apart from the work, e.g. "meeting"'),
            names: z.boolean().optional().describe('true: name the people who did the work (default false)'),
            save_path: z.string().optional().describe('Write the PDF here; parent folders are created'),
            overwrite: z.boolean().optional(),
        },
        handler: (args, cfg) => {
            const query = { package_id: args.package_id, tag: args.tag, names: args.names ? 1 : undefined };
            return args.save_path
                ? downloadHourBankReport(cfg, args.project_id, query, { savePath: args.save_path, overwrite: args.overwrite })
                : request(cfg, `/projects/${seg(args.project_id)}/hour-bank/report`, { query: { format: 'json', ...query } });
        },
    });
    registerTool(server, config, {
        name: 'clokio_add_hour_package',
        mutates: true,
        description: 'Add a prepaid package to a project\'s hour bank. The active package closes the day before starts_on. ' +
            'When the package being closed is over its hours, overage_decision is required: without it the answer is a 422 that says by how many hours. ' +
            'That is a commercial decision: ask the user, never choose forgive or carry yourself. ' +
            'Two packages cannot start on the same day, so repeating a call never adds a second one (422). Answers {package, totals}. ' +
            'A package cannot be deleted here (the web only). ' + NEEDS_WRITE,
        schema: {
            project_id: projectId,
            hours: hours.describe('The hours bought'),
            starts_on: calendarDate('starts_on').optional().describe('YYYY-MM-DD, after the previous package\'s start and not in the future; default today'),
            quote_url: quoteUrl,
            note,
            overage_decision: z.enum(['forgive', 'carry']).optional().describe('For the package being CLOSED: forgive waives its overage, carry moves it into the new package. Not stored (nor is overage_note) when it is not over'),
            overage_note: overageNote,
        },
        handler: (args, cfg) => {
            const { project_id, ...body } = args;
            return request(cfg, `/projects/${seg(project_id)}/hour-bank/packages`, { method: 'POST', body });
        },
    });
    registerTool(server, config, {
        name: 'clokio_update_hour_package',
        mutates: true,
        description: 'Edit a package of a project\'s hour bank; send only what changes. overage_decision (null clears it) and overage_note belong to a CLOSED package and say what happens to ITS overage; a note with no decision is a 422. ' +
            'Changing hours or starts_on moves hours between packages; an edit that leaves a closed package over with no decision is a 422 naming it: ask the user, never choose forgive or carry yourself. ' +
            'Answers {package, totals}. ' + NEEDS_WRITE,
        schema: {
            project_id: projectId,
            package_id: packageId,
            hours: hours.optional(),
            starts_on: calendarDate('starts_on').optional(),
            quote_url: quoteUrl,
            note,
            overage_decision: z.enum(['forgive', 'carry']).nullable().optional(),
            overage_note: overageNote,
        },
        handler: (args, cfg) => {
            const { project_id, package_id, ...rest } = args;
            const body = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
            if (Object.keys(body).length === 0)
                throw new Error('Give at least one field to change.');
            return request(cfg, `/projects/${seg(project_id)}/hour-bank/packages/${seg(package_id)}`, { method: 'PATCH', body });
        },
    });
}
