// recurrenceToRule: the structured object the agent fills must serialize into
// exactly the rule grammar Clokio's scheduler executes - a wrong string here
// is a task that silently never recurs (or recurs on the wrong days).
//
// Run by hand:  node test/recurrence.mjs   (after npm run build)

import { recurrenceToRule } from '../dist/tools/tasks.js';

let failures = 0;
function eq(name, actual, expected) {
  if (actual === expected) console.log(`  ok   ${name}`);
  else { failures++; console.log(`  FAIL ${name} - got "${actual}", want "${expected}"`); }
}
function throws(name, fn, needle) {
  try {
    fn();
    failures++;
    console.log(`  FAIL ${name} - did not throw`);
  } catch (e) {
    if (String(e.message).includes(needle)) console.log(`  ok   ${name}`);
    else { failures++; console.log(`  FAIL ${name} - threw "${e.message}", want mention of "${needle}"`); }
  }
}

console.log('recurrenceToRule:');

// The acceptance case: task #5445, every Sunday.
eq('weekly on Sunday', recurrenceToRule({ frequency: 'weekly', days_of_week: ['sun'] }), 'weekly:sun');
eq('weekly multi-day', recurrenceToRule({ frequency: 'weekly', days_of_week: ['mon', 'thu'] }), 'weekly:mon,thu');
eq('daily', recurrenceToRule({ frequency: 'daily' }), 'daily');
eq('monthly on the 15th', recurrenceToRule({ frequency: 'monthly', day_of_month: 15 }), 'monthly:15');
eq('quarterly anchored', recurrenceToRule({ frequency: 'quarterly', anchor: '02-10' }), 'quarterly:02-10');
eq('semiannual anchored', recurrenceToRule({ frequency: 'semiannual', anchor: '02-01' }), 'semiannual:02-01');
eq('yearly anchored', recurrenceToRule({ frequency: 'yearly', anchor: '08-09' }), 'yearly:08-09');

// count_from "done": a length only (N and a unit), never a weekday or a date.
eq('done: every 3 weeks', recurrenceToRule({ frequency: 'weekly', every: 3, count_from: 'done' }), 'custom:3:week');
eq('done: weekly', recurrenceToRule({ frequency: 'weekly', count_from: 'done' }), 'custom:1:week');
eq('done: daily', recurrenceToRule({ frequency: 'daily', count_from: 'done' }), 'custom:1:day');
eq('done: every 2 months', recurrenceToRule({ frequency: 'monthly', every: 2, count_from: 'done' }), 'custom:2:month');
eq('done: quarterly is 3 months', recurrenceToRule({ frequency: 'quarterly', count_from: 'done' }), 'custom:3:month');
eq('done: semiannual is 6 months', recurrenceToRule({ frequency: 'semiannual', count_from: 'done' }), 'custom:6:month');
eq('done: yearly', recurrenceToRule({ frequency: 'yearly', count_from: 'done' }), 'custom:1:year');
throws('done: a weekday is refused', () => recurrenceToRule({ frequency: 'weekly', days_of_week: ['thu'], count_from: 'done' }), 'days_of_week does not apply');
throws('done: a day of month is refused', () => recurrenceToRule({ frequency: 'monthly', day_of_month: 15, count_from: 'done' }), 'day_of_month does not apply');
throws('done: quarterly takes no every', () => recurrenceToRule({ frequency: 'quarterly', every: 2, count_from: 'done' }), 'does not take "every"');
// count_from "calendar" is the calendar grammar unchanged.
eq('calendar stated: weekly on Thu', recurrenceToRule({ frequency: 'weekly', days_of_week: ['thu'], count_from: 'calendar' }), 'weekly:thu');

// every: N > 1 becomes the custom:N cadence (counts from the due date).
eq('every 3 days', recurrenceToRule({ frequency: 'daily', every: 3 }), 'custom:3:day');
eq('every 2 weeks on Mon', recurrenceToRule({ frequency: 'weekly', every: 2, days_of_week: ['mon'] }), 'custom:2:week:mon');
eq('every 6 months on the 15th', recurrenceToRule({ frequency: 'monthly', every: 6, day_of_month: 15 }), 'custom:6:month:15');

// Canonicalization: the same intent always stores the same rule string, so
// "did the rule change?" comparisons work and health reports stay readable.
eq('days are deduped and ordered', recurrenceToRule({ frequency: 'weekly', days_of_week: ['sun', 'mon', 'mon'] }), 'weekly:mon,sun');

// A field the frequency does not use is refused, never silently ignored -
// {daily, days_of_week: [mon]} reads "every Monday" and would spawn daily.
throws('daily with days_of_week refused', () => recurrenceToRule({ frequency: 'daily', days_of_week: ['mon'] }), 'does not apply');
throws('weekly with day_of_month refused', () => recurrenceToRule({ frequency: 'weekly', days_of_week: ['mon'], day_of_month: 5 }), 'does not apply');
throws('monthly with anchor refused', () => recurrenceToRule({ frequency: 'monthly', day_of_month: 5, anchor: '01-01' }), 'does not apply');
throws('yearly with days_of_week refused', () => recurrenceToRule({ frequency: 'yearly', anchor: '08-09', days_of_week: ['mon'] }), 'does not apply');

// An anchor that matches MM-DD but is not a real date fails fast, named.
throws('impossible anchor refused', () => recurrenceToRule({ frequency: 'yearly', anchor: '13-45' }), 'not a real date');

// The dead shapes are refused HERE with the fix named - a day-less weekly is
// the rule shape behind the 2026-08-05 production outage.
throws('day-less weekly refused', () => recurrenceToRule({ frequency: 'weekly' }), 'days_of_week');
// The scheduler spawns ONE occurrence per custom:N cycle - the day list only
// seeds WHICH day - so this combination would silently drop Thursday.
throws('every 2 weeks on TWO days refused', () => recurrenceToRule({ frequency: 'weekly', every: 2, days_of_week: ['mon', 'thu'] }), 'earliest day');
throws('day-less monthly refused', () => recurrenceToRule({ frequency: 'monthly' }), 'day_of_month');
throws('anchor-less quarterly refused', () => recurrenceToRule({ frequency: 'quarterly' }), 'anchor');
throws('quarterly with every refused', () => recurrenceToRule({ frequency: 'quarterly', every: 2, anchor: '01-01' }), 'every');

console.log(failures ? `\nFAIL (${failures})` : '\nPASS');
process.exit(failures ? 1 : 0);
