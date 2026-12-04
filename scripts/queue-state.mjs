#!/usr/bin/env node
// Headless queue-state reporter for the rationo-manager automation.
// Prints JSON {fire, message?, state?} on stdout. No model calls here.
//
// The manager is woken only when the customer actually needs to hear something:
//   - the queue is dry (nothing todo, nothing in review, nothing doing), or
//   - a task is blocked / failed and needs a decision.
// Every other check exits with fire:false (no tokens spent).
//
// State carries a signature so the automation layer can dedupe identical
// consecutive fires (same counts + same blocked/failed ids).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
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

const counts = { done: 0, todo: 0, doing: 0, review: 0, blocked: 0, failed: 0 };
for (const r of rows) if (r.status in counts) counts[r.status] += 1;

const blocked = rows.filter((r) => r.status === 'blocked').map((r) => r.id);
const failed = rows.filter((r) => r.status === 'failed').map((r) => r.id);
const live = counts.todo + counts.doing + counts.review;
const dry = live === 0;

const signature = `${counts.done}/${counts.todo}/${counts.doing}/${counts.review}|${blocked.join(',')}|${failed.join(',')}`;
const state = { mode: 'manager', counts, total: rows.length, dry, blocked, failed, signature };

if (!dry && blocked.length === 0 && failed.length === 0) {
  console.log(JSON.stringify({ fire: false, state }));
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
    'Собери заказчику итоговый отчёт по шаблону «Отчёт менеджера» из docs/manager-playbook.md: что сделано с прошлого отчёта (по журналу docs/backlog.md и git log), в каком состоянии проект, что предлагаешь делать дальше (3–5 вариантов с оценкой пользы и стоимости), и один прямой вопрос «что берём».',
  );
}
if (blocked.length > 0) {
  lines.push(
    `Заблокированы: ${blocked.join(', ')} — проверь журнал, вопросы могли остаться без ответа, напомни заказчику одной строкой.`,
  );
}
if (failed.length > 0) {
  lines.push(
    `Провалены: ${failed.join(', ')} — реши, что с ними делать (переформулировать, разбить или закрыть), и предложи заказчику.`,
  );
}

console.log(JSON.stringify({ fire: true, message: lines.join('\n'), state }));
