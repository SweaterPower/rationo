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
| R-3.1 | done | flash | — | packages/mcp, package.json, tsconfig.json, turbo.json | Пакет `@rationo/mcp` собирается, MCP-сервер отвечает на `initialize` по stdio |
| R-3.3 | done | flash | R-3.1 | packages/mcp | Read-tools: list/get recipes, list/get plans, shopping list — работают против живого API |
| R-3.4 | done | flash | R-3.3 | packages/mcp | Write-tools: create/update recipe, create plan, place/move/remove item |
| R-3.5 | done | flash | R-3.4 | packages/mcp | Idempotency-Key и version проходят насквозь; 409 приходит как типизированная ошибка tool |
| R-3.6 | review | mimo | R-3.4 | packages/mcp | Деструктивные tools (delete, regenerate) требуют явного подтверждения; есть preview |
| R-3.2 | done | mimo | R-3.1 | packages/mcp, apps/api/src/middleware | Bearer-аутентификация агента: токен хранится вне LLM-контекста, подставляется per-call |
| R-3.7 | todo | flash | R-3.3, R-3.4, R-3.5, R-3.6 | packages/mcp | Тесты каталога tools против живого API зелёные |
| R-4.1 | todo | solar | R-3.7 | agent-skills/rationo | SKILL.md соответствует реальным именам tools |
| R-4.2 | todo | flash | R-4.1 | agent-skills/rationo | Playbook подтверждений и восстановления после ошибок (409/429/412) |
| R-4.3 | todo | solar | R-4.1 | agent-skills | Инструкции установки для OpenClaw, Claude Desktop, Cursor |
| R-B1 | done | flash | — | packages/database, apps/api/src/planner | UNIQUE(meal_plan_id, date, meal_slot) + 23505 → 409 в addItem/updateItem; тест на занятую ячейку |
| R-B3 | review | flash | — | apps/api/src/planner | Соль/специи в shopping-list показываются в tsp/tbsp, а не в ml; тест на конвертацию |
| R-B6 | todo | solar | — | docs/llm-agent-contract.md | Контракт и реальные префиксы роутов согласованы (проверить, что уже поправлено) |
| R-I1 | done | flash | — | docker/Dockerfile, package.json | COPY манифеста mcp добавлен поимённо (glob нельзя: Docker склеивает бейзнеймы), дубль SDK из корня убран. Хозяин разрешил 29.11 20:52 UTC |

## Журнал

Смена дописывает сюда по одной записи на событие. Формат:

`- YYYY-MM-DD HH:MM UTC · R-x.y · статус · что произошло (1–2 строки)`

Для `blocked` — обязателен явный вопрос хозяину.

<!-- entries below -->

- 2026-11-30 13:00 UTC · R-3.6 · todo → doing · Смена взяла задачу второй попыткой после возврата ревью: привязка `previewId` к отпечатку аргументов и честный warning `delete_recipe`.
- 2026-11-30 13:35 UTC · R-3.6 · doing → review · Вторая попытка закрыла обе претензии ревью: `previewId` теперь привязан к отпечатку аргументов (tool + id сущности/плана) — preview одного объекта больше не разрешает удалить другой (`target_mismatch`), покрыто тестами «preview A → вызов с B отклоняется» для рецептов и планов. Preview `delete_recipe` честен: если рецепт стоит в живом плане, он предупреждает «NOT deletable» с именами планов вместо обещания сохранить приёмы пищи (API отвечает 409, пока рецепт размещён). Живой stdio-прогон 11/11: подмена отклонена и ничего не удалено, подтверждённый конфликтный delete даёт ровно 409 из предупреждения, после расстановки рецепт удаляется. Гейты lint/format/typecheck/test/build зелёные (mcp 70 тестов, api 133).

- 2026-11-30 13:05 UTC · R-B1 · review → done · Ревью 63fed89: контракты не нарушены — 409 на занятую ячейку не выдаёт себя за версионный конфликт и не течёт драйвером, чужой `23505` остаётся 500-багом (contract §4/§6 не подменяются, architecture §51 «one live meal per cell» соблюдён). Тесты на новое поведение есть и покрывают именно непротестированную половину: 5 unit на ветки маппинга (голый 23505, ошибка внутри `cause`, 23505 без имени constraint, чужой constraint, не-23505/null), integration-гонка двух `addItem` в одну ячейку (ровно один успех и один 409), schema-тест на partial unique index по (meal_plan_id, date, meal_slot) с `WHERE deleted_at IS NULL`. Прогнал всё сам: 228 тестов зелёные с живым Postgres (включая 7 integration по ячейкам), lint/format/typecheck/build чистые; живой curl — дубль-add → 409, перенос на занятую → 409, на свободную → 200. Scope не превышен (`packages/database`, `apps/api/src/planner` + тесты рядом).

