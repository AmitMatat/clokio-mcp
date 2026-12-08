#!/usr/bin/env node
/**
 * clokio-mcp - an MCP server for the Clokio Public API.
 *
 * Exposes tasks, projects/clients, employees, attendance, documents, support
 * tickets, invoices, the CRM, your own to-dos and client forms as MCP tools over stdio. Auth is the per-user CLOKIO_API_KEY (an X-API-Key
 * credential); the key carries its own scopes, so this server never
 * re-implements authorization. Documents additionally need a key that "acts
 * as" an employee - the API decides that, not this server.
 *
 * Run: CLOKIO_API_KEY=clk_... node dist/index.js
 * Or register with: claude mcp add clokio -- npx -y clokio-mcp
 * (set CLOKIO_API_KEY, and optionally CLOKIO_BASE_URL, in the MCP env).
 *
 * Remote: node dist/index.js --http serves Claude's hosted connectors over
 * Streamable HTTP with per-request OAuth bearer tokens (see http.ts and the
 * README's "Remote mode").
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ClokioApiError, loadConfig, request } from './client.js';
import { VERSION } from './version.js';
import { OPTIONAL_TOOLSETS, registerAdminToolsets, registerEmployeeToolsets, selectedEmployeeToolsets, selectedToolsets, } from './toolsets.js';
/** How long the startup /me check may take before the server says so and stops. */
const STARTUP_TIMEOUT_MS = 15_000;
async function main() {
    // The hosted remote connector (Streamable HTTP, OAuth bearer per request).
    // It reads its own env and never a CLOKIO_API_KEY; stdio below is unchanged.
    if (process.argv.includes('--http')) {
        // Loaded only here: a stdio start never loads the HTTP server or the
        // SDK's Streamable HTTP transport (which needs @modelcontextprotocol/sdk
        // 1.25.0 or newer).
        const { loadHttpEnv, startHttpServer } = await import('./http.js');
        await startHttpServer(loadHttpEnv());
        return;
    }
    const config = loadConfig();
    const server = new McpServer({
        name: 'clokio-mcp',
        version: VERSION,
    });
    if (config.mode === 'employee') {
        // Fail at startup, not on the first write: a revoked or expired key is
        // 401 here, and the person the key acts as is announced so a session
        // never has to guess whose name its writes will carry.
        const employeeToolsets = selectedEmployeeToolsets();
        let me = {};
        try {
            me = (await request(config, '/me', { timeoutMs: STARTUP_TIMEOUT_MS }));
        }
        catch (e) {
            // Only a 401/403 means the KEY is bad. A network failure, a timeout, a
            // 5xx during a deploy, a 429 or a server without /me (404) must not send
            // the person to rotate a key that works (review of PR #2).
            const status = e instanceof ClokioApiError ? e.status : 0;
            if (status === 401 || status === 403) {
                throw new Error(`CLOKIO_EMPLOYEE_KEY was refused by ${config.baseUrl} (${e.message}). The key may be revoked or expired - ` +
                    'issue a new one at Profile -> API keys.');
            }
            throw new Error(`Could not check CLOKIO_EMPLOYEE_KEY with ${config.baseUrl}: ${e.message}` +
                (status === 404 ? ' (this Clokio server has no /api/employee/me yet: it needs a newer Clokio).' : '') +
                ' The key itself was not refused; try again once Clokio answers.');
        }
        registerEmployeeToolsets(server, config, employeeToolsets);
        await server.connect(new StdioServerTransport());
        process.stderr.write(`clokio-mcp ${VERSION} connected in employee mode, acting as ${me.name ?? '?'} (${me.employee_code ?? '?'}) ` +
            `(base: ${config.baseUrl}, toolsets: ${[...employeeToolsets].join(', ')})\n`);
        return;
    }
    const toolsets = selectedToolsets();
    registerAdminToolsets(server, config, toolsets);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    // stderr is safe for logs on stdio transport (stdout carries the protocol).
    const active = ['projects', ...OPTIONAL_TOOLSETS.filter((t) => toolsets.has(t))].join(', ');
    process.stderr.write(`clokio-mcp ${VERSION} connected (base: ${config.baseUrl}, toolsets: ${active})\n`);
}
main().catch((e) => {
    process.stderr.write(`clokio-mcp failed to start: ${e.message}\n`);
    process.exit(1);
});
