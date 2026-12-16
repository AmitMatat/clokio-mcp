#!/usr/bin/env node
/**
 * The `clokio-mcp` command. It checks the Node.js version BEFORE the server's code is loaded: on an older Node
 * the server's own imports fail while they are parsed, with an error that names a syntax and not the cause
 * (task #8799, Node 14). So this file imports nothing at the top and uses only syntax that old versions read.
 */
var major = Number(String(process.versions.node).split('.')[0]);
if (!(major >= 18)) {
    process.stderr.write('clokio-mcp requires Node.js 18 or newer. This computer runs Node.js ' + process.versions.node + '.\n' +
        'Install a current Node.js (https://nodejs.org) and start it again.\n');
    process.exit(1);
}
import('./index.js').catch(function (e) {
    process.stderr.write('clokio-mcp failed to start: ' + (e && e.message ? e.message : String(e)) + '\n');
    process.exit(1);
});
export {};