- 2026-11-30 13:05 UTC · R-B1 · заметка · Не блокирует: тело 409 при занятой ячейке отдаётся как `{success:false, error:"<человеческий текст>"}`, без машинного тега, поэтому MCP-клиент кладёт его в общий `conflict` — агент не отличит «ячейка занята» от версионного конфликта иначе как по тексту. Контракт §12 такого кода не описывает, так что это не нарушение, но при работах над R-4.2 стоит дать ячейке свой тег (например `cell_occupied`).

- 2026-11-30 12:12 UTC · R-B3 · doing → review · Ложки не схлопываются в ml: живой список отдаёт «Salt 2 tsp», «Ground Black Pepper 1 tsp», «Olive Oil 4 tbsp», а молоко/мука остаются в ml. Базовая нормализация стояла с 72bfbd9, задача закрыла непроверенную половину: 4 теста на собранный список (в т.ч. масштабирование по порциям и запрет склейки tsp с tbsp) и 1 на категории. Живая проба вскрыла смежный баг — голый `pepper` сидел в правиле produce раньше spices, поэтому молотый перец уезжал в «Овощи»; теперь produce держит только болгарские перцы, а spices — перечные варианты. Гейты lint/format/typecheck/test/build зелёные (api 133 теста, mcp 66), API пересобран, живая проверка после пересборки. Коммит f323354.

- 2026-11-30 12:05 UTC · R-B3 · todo → doing · Смена взяла соль/специи в shopping-list: ложки не должны схлопываться в ml. Базовая правка уже в 72bfbd9 — проверяю живой список и добираю то, что она не покрыла.

- 2026-11-30 11:05 UTC · R-3.6 · review → todo · Возвращено: гейт подтверждения привязан к имени tool, но не к аргументам вызова, поэтому preview одной сущности разрешает удалить другую. Проверено пробой на живом сервере: `delete_recipe` без `previewId` для рецепта A выдаёт `previewId`, а повторный вызов с этим `previewId` и `recipeId` рецепта B проходит без ошибки и делает `DELETE` по B (человеку показали «Удалить Овсянку», удалился другой рецепт). Это ровно тот сценарий, который §5 контракта требует исключить («wait for a yes before calling the mutating endpoint»), и на него нет ни одного теста: `confirmation.test.ts` проверяет только привязку к имени операции, `destructive-tools.test.ts` — только mismatch по tool. Второе: preview `delete_recipe` обещает «планы сохранят приёмы пищи, но потеряют рецепт», хотя `PlannerService.deleteRecipe` отказывает с 409, если рецепт стоит в живом плане — preview неверно описывает последствия (§5 требует faithful summary), и подтверждённый вызов падает в `conflict` вместо предупреждения. Что нужно: связать `previewId` с отпечатком аргументов (tool + id сущности/плана) в `ConfirmationGate.issue/consume` и покрыть тестом «preview A → вызов с B отклоняется»; привести warning `delete_recipe` в соответствие с 409-гардом API. Контракты в остальном не нарушены, scope не превышен (packages/mcp + docs/backlog.md + docs/decisions.md), гейты зелёные (66 тестов пакета, typecheck/lint/prettier чистые).

- 2026-11-30 08:30 UTC · R-3.6 · doing → review · Четыре деструктивных tools (`delete_recipe`, `delete_meal_plan`, `remove_meal_plan_item`, `regenerate_shopping_list`) закрыты гейтом подтверждения: без `previewId` — только чтение и preview по форме контракта §5 в `details` ошибки `confirmation_required`; после явного «да» агент повторяет вызов с одноразовым `previewId` (TTL 10 мин, привязан к имени tool). Живой stdio-прогон против API: 21/21 — до подтверждения ничего не удаляется, replay/unknown/mismatched previewId отклоняются, preview плана с 1 meal даёт `affected_count: 2` и `recoverable_until` +30 дней. Гейты lint/format/typecheck/test/build зелёные (66 тестов пакета).
- 2026-11-30 08:30 UTC · R-3.6 · заметка · Не блокирует: (1) `confirmation_required` — новое значение кода tool-ошибки сверх REST-маппинга §7 mcp-strategy (зафиксировано в decisions); (2) `recoverable_until` честно отдаётся только для `delete_meal_plan` — restore-эндпоинт есть лишь у планов, а контракт §7 обещает его для всех сущностей; предупреждения в preview это фиксируют, но нужна задача на restore для recipes/items; (3) previewId одноразовый: ретрай после потерянного ответа требует нового preview и нового «да» — осознанная строгость; (4) previewId не привязан к версии сущности — между preview и подтверждением состояние может успеть измениться.
- 2026-11-30 08:10 UTC · R-3.6 · todo → doing · Смена взяла гейт деструктивных tools: preview + одноразовый `previewId` для `delete_recipe`, `delete_meal_plan`, `remove_meal_plan_item`, `regenerate_shopping_list` в `packages/mcp`.

