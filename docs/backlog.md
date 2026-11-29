# Backlog — Rationo

Рабочий трекер автономных смен. Источник правды по «что делать сейчас».
Продуктовый план — `docs/implementation-roadmap.md`; этот файл — исполняемая очередь.

## Формат (парсится скриптом `scripts/backlog-check.mjs`)

Одна задача = одна строка таблицы. Колонки строго в этом порядке:

`id | status | model | depends | scope | accept`

- **id** — `R-<phase>.<n>`, например `R-3.1`.
- **status** — `todo` | `doing` | `review` | `done` | `blocked` | `failed`.
- **model** — `flash` (обычная работа), `mimo` (архитектура/рискованный диф), `solar` (механика: доки, форматирование, саммари).
- **depends** — id через запятую или `—`. Задача готова, только если все зависимости `done`.
- **scope** — файлы/пакеты, которые разрешено менять. Выход за scope = нарушение.
- **accept** — проверяемый критерий готовности (что именно должно заработать/пройти).

## Правила переходов

- `todo → doing` — смена берёт задачу и сразу пишет статус (защита от двойного взятия).
- `doing → review` — код написан, гейты зелёные, коммит сделан.
- `review → done` — ревьюер подтвердил.
- `review → todo` — ревьюер вернул с причиной (причина в `## Журнал`).
- `doing → blocked` — нужен человек. Обязательна запись в `## Журнал` с вопросом.
- `→ failed` — после 3 неудачных попыток. Дальше не трогать без человека.

Одна задача = один коммит. Формат: `type(scope): subject` + `Task: R-x.y` в теле.

## Очередь

| id | status | model | depends | scope | accept |
|----|--------|-------|---------|-------|--------|
| R-3.1 | todo | flash | — | packages/mcp, package.json, tsconfig.json, turbo.json | Пакет `@rationo/mcp` собирается, MCP-сервер отвечает на `initialize` по stdio |
| R-3.3 | todo | flash | R-3.1 | packages/mcp | Read-tools: list/get recipes, list/get plans, shopping list — работают против живого API |
| R-3.4 | todo | flash | R-3.3 | packages/mcp | Write-tools: create/update recipe, create plan, place/move/remove item |
| R-3.5 | todo | flash | R-3.4 | packages/mcp | Idempotency-Key и version проходят насквозь; 409 приходит как типизированная ошибка tool |
| R-3.6 | todo | mimo | R-3.4 | packages/mcp | Деструктивные tools (delete, regenerate) требуют явного подтверждения; есть preview |
| R-3.2 | todo | mimo | R-3.1 | packages/mcp, apps/api/src/middleware | Bearer-аутентификация агента: токен хранится вне LLM-контекста, подставляется per-call |
| R-3.7 | todo | flash | R-3.3, R-3.4, R-3.5, R-3.6 | packages/mcp | Тесты каталога tools против живого API зелёные |
| R-4.1 | todo | solar | R-3.7 | agent-skills/rationo | SKILL.md соответствует реальным именам tools |
| R-4.2 | todo | flash | R-4.1 | agent-skills/rationo | Playbook подтверждений и восстановления после ошибок (409/429/412) |
| R-4.3 | todo | solar | R-4.1 | agent-skills | Инструкции установки для OpenClaw, Claude Desktop, Cursor |
| R-B1 | todo | flash | — | packages/database, apps/api/src/planner | UNIQUE(meal_plan_id, date, meal_slot) + 23505 → 409 в addItem/updateItem; тест на занятую ячейку |
| R-B3 | todo | flash | — | apps/api/src/planner | Соль/специи в shopping-list показываются в tsp/tbsp, а не в ml; тест на конвертацию |
| R-B6 | todo | solar | — | docs/llm-agent-contract.md | Контракт и реальные префиксы роутов согласованы (проверить, что уже поправлено) |

## Журнал

Смена дописывает сюда по одной записи на событие. Формат:

`- YYYY-MM-DD HH:MM UTC · R-x.y · статус · что произошло (1–2 строки)`

Для `blocked` — обязателен явный вопрос хозяину.

<!-- entries below -->
