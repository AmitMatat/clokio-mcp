// Module hooks for load-spy.mjs (they run on Node's loader thread).
import { appendFileSync } from 'node:fs';
export async function resolve(specifier, context, next) {
  const result = await next(specifier, context);
  if (process.env.LOAD_SPY_FILE) appendFileSync(process.env.LOAD_SPY_FILE, `${result.url}\n`);
  return result;
}