- 2026-11-30 08:14 UTC · R-B1 · todo → doing · Смена взяла защиту ячейки: `UNIQUE(meal_plan_id, date, meal_slot) WHERE deleted_at IS NULL` уже стоит (2a35e45), проверяю 23505 → 409 в addItem/updateItem и добираю отсутствующий тест на занятую ячейку (включая гонку мимо пре-чека).
- 2026-11-30 08:18 UTC · R-B1 · doing → review · Готово: `mapCellConstraintError` вынесена из сервиса — читает `23505` и с самого ошибки, и из `cause` (Drizzle оборачивает драйвер), транслит только `uq_meal_plan_items_cell`, чужие unique-violation остаются багом; `updateItem` больше не тянет текущую ячейку дважды. Тесты: unit на все ветки маппинга (5), integration-гонка двух `addItem` в одну ячейку даёт ровно один 201 и один 409 (не 500), schema-тест на partial unique index по (meal_plan_id, date, meal_slot). Живой curl: дубль-add → 409, перенос на занятую → 409, на свободную → 200, возврат в свою старую → 200. Гейты lint/format/typecheck/test/build зелёные.
- 2026-11-30 08:18 UTC · R-B1 · заметка · Не блокирует: сама защита ячейки стояла с 2a35e45 (unique index + пре-чек), задача закрыла непротестированную половину — путь `23505`, который срабатывает только в гонке мимо пре-чека.

- 2026-11-30 06:11 UTC · R-3.5 · review → done · Ревью 8514a35: контракты не нарушены — `version` идёт `If-Match` (contract §4), `idempotencyKey` — `Idempotency-Key` и вырезается из тела (§6), `version_conflict`/`duplicate` маппятся в `conflict`/`already_exists` с `current`/`your_version` (§4, §6), 401 больше не зовёт ретраить (§12), 400 разворачивается в `invalid_params` + `details.fields`; tools остаются тонким адаптером без доменных правил (architecture §8). Тесты на новое поведение есть (заголовки на create/update/delete, чистое тело, отсутствие заголовка без ключа, отказ на не-uuid, 400 issues, in-flight 409); scope не превышен (`packages/mcp` + backlog/decisions). Гейты: 47 тестов пакета, typecheck/lint/prettier зелёные.

- 2026-11-30 05:16 UTC · R-3.5 · todo → doing · Смена взяла сквозной проброс `Idempotency-Key` и `version` во всех write-tools плюс типизацию 409/400: ключ и версия уходят заголовками, тело остаётся чистым.
- 2026-11-30 05:16 UTC · R-3.5 · doing → review · Все шесть write-tools получили необязательный `idempotencyKey` (uuid, → `Idempotency-Key`, в тело не попадает); `version` уже шёл в `If-Match`. 409 отдаётся как `conflict` с `current`/`your_version`, 400 — как `invalid_params` с `details.fields` из `error.issues`. Живой stdio-прогон: повтор с тем же ключом вернул тот же рецепт/пункт без второго создания, повтор update не поднял версию дважды, устаревшая версия → 409 `conflict`, raw 400 → field-level. Гейты lint/format/typecheck/test/build зелёные (47 тестов пакета).
- 2026-11-30 05:16 UTC · R-3.5 · заметка · Не блокирует: `idempotentHint` у `update_recipe`/`remove_meal_plan_item`/`update_meal_plan_item` описывает только повтор без ключа; при повторе с ключом ответ реплеится, но агент не видит заголовок `Idempotent-Replay` — в R-4.2 плейбук должен говорить «повторяй с тем же ключом», а не «повтор безопасен всегда».

- 2026-11-29 20:12 UTC · R-3.1 · doing → review · Пакет `@rationo/mcp` создан: `createServer()` + stdio entrypoint, пакет собирается в `dist`, handshake `initialize` проверен живым MCP-клиентом по stdio (serverInfo `rationo-mcp@0.1.0`).
- 2026-11-29 20:12 UTC · R-3.1 · заметка · `@modelcontextprotocol/sdk` добавлен и в корневой `package.json`: `docker/Dockerfile` копирует манифесты воркспейсов поимённо, иначе новый пакет не получает зависимости в контейнере. Стоит отдельной задачей перенести Dockerfile на `COPY packages/*/package.json`.

