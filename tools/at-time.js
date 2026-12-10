'use strict';
/* Name the point at a video timestamp.
 *
 * Coaches hand over a list of times they noted while watching, from several
 * matches, and the question is which point each one is. This walks it back:
 * timestamp -> rally -> the score that rally produced, and the touches in it.
 *
 *   node tools/at-time.js <scout-file> 42:31 1:02:03 2551
 *   node tools/at-time.js <scout-file> < times.txt      # one per line
 *   node tools/at-time.js --list pairs.txt              # "<file>,<time>" lines
 *   ... --csv      one row per timestamp, to hand back
 *   ... --json     the same thing structured
 *
 * Both formats carry absolute video time, so a timestamp is compared directly
 * against the file with no calibration. The times must come from the same
 * recording the match was coded against — a different cut of the same match
 * will not line up, and nothing here can detect that.
 */

const fs = require('fs');
const path = require('path');
const { loadParser } = require('./extract-parser');

const { parseDvw, SKILL, EFFECT } = loadParser();

/* ── arguments ───────────────────────────────────────────── */

const argv = process.argv.slice(2);
const opt = { csv: false, json: false, list: null, context: 0 };
const rest = [];
for (let i = 0; i < argv.length; i++){
  const a = argv[i];
  if (a === '--csv') opt.csv = true;
  else if (a === '--json') opt.json = true;
  else if (a === '--list') opt.list = argv[++i];
  else if (a === '--context') opt.context = Math.max(0, +argv[++i] || 0);
  else if (a === '-h' || a === '--help') { usage(); process.exit(0); }
  else rest.push(a);
}

function usage(){
  console.log(`
Name the point at a video timestamp.

  node tools/at-time.js <scout-file> <time>...      times as 42:31, 1:02:03 or 2551
  node tools/at-time.js <scout-file>                times on stdin, one per line
  node tools/at-time.js --list <pairs-file>         lines of "<scout-file>,<time>"

  --csv            one row per timestamp
  --json           structured output
  --context <n>    also show n rallies either side
`.trim());
}

/* ── time parsing ────────────────────────────────────────────
   Accepts what a coach actually writes: 2551, 42:31, 1:02:03, 42:31.5, and
   the same with a trailing s. Rejects anything else rather than guessing,
   because a silently misread time produces a confident wrong answer. */
function parseTime(raw){
  const s = String(raw).trim().replace(/s$/i, '');
  if (!s) return null;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) return null;
  const parts = s.split(':').map(Number);
  if (parts.some(n => !Number.isFinite(n))) return null;
  if (parts.length === 1) return parts[0];
  /* Seconds, and minutes when an hour is given, have to be under 60 — "99:99"
     is a typo, not 6,039 seconds. The leading field is free, so "99:30" can
     still mean 99 minutes into a long recording. */
  if (parts[parts.length - 1] >= 60) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts[1] >= 60) return null;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

const clock = t => {
  t = Math.max(0, Math.round(t));
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(s).padStart(2, '0');
};

/* ── the lookup ──────────────────────────────────────────── */

const cache = new Map();
function load(file){
  if (cache.has(file)) return cache.get(file);
  const text = fs.readFileSync(file, 'latin1').replace(/^﻿/, '');
  const M = parseDvw(text, path.basename(file));

  /* A rally's span runs from its first touch to the later of its last touch
     and the moment the point went up, so a time noted as the whistle blows
     still lands inside the rally rather than in the gap after it. */
  const rallies = M.rallies.map((r, i) => {
    const plays = M.plays.slice(r.first, r.last + 1);
    const from = plays[0].raw;
    const to = Math.max(plays[plays.length - 1].raw, r.score?.at ?? -Infinity);
    return { i, set: r.set, score: r.score, from, to, plays };
  }).filter(r => Number.isFinite(r.from));

  const names = {};
  for (const [side, list] of Object.entries(M.rosters || {}))
    for (const p of list) names[side + p.number] = p.name || '';

  const out = { M, rallies, names, unit: M.unit };
  cache.set(file, out);
  return out;
}

