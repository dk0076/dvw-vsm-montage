'use strict';
/* Duplicate detection, pinned against the thing that made the obvious
   implementation wrong.
 *
 * The first version hashed the file. It did not work, and it failed on exactly
 * the case it existed for: a VolleyMetrics export stamps the moment of
 * download into its own header, so asking for the same match twice gives
 * "X.dvw" and "X (1).dvw" whose bytes differ in three header lines while every
 * coded touch is identical. Byte hashing waved both through.
 *
 * So identity is the coded content. The first test below reproduces the real
 * header difference on a committed fixture and insists the key does not move.
 * The others hold the line on the other side: two coders' files, which differ
 * in the touches, must stay separate and must stay loadable, because dual
 * coding is a working practice here and refusing it would be worse than the
 * duplicate.
 */

const fs = require('fs');
const path = require('path');
const { loadParser, loadDedupe } = require('../tools/extract-parser');

const { parseDvw } = loadParser();
/* Optional path argument, so the same assertions can be aimed at a mutated
   copy of montage.html to confirm they still fail when the rule regresses. */
const { baseName, videoKey, textKey, codedKey, matchKey } = loadDedupe(process.argv[2]);

const FIXTURES = path.join(__dirname, '..', 'fixtures');

let checks = 0, failures = 0;

function eq(label, actual, expected){
  checks++;
  if (actual === expected) return;
  failures++;
  console.log(`  FAIL ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
}
function ok(label, cond, detail){
  checks++;
  if (cond) return;
  failures++;
  console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`);
}

/* ── filenames ───────────────────────────────────────────── */

console.log('\nbase name');
eq('strips " (1)"',        baseName('match (1).mp4'), 'match');
eq('strips " (12)"',       baseName('match (12).mp4'), 'match');
eq('leaves a bare name',   baseName('match.mp4'), 'match');
eq('leaves inner parens',  baseName('&2026-10-10 777942 CSULB-UCSB(VM).dvw'),
                           '&2026-10-10 777942 csulb-ucsb(vm)');
eq('strips the copy marker after a kept one',
   baseName('&2026-10-10 777942 CSULB-UCSB(VM) (1).dvw'),
   '&2026-10-10 777942 csulb-ucsb(vm)');
eq('case does not matter', baseName('Match.MP4'), baseName('match.mp4'));

console.log('\nvideo key');
const vid = (name, size) => videoKey({ name, size });
eq('a copy matches the original',
   vid('game (1).mp4', 4359), vid('game.mp4', 4359));
ok('a different size does not match',
   vid('game.mp4', 4359) !== vid('game.mp4', 4360));
ok('a different name does not match',
   vid('game.mp4', 4359) !== vid('other.mp4', 4359));

/* ── coded content ───────────────────────────────────────── */

const FIX = 'vm-coords.dvw';                 // the only fixture with a VM header
const fixPath = path.join(FIXTURES, FIX);

if (!fs.existsSync(fixPath)){
  console.log(`\nSKIP  ${FIX} not present; see fixtures/README.md`);
} else {
  const text = fs.readFileSync(fixPath, 'latin1').replace(/^﻿/, '');

  /* The real difference between two downloads of one export, reproduced: the
     generator stamp, the last-change stamp and the "File downloaded by …"
     line all carry the moment of download. */
  const redownloaded = text
    .replace(/^(GENERATOR-DAY:).*$/m,  '$1 12/25/2026 11.11.11')
    .replace(/^(LASTCHANGE-DAY:).*$/m, '$1 12/25/2026 11.11.11')
    .replace(/File downloaded by [^;]*/, 'File downloaded by someone on 2026-12-25 at 11.11.11');

  console.log('\nthe same export downloaded twice');
  ok('the header really did change', redownloaded !== text);
  ok('at least two header lines differ',
     text.split('\n').filter((l, i) => l !== redownloaded.split('\n')[i]).length >= 2);

  const a = parseDvw(text, FIX);
  const b = parseDvw(redownloaded, FIX.replace('.dvw', ' (1).dvw'));

  Promise.resolve().then(async () => {
    /* The two halves of the lesson, on the same pair of files: hashing the
       bytes separates them, which is the bug, and hashing the touches does
       not, which is the fix. The first assertion is why this module does not
       take the obvious route. */
    ok('hashing the bytes would separate them — the original bug',
       await textKey(redownloaded) !== await textKey(text));
    eq('same coded key despite the new header', await codedKey(b), await codedKey(a));
    eq('same match key',                        matchKey(b), matchKey(a));

    /* The other side of the line: change one touch and it is a different
       coding, which has to be allowed through. */
    const recoded = { ...a, plays: a.plays.map((p, i) =>
      i === 5 ? { ...p, effect: p.effect === '#' ? '=' : '#' } : p) };
    ok('one changed touch gives a different coded key',
       await codedKey(recoded) !== await codedKey(a));
    eq('but still reads as the same match', matchKey(recoded), matchKey(a));

    /* A dropped touch likewise — a coder who missed one is not a duplicate. */
    const shorter = { ...a, plays: a.plays.slice(0, -1) };
    ok('a missing touch gives a different coded key',
       await codedKey(shorter) !== await codedKey(a));

    /* And a genuinely different match shares neither key. */
    const other = fs.readdirSync(FIXTURES)
      .filter(f => f.toLowerCase().endsWith('.dvw') && f !== FIX)[0];
    if (other){
      const o = parseDvw(
        fs.readFileSync(path.join(FIXTURES, other), 'latin1').replace(/^﻿/, ''), other);
      ok(`a different match has a different coded key (${other})`,
         await codedKey(o) !== await codedKey(a));
      ok('and a different match key', matchKey(o) !== matchKey(a));
    }

    /* textKey has to be stable and collision-free enough to lean on. */
    eq('textKey is stable', await textKey('abc'), await textKey('abc'));
    ok('textKey separates near-identical input',
       await textKey('abc') !== await textKey('abd'));

    done();
  }).catch(e => { console.log('  FAIL threw: ' + e.message); failures++; checks++; done(); });
}

function done(){
  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
}

if (!fs.existsSync(fixPath)) done();
