#!/usr/bin/env node
// Trims your walk-up songs into short clips and writes clips.json.
//
//   node tools/build.mjs "<folder with your mp3s>" [--len 30] [--no-normalise] [--only-new]
//
// File names control everything:
//   "00 Dean.mp3"          -> player "Dean", clip starts at 0:00
//   "Dean @1:05.mp3"       -> clip starts at 1:05
//   "3 Mark @45.mp3"       -> batter order hint 3, clip starts at 45 seconds
// A leading number (not 0) sets the default batting order; the rest are A-Z.
// --only-new: leave clips that already exist untouched and only build the new songs.
// Names starting with "EXTRA" are spares: they start on the bench instead of in the batting order.
// Needs ffmpeg + ffprobe installed (macOS: brew install ffmpeg).

import { readdirSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, extname, basename, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let len = 30;
const li = args.indexOf('--len');
if (li >= 0) { len = Number(args[li + 1]); args.splice(li, 2); }
const ni = args.indexOf('--no-normalise');
if (ni >= 0) args.splice(ni, 1);
const oi = args.indexOf('--only-new');
const ONLY_NEW = oi >= 0;
if (oi >= 0) args.splice(oi, 1);
const src = args[0];
if (!src || !Number.isFinite(len) || len < 5) {
  console.error('Usage: node tools/build.mjs "<folder with mp3s>" [--len 30]');
  process.exit(1);
}

const FADE = 1.5;
// Loudness: every clip is gain-adjusted to the same integrated loudness so no walk-up
// is much louder than the next. -13 LUFS leaves headroom; a limiter stops peaks clipping.
// Pass --no-normalise to skip.
const NORMALISE = !process.argv.includes('--no-normalise');
const TARGET_LUFS = -13;

const outDir = join(root, 'clips');
mkdirSync(outDir, { recursive: true });

const toSeconds = (s) => {
  if (!s) return 0;
  const [a, b] = s.split(':');
  return b === undefined ? Number(a) : Number(a) * 60 + Number(b);
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'player';
const run = (cmd, a) => spawnSync(cmd, a, { encoding: 'utf8' });

const files = readdirSync(src).filter((f) => /\.(mp3|m4a|wav|aac)$/i.test(f) && !f.startsWith('.'));
const items = files.map((f) => {
  const base = basename(f, extname(f));
  const m = base.match(/^(?:(\d+)\s+)?(.*?)(?:\s*@\s*(\d+(?::\d{1,2})?))?\s*$/);
  return { file: f, order: Number(m[1] || 0), name: m[2].trim(), start: toSeconds(m[3]) };
});
items.sort((a, b) => {
  if (a.order && b.order) return a.order - b.order || a.name.localeCompare(b.name);
  if (a.order) return -1;
  if (b.order) return 1;
  return a.name.localeCompare(b.name);
});

const players = [];
const keep = new Set();
const prev = new Map();
if (ONLY_NEW && existsSync(join(root, 'clips.json'))) {
  try { for (const p of JSON.parse(readFileSync(join(root, 'clips.json'), 'utf8')).players) prev.set(p.id, p); } catch { /* rebuild all */ }
}
for (const it of items) {
  const input = join(src, it.file);
  const probe = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags=title', '-of', 'json', input]);
  let dur = 0, title = '';
  try {
    const j = JSON.parse(probe.stdout);
    dur = Number(j.format.duration);
    title = (j.format.tags && (j.format.tags.title || j.format.tags.TITLE)) || '';
  } catch { console.error('Could not read', it.file); continue; }
  const avail = dur - it.start;
  if (avail < 3) { console.error(`Skipping ${it.file}: start @${it.start}s is past the end (${dur.toFixed(0)}s long)`); continue; }
  const clipLen = Math.min(len, avail);
  const id = slug(it.name);
  const out = join(outDir, id + '.mp3');
  const extra = /^extra\b/i.test(it.name);
  if (ONLY_NEW && prev.has(id) && existsSync(out)) {
    keep.add(id + '.mp3');
    players.push({ ...prev.get(id), ...(extra ? { extra: true } : {}) });
    console.log(`· ${it.name}  (kept)`);
    continue;
  }
  let gain = 0;
  if (NORMALISE) {
    const m = run('ffmpeg', ['-hide_banner', '-ss', String(it.start), '-t', String(clipLen), '-i', input, '-vn', '-af', 'ebur128', '-f', 'null', '-']);
    const sum = (m.stderr || '').split('Summary:')[1] || '';
    const lufs = Number((sum.match(/I:\s*(-?[\d.]+)\s*LUFS/) || [])[1]);
    if (Number.isFinite(lufs)) gain = Math.max(-20, Math.min(12, TARGET_LUFS - lufs));
  }
  const chain = [];
  if (gain) chain.push(`volume=${gain.toFixed(2)}dB`, 'alimiter=limit=0.89:level=disabled');
  chain.push('afade=t=in:d=0.03', `afade=t=out:st=${Math.max(0, clipLen - FADE).toFixed(2)}:d=${FADE}`);
  const r = run('ffmpeg', [
    '-y', '-v', 'error', '-ss', String(it.start), '-i', input, '-t', String(clipLen), '-vn',
    '-af', chain.join(','),
    '-ac', '2', '-ar', '44100', '-b:a', '128k', out,
  ]);
  if (r.status !== 0) { console.error('ffmpeg failed for', it.file, r.stderr); continue; }
  const hash = createHash('md5').update(readFileSync(out)).digest('hex').slice(0, 8);
  keep.add(id + '.mp3');
  players.push({ id, name: it.name, title, file: `clips/${id}.mp3?v=${hash}`, start: it.start, duration: Math.round(clipLen), ...(extra ? { extra: true } : {}) });
  console.log(`✓ ${it.name}  (${it.start}s → ${Math.round(clipLen)}s)${gain ? `  gain ${gain > 0 ? '+' : ''}${gain.toFixed(1)} dB` : ''}`);
}

for (const f of readdirSync(outDir)) if (f.endsWith('.mp3') && !keep.has(f)) rmSync(join(outDir, f));
writeFileSync(join(root, 'clips.json'), JSON.stringify({ generated: new Date().toISOString(), players }, null, 2) + '\n');
console.log(`\n${players.length} clips written. Commit clips/ and clips.json, then push.`);
