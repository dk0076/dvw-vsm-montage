'use strict';
/* How a typed time is read.
 *
 * One reader serves both the app's "jump to time" box and tools/at-time.js, so
 * a coach's note means the same thing wherever it is typed. These pin it
 * because the failure is silent: a misread time does not error, it returns a
 * confident wrong point. "99:99" was being taken as 6,039 seconds before the
 * 60-or-more rule went in.
 *
 * Needs no fixtures.
 */

const { loadClock } = require('../tools/extract-parser');
const { parseClock } = loadClock(process.argv[2]);

let checks = 0, failures = 0;
function eq(label, actual, expected){
  checks++;
  if (actual === expected) return;
  failures++;
  console.log(`  FAIL ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}

console.log('\nwhat a coach writes');
eq('plain seconds',   parseClock('2551'), 2551);
eq('mm:ss',           parseClock('42:31'), 42 * 60 + 31);
eq('h:mm:ss',         parseClock('1:02:03'), 3723);
eq('the asked-for form', parseClock('21:12'), 21 * 60 + 12);
eq('single-digit seconds', parseClock('5:7'), 307);
eq('a trailing s',    parseClock('2551s'), 2551);
eq('surrounding space', parseClock('  42:31  '), 2551);
eq('fractional seconds', parseClock('42:31.5'), 2551.5);
eq('zero',            parseClock('0'), 0);
eq('midnight-ish',    parseClock('0:00'), 0);

/* The leading field carries no limit: a long recording really can be past
   the 60-minute mark with no hour given. */
console.log('\nthe leading field is free');
eq('99 minutes',      parseClock('99:30'), 99 * 60 + 30);
eq('150 minutes',     parseClock('150:00'), 9000);
eq('big hour',        parseClock('25:00:00'), 90000);

/* Anything past the first field is a real clock field and has to behave. */
console.log('\ntypos are refused, not guessed');
eq('99:99',           parseClock('99:99'), null);
eq('42:60',           parseClock('42:60'), null);
eq('1:02:99',         parseClock('1:02:99'), null);
eq('1:99:00',         parseClock('1:99:00'), null);
eq('words',           parseClock('banana'), null);
eq('empty',           parseClock(''), null);
eq('just spaces',     parseClock('   '), null);
eq('negative',        parseClock('-5'), null);
eq('four fields',     parseClock('1:2:3:4'), null);
eq('trailing colon',  parseClock('42:'), null);
eq('leading colon',   parseClock(':31'), null);
eq('null',            parseClock(null), null);
eq('undefined',       parseClock(undefined), null);

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