function find(file, seconds){
  const { M, rallies, names, unit } = load(file);
  if (!rallies.length) return { error: 'no rallies in this file' };

  /* Scout times are in the file's own unit (whole seconds for .dvw,
     deciseconds for .vsm), so convert the wanted second into that unit. */
  const want = seconds / unit;

  let hit = rallies.find(r => want >= r.from && want <= r.to);
  let offset = 0;
  if (!hit){
    let best = null, bestD = Infinity;
    for (const r of rallies){
      const d = want < r.from ? r.from - want : want - r.to;
      if (d < bestD){ bestD = d; best = r; }
    }
    hit = best;
    offset = (want < hit.from ? want - hit.from : want - hit.to) * unit;
  }

  const label = p => {
    const who = (names[p.team + p.player] || '').trim();
    return {
      at: p.raw * unit,
      team: M.teams[p.team] || p.team,
      player: p.player,
      name: who,
      skill: SKILL[p.skill] || p.skill,
      effect: p.effect,
      effectWord: EFFECT[p.effect] || '',
      combination: p.combination || '',
    };
  };

  let nearest = hit.plays[0];
  for (const p of hit.plays)
    if (Math.abs(p.raw - want) < Math.abs(nearest.raw - want)) nearest = p;

  return {
    file: path.basename(file),
    teams: [M.teams['*'], M.teams['a']],
    set: hit.set,
    rally: hit.i + 1,
    rallies: rallies.length,
    inRally: offset === 0,
    offset,                               // seconds outside the rally, signed
    from: hit.from * unit,
    to: hit.to * unit,
    score: hit.score && {
      home: hit.score.home, away: hit.score.away,
      wonBy: M.teams[hit.score.wonBy] || hit.score.wonBy,
    },
    nearest: label(nearest),
    touches: hit.plays.map(label),
  };
}

/* ── input ───────────────────────────────────────────────── */

const jobs = [];
if (opt.list){
  for (const line of fs.readFileSync(opt.list, 'utf8').split(/\r?\n/)){
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const m = s.split(/\s*[,;\t]\s*|\s{2,}/);
    if (m.length < 2){ jobs.push({ bad: s, why: 'expected "<file>,<time>"' }); continue; }
    const t = parseTime(m[m.length - 1]);
    const f = m.slice(0, -1).join(',');
    if (t == null) jobs.push({ bad: s, why: `cannot read "${m[m.length-1]}" as a time` });
    else jobs.push({ file: f, raw: m[m.length-1], seconds: t });
  }
} else {
  const file = rest.shift();
  if (!file){ usage(); process.exit(1); }
  let times = rest;
  if (!times.length){
    if (process.stdin.isTTY){
      console.error('No timestamps given. Pass them as arguments or on stdin.');
      process.exit(1);
    }
    times = fs.readFileSync(0, 'utf8').split(/\r?\n/)
              .map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  }
  for (const raw of times){
    const t = parseTime(raw);
    if (t == null) jobs.push({ bad: raw, why: `cannot read "${raw}" as a time` });
    else jobs.push({ file, raw, seconds: t });
  }
}

/* ── output ──────────────────────────────────────────────── */

const results = [];
let bad = 0;
for (const j of jobs){
  if (j.bad){ results.push({ input: j.bad, error: j.why }); bad++; continue; }
  try {
    results.push({ input: j.raw, seconds: j.seconds, ...find(j.file, j.seconds) });
  } catch (e){
    results.push({ input: j.raw, error: e.message });
    bad++;
  }
}

const score = r => r.score ? `${r.score.home}-${r.score.away}` : '';

if (opt.json){
  console.log(JSON.stringify(results, null, 2));
} else if (opt.csv){
  const esc = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');
  console.log(['timestamp','file','set','rally','score','won_by','rally_start','rally_end',
               'in_rally','offset_s','player','name','skill','effect','code','error'].join(','));
  for (const r of results)
    console.log([r.input, r.file, r.set, r.rally, score(r), r.score?.wonBy,
                 r.from != null ? clock(r.from) : '', r.to != null ? clock(r.to) : '',
                 r.error ? '' : (r.inRally ? 'yes' : 'no'),
                 r.error ? '' : Math.round(r.offset),
                 r.nearest?.player, r.nearest?.name, r.nearest?.skill,
                 r.nearest?.effect, r.nearest?.combination, r.error || ''].map(esc).join(','));
} else {
  for (const r of results){
    if (r.error){ console.log(`\n${r.input}\n  ${r.error}`); continue; }
    console.log(`\n${r.input}  (${Math.round(r.seconds)}s)  ${r.file}`);
    console.log(`  set ${r.set} · rally ${r.rally} of ${r.rallies}` +
      (r.score ? ` · point to ${r.score.wonBy}, ${score(r)}` : ' · no score recorded'));
    console.log(`  rally ran ${clock(r.from)}-${clock(r.to)} (${Math.round(r.to - r.from)}s), ` +
                `${r.touches.length} touch${r.touches.length === 1 ? '' : 'es'}`);
    if (!r.inRally)
      console.log(`  NOTE your time falls ${Math.abs(Math.round(r.offset))}s ` +
                  `${r.offset < 0 ? 'before this rally started' : 'after it ended'} ` +
                  `— nothing was coded at it, this is the closest rally`);
    for (const t of r.touches){
      const mark = t.at === r.nearest.at ? '>' : ' ';
      console.log(`    ${mark} ${clock(t.at).padStart(7)}  ${t.team.slice(0,18).padEnd(18)} ` +
        `#${t.player} ${(t.name || '(unnamed)').slice(0,18).padEnd(18)} ` +
        `${t.skill.padEnd(9)} ${t.effect} ${t.combination}`);
    }
  }
  if (results.length) console.log('');
}

process.exit(bad && !results.some(r => !r.error) ? 1 : 0);
