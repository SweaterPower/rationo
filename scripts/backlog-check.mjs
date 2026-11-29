#!/usr/bin/env node
// Headless backlog trigger for the rationo-shift automation.
// Reads docs/backlog.md, finds the first ready `todo` task (all deps `done`).
// Exit 0 + JSON {fire, message?, state?} on stdout. No model calls here.
// Modes:
//   node scripts/backlog-check.mjs --only=flash,solar -> worker trigger for these model lanes
//   node scripts/backlog-check.mjs --review            -> reviewer trigger (review pending?)
// Worker lanes never fire while any task is `doing` (single-writer guard).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv.includes('--review') ? 'review' : 'work';
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice(7).split(',') : null;
const md = readFileSync(join(root, 'docs', 'backlog.md'), 'utf8');

const rows = [];
for (const line of md.split('\n')) {
  if (!line.startsWith('| R-')) continue;
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length < 6) continue;
  const [id, status, model, depends, scope, accept] = cells;
  rows.push({ id, status, model, depends, scope, accept });
}

const byId = new Map(rows.map((r) => [r.id, r]));
const depsDone = (r) =>
  r.depends === '—' || r.depends.split(',').every((d) => byId.get(d.trim())?.status === 'done');

let pick = null;
if (mode === 'work') {
  const busy = rows.some((r) => r.status === 'doing');
  if (!busy) {
    pick =
      rows.find((r) => r.status === 'todo' && depsDone(r) && (!only || only.includes(r.model))) ??
      null;
  }
} else {
  pick = rows.find((r) => r.status === 'review') ?? null;
}

// State carries the picked id so identical consecutive fires can be deduped upstream.
const state = { picked: pick?.id ?? null, mode };
if (!pick) {
  console.log(JSON.stringify({ fire: false, state }));
} else {
  const msg =
    mode === 'work'
      ? `Задача ${pick.id} (model=${pick.model}). scope: ${pick.scope}. accept: ${pick.accept}. Действуй по standing orders в AGENTS.md репо.`
      : `Ревью задачи ${pick.id}. scope: ${pick.scope}. accept: ${pick.accept}. Действуй по standing orders (роль Reviewer) в AGENTS.md репо.`;
  console.log(JSON.stringify({ fire: true, message: msg, state }));
}
