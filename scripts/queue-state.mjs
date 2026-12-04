#!/usr/bin/env node
// Headless queue-state reporter for the rationo-manager automation.
// Prints JSON {fire, message?, state?} on stdout. No model calls here.
//
// The manager is woken only when the customer actually needs to hear something:
//   - the queue is dry (nothing todo, nothing in review, nothing doing),
//   - a task is blocked / failed and needs a decision,
//   - a task has sat in `doing` for hours (a timed-out shift leaves exactly
//     that, and the single-writer guard then freezes every lane).
// Every other check exits with fire:false (no tokens spent).
//
// Repetition is bounded by a local state file, independently of how the
// scheduler dedupes: the same signature is reported at most once per
// COOLDOWN_MS, and a dry queue at most once per DRY_COOLDOWN_MS.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// RATIONO_QUEUE_FILE lets a test point the check at a fixture backlog; the
// real run always reads the repo tracker.
const backlogPath = process.env.RATIONO_QUEUE_FILE || join(root, 'docs', 'backlog.md');
const md = readFileSync(backlogPath, 'utf8');

const STATE_DIR = '/root/.openclaw/workspace/rationo-jobs';
const STATE_FILE = join(STATE_DIR, 'manager-state.json');
const COOLDOWN_MS = 6 * 60 * 60 * 1000;
const DRY_COOLDOWN_MS = 12 * 60 * 60 * 1000;

function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(next) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`);
  } catch {
    // A read-only workspace must not break the check: better to report twice
    // than to silently stop reporting.
  }
}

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

const counts = { done: 0, todo: 0, doing: 0, review: 0, blocked: 0, failed: 0 };
for (const r of rows) if (r.status in counts) counts[r.status] += 1;

// Latest journal timestamp per task: a timed-out shift never advances status.
const lastEvent = new Map();
for (const line of md.split('\n')) {
  const m = line.match(/^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC · (R-[\w.]+) ·/);
  if (!m) continue;
  const ts = Date.parse(`${m[1].replace(' ', 'T')}:00Z`);
  if (!Number.isFinite(ts)) continue;
  if (!lastEvent.has(m[2]) || lastEvent.get(m[2]) < ts) lastEvent.set(m[2], ts);
}

const STUCK_AFTER_MS = 6 * 60 * 60 * 1000;
const nowMs = Date.now();
const stuck = rows
  .filter((r) => r.status === 'doing')
  .filter((r) => nowMs - (lastEvent.get(r.id) ?? nowMs) > STUCK_AFTER_MS)
  .map((r) => {
    const since = lastEvent.get(r.id);
    const hours = since ? Math.round((nowMs - since) / 3600000) : null;
    return { id: r.id, hours };
  });

const blocked = rows.filter((r) => r.status === 'blocked').map((r) => r.id);
const failed = rows.filter((r) => r.status === 'failed').map((r) => r.id);
const live = counts.todo + counts.doing + counts.review;
const dry = live === 0;

const signature = `${counts.done}/${counts.todo}/${counts.doing}/${counts.review}|${blocked.join(',')}|${failed.join(',')}|${stuck.map((s) => s.id).join(',')}`;
const state = {
  mode: 'manager',
  counts,
  total: rows.length,
  dry,
  blocked,
  failed,
  stuck,
  signature,
};

if (!dry && blocked.length === 0 && failed.length === 0 && stuck.length === 0) {
  writeState({ lastQuietAtMs: nowMs, signature });
  console.log(JSON.stringify({ fire: false, state }));
  process.exit(0);
}

const previous = readState();
const cooldown = dry ? DRY_COOLDOWN_MS : COOLDOWN_MS;
const repeat =
  previous.signature === signature &&
  typeof previous.lastFireAtMs === 'number' &&
  nowMs - previous.lastFireAtMs < cooldown;
if (repeat) {
  console.log(JSON.stringify({ fire: false, state: { ...state, repeat: true } }));
  process.exit(0);
}

const lines = [
  `Состояние очереди Rationo: готово ${counts.done} из ${rows.length}.`,
  `В работе ${counts.doing}, на ревью ${counts.review}, в очереди ${counts.todo}, заблокировано ${counts.blocked}, провалено ${counts.failed}.`,
];
if (dry) {
  lines.push(
    'Очередь ПУСТА — новых задач нет, ни одна не в работе и не на ревью. Разработка остановится, пока заказчик не даст направление.',
  );
  lines.push(
    'Собери заказчику итоговый отчёт по шаблону «Итоговый отчёт заказчику» из docs/manager-playbook.md: что сделано с прошлого отчёта (по журналу docs/backlog.md и git log), в каком состоянии проект, что предлагаешь делать дальше (3–5 вариантов с оценкой в задачах), и один прямой вопрос «что берём».',
  );
}
if (blocked.length > 0) {
  lines.push(
    `Заблокированы: ${blocked.join(', ')} — проверь журнал: если ответа заказчика нет, напомни одной строкой; если вопрос не задан, задай его по форме.`,
  );
}
if (failed.length > 0) {
  lines.push(
    `Провалены: ${failed.join(', ')} — реши, что с ними делать (переформулировать, разбить или закрыть), и предложи заказчику.`,
  );
}
if (stuck.length > 0) {
  const described = stuck
    .map((s) => (s.hours === null ? `${s.id} (нет записи в журнале)` : `${s.id} (~${s.hours} ч)`))
    .join(', ');
  lines.push(
    `Застряли в работе: ${described}. Скорее всего смена упала на таймауте: проверь хвост журнала и незакоммиченные правки (git status), доведи работу до review или верни задачу в todo с записью в журнале. Пока строка в doing, все остальные лейны стоят.`,
  );
}

writeState({ lastFireAtMs: nowMs, signature });
console.log(JSON.stringify({ fire: true, message: lines.join('\n'), state }));