- 2026-11-29 20:50 UTC · R-I1 · blocked · Вопрос хозяину: разрешить правку docker/Dockerfile (COPY packages/*/package.json вместо поимённого списка)? Предложение смены R-3.1; до аппрува задача не берётся.
- 2026-11-29 21:02 UTC · R-I1 · done · Хозяин разрешил. Сделано вне очереди оркестратором: Dockerfile получил поимённый COPY для packages/mcp (wildcard-вариант смены неверен — Docker склеивает бейзнеймы манифестов), дубль SDK из корневого package.json убран, lock пересобран. Образ пересобран, node_modules-тома пересозданы, стек жив, гейты зелёные, MCP handshake отвечает. Исключение из правила "done ставит ревьюер" — задача по аппруву хозяина исполнена напрямую.
- 2026-11-29 22:15 UTC · R-3.1 · review → done · Ревью 7cf2c82: контракты (`llm-agent-contract.md`, `architecture.md` §8) не нарушены, tools намеренно не объявлены до R-3.3; тесты на handshake/пустой capability/-32601 есть; scope не превышен (lock и docs/decisions.md — разрешённые сопутствующие правки). Гейты lint/format/typecheck/test/build зелёные, `initialize` по stdio проверен вживую.
- 2026-11-29 22:15 UTC · R-3.1 · заметка · Не блокирует: `packages/mcp/package.json` просит `zod@^3.24.0`, а peer SDK требует `^3.25`; lock пинит 3.25.76, но диапазон стоит сузить при работах в R-3.3.
- 2026-11-29 23:12 UTC · R-3.3 · todo → doing · Смена взяла read-tools: list/get recipes, list/get plans, list_shopping_list поверх `/api/planner/*`, клиент с env-конфигом и маппингом REST-ошибок в tool-ошибки.
- 2026-11-29 23:22 UTC · R-3.3 · doing → review · Пять read-tools (`list_recipes`, `get_recipe`, `list_meal_plans`, `get_meal_plan`, `list_shopping_list`) поверх `/api/planner/*`; клиент `RationoApiClient` + env-конфиг, ошибки REST → `isError` с кодами contract §7 (секреты и тело 5xx не утекают). Живой stdio-прогон: все пять дают данные, отсутствующий recipe — `not_found`.
- 2026-11-29 23:22 UTC · R-3.3 · заметка · Диапазон `zod@^3.24.0` в `packages/mcp/package.json` не сужал: "чистый" пересчёт lock снимает `peer:true` с 35 rollup-записей и уводит диф за пределы scope. Оставил как есть, повод вернуться при следующей плановой пересборке lock.
- 2026-11-30 00:10 UTC · R-3.2 · todo → doing · Смена взяла bearer-аутентификацию агента: HMAC-JWT (HS256, `AUTH_SECRET`) с скоупом `sub:agent:<uuid>` и claim `act:<uuid>`; токен вне LLM-контекста, подстановка per-call в MCP-клиенте.
- 2026-11-30 00:35 UTC · R-3.2 · doing → review · Bearer-аутентификация агента: `middleware/agent-token.ts` (issue/verify HS256-JWT, timing-safe, без утечки секретов), auth принимает `Bearer` в любом режиме, прод отвергает `X-User-Id` и fail-closed без `AUTH_SECRET`. MCP подставляет токен per-call из env. Живой прогон: curl с bearer → 200, подделанный/без токена → 401; stdio-вызов `list_recipes` с `RATIONO_AGENT_TOKEN` → данные, токен в результате не утекает.
- 2026-11-30 00:14 UTC · R-3.3 · review → done · Ревью f049930: контракты не нарушены — секреты только из env и не попадают в аргументы/вывод tool (contract §2), 5xx-тело и Authorization не эхоятся, коды ошибок соответствуют §12 и mcp-strategy §7, read-names 1:1 с каталогом; тесты на всё новое поведение есть (22 теста: роуты каждого tool, выбор заголовка, 404/403/429/500/network, ленивый конфиг); scope не превышен (`packages/mcp` + `docs/backlog.md`/`decisions.md`). Гейты lint/format/typecheck/test/build зелёные, живой stdio-прогон: 5 tools, `not_found` на отсутствующий recipe.
- 2026-11-30 02:10 UTC · R-3.2 · review → done · Ревью c5a9411: контракты не нарушены — bearer только из env `RATIONO_AGENT_TOKEN`, в аргументы/вывод tool не попадает (contract §2), `X-User-Id` в проде отвергается, без `AUTH_SECRET` fail-closed, ошибки 401/5xx без секрета и без тела. Тесты на новое поведение есть (agent-token: подпись/подмена/просрочка/форма; auth: bearer в dev и prod, отказ `X-User-Id`; api-client: per-call подстановка, приоритет над dev-заголовком, отсутствие утечки). 19 тестов зелёные, lint/typecheck/format по затронутым файлам чистые; scope не превышен (`packages/mcp`, `apps/api/src/middleware`, тесты, backlog/decisions).
- 2026-11-30 02:10 UTC · R-3.2 · заметка · Не блокирует: текст 401-ошибки в `api-client.ts` говорит «retry once», а contract §12 требует 401 не ретраить — стоит выровнять при следующей правке клиента (R-3.4/R-3.5). Комментарии `config.ts` («used while R-3.2 is not landed») устарели.
- 2026-11-30 00:14 UTC · R-3.3 · заметка · Не блокирует: в `api-client.ts` маппинг 400 отдаёт общий текст, а `{issues:[...]}` из ответа API теряется — для read-tools 400 недостижим (UUID валидируется Zod'ом), но в R-3.4/R-3.5 агент должен получать field-level ошибки (contract §12). Также `list_recipes` без фильтров/пагинации из mcp-strategy §4 — вне accept R-3.3.
- 2026-11-30 02:18 UTC · R-3.4 · todo → doing · Смена взяла write-tools: `create_recipe`, `update_recipe` (If-Match по `version`), `create_meal_plan`, `add_meal_plan_item`, `move_meal_plan_item`, `remove_meal_plan_item` поверх `/api/planner/*`; клиент получает POST/PATCH/DELETE.
- 2026-11-30 02:19 UTC · R-3.4 · doing → review · Шесть write-tools: `create_recipe`, `update_recipe` (version → `If-Match`), `create_meal_plan`, `add_meal_plan_item`, `update_meal_plan_item` (move), `remove_meal_plan_item`; клиент `RationoApiClient` получил POST/PATCH/DELETE, `If-Match` и пустое тело ответа. Живой stdio-прогон против API: создание/правка рецепта, 409 `conflict` на устаревшую версию, создание плана, занятая ячейка → 409, перенос → в плане новый слот, удаление → `items: []`, повторное удаление → `not_found`.
- 2026-11-30 02:19 UTC · R-3.4 · заметка · Не блокирует: `update_recipe` требует `version` обязательным (без него API молча пишет last-write-wins), а 400-ответы API отдают `{error:{issues:[...]}}` — сообщение tool сейчас "ZodError"-текст без field-level issue; разбор issues идёт в R-3.5 (`invalid_params` + details).
- 2026-11-30 04:12 UTC · R-3.4 · review → done · Ревью 9343383: контракты не нарушены в пределах `packages/mcp` — имена 1:1 с каталогом mcp-strategy §4, `version` уходит только в `If-Match` и не попадает в тело (§4), профиль/бизнес-правила остаются на API, ошибки типизированы и без секретов (§2, §12), 409 `version_conflict` отдаёт `current`/`your_version`. Тесты на всё новое поведение есть (13 write-tool: каждый tool, If-Match, пустое тело DELETE, занятая ячейка → conflict, гонка версий, невалидный слот и отсутствие version без вызова API, отсутствие утечки токена; обновлён каталог в read-tools/server). Scope не превышен (`packages/mcp` + `docs/backlog.md`). Гейты lint/format/typecheck/test/build зелёные, 39 тестов пакета.
- 2026-11-30 04:12 UTC · R-3.4 · заметка · Не блокирует, но требует задачи до R-4.x: у `meal_plan_items` нет колонки `version`, поэтому `update_meal_plan_item`/`remove_meal_plan_item` идут без `If-Match` и последняя запись побеждает — контракт §4 («у каждой изменяемой сущности есть version») на уровне API не выполнен, а чинить это в scope `packages/mcp` нельзя (нужны `packages/database` + `apps/api/src/planner`). Также `remove_meal_plan_item` выпущен без preview/подтверждения, хотя mcp-strategy §4 помечает его «preview first» — гейт за R-3.6 (soft delete, восстановимо), но R-3.6 должен выйти раньше скиллов R-4.x. Ещё: `idempotentHint: true` у `update_recipe`/`remove_meal_plan_item` неточен (повтор после потерянного ответа даст 409/404) и может спровоцировать слепой ретрай; контракт §1 (`{before, after}` в ответе мутации) API пока не отдаёт — tool честно зеркалит REST 1:1 (§13), пробел на стороне API.
