// Registered with `node --import ./test/support/load-spy.mjs`: every module
// URL the process resolves is appended to the file named by LOAD_SPY_FILE.
import { register } from 'node:module';
register('./load-spy-hooks.mjs', import.meta.url);
