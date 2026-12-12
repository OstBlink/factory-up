# ANALYTICS_PLAN — телеметрия Factory UP! в Яндекс Метрике

Счётчик: **114791789** · Код счётчика: `index.html` · Отправка: `send()` в `src/game/Telemetry.ts` (`ym(114791789, 'reachGoal', событие, параметры)`) · Версия: `GAME_VERSION`.

## Вопросы

Практика предлагает вопросы про попытки и поражение. В фабрике нет поражения и отдельных попыток (прогресс сохраняется), поэтому вопросы адаптированы под жанр.

| # | Вопрос | Как ответить по событиям |
|---|---|---|
| 1 | Сколько человек начали игру? | Посетители с целью `game_start` (`mode: new`) |
| 2 | На какой минуте выходят из игры? | `play_time_sec` у последнего `session_hidden` визита |
| 3 | Какого этапа достигли? | `level`, `phase`, `tutorial` у `session_hidden`; цели `level_up`, `phase_changed` |
| 4 | На каком задании проводят больше всего времени? | `goal_sec` у `goal_completed`; для брошенного задания — `goal_item` и `goal_sec` у `session_hidden` |
| 5 | Возвращаются ли после первого выхода? | `session_start` с `session_number` ≥ 2; отчёт Метрики «Новые и вернувшиеся» |

Дополнительно: какие улучшения выбирают (`upgrade_selected` → `upgrade_id`), нужен ли справочник (`recipe_book_opened`), где бросают обучение (последний `tutorial_step`).

## Карта событий (13 целей, тип «JavaScript-событие», условие «совпадает»)

| Событие | Когда отправляется | Параметры |
|---|---|---|
| `session_start` | открыта страница или возврат после 30+ минут | `has_save`, `reason` (`open`/`return`), `session_number` |
| `game_start` | началась игра (новая или продолжение) | `mode` (`new`/`continue`), `level`, `phase` |
| `tutorial_step` | пройден шаг обучения | `step`, `play_time_sec` |
| `building_placed` | поставлено производственное здание | `building`, `level`, `play_time_sec` |
| `goal_completed` | выполнено задание базы | `item`, `tier`, `amount`, `goal_sec`, `level`, `play_time_sec` |
| `level_up` | новый уровень | `level`, `play_time_sec` |
| `upgrade_selected` | выбрана карточка улучшения | `upgrade_id`, `level`, `phase`, `play_time_sec` |
| `phase_changed` | началась фаза 2 (одна смена за игру — это и есть «phase_2_reached») | `phase`, `level`, `play_time_sec` |
| `recipe_book_opened` | открыт справочник рецептов | `level` |
| `restart` | подтверждён рестарт из паузы | `level`, `phase`, `play_time_sec` |
| `session_hidden` | вкладку скрыли, свернули или закрывают | `session_sec`; во время игры также `play_time_sec`, `level`, `phase`, `tutorial`, `goal_item`, `goal_delivered`, `goal_amount`, `goal_sec` |
| `session_resumed` | вернулись быстрее чем за 30 минут | `away_sec` |
| `session_end` | вернулись позже чем через 30 минут | `session_sec`, `reason: timeout` |

**Общий контекст:** в каждой цели — `game_version`. Идентификатор игрока — SHA-256 от случайного `player_id` (`setUserID` и `userParams.UserID`), сам `player_id` не отправляется.

**Вместо `run_id`:** отдельных попыток в игре нет. Сессию в Метрике задаёт визит (тайм-аут 30 минут совпадает с `SESSION_TIMEOUT_SEC`), игрока — `UserID`.

**Персональные данные не собираются.** Вебвизор и карта кликов выключены.

## Ожидаемый порядок

Первая игра:

```
session_start (session_number: 1)
game_start (mode: new)
building_placed (drill) → tutorial_step (1)
tutorial_step (2)          ← первая доставка на базу
goal_completed             ← первое задание
tutorial_step (3)
level_up → upgrade_selected
… goal_completed / level_up / upgrade_selected …
phase_changed (phase: 2)   ← уровень 6
session_hidden
```

Рестарт: `restart` → `game_start (mode: new)`. `session_start` не повторяется.
Перезагрузка страницы: `session_start` (`session_number` +1) → `game_start (mode: continue)`.

## Результаты проверки

| Проверка | Результат |
|---|---|
| Код счётчика на публичной странице | выполнено: есть, скрипт Метрики загружается (проверено 01.12.2026) |
| Цели в собранном JS | выполнено: вызов `reachGoal` и список целей в сборке |
| Доставка из публичной версии (`?_ym_debug=1`) | выполнено: 01.12.2026: `session_start` (`session_number: 4`), `game_start` (`mode: new`), `goal_completed` (`iron_ore`, `goal_sec: 16`), `session_hidden` (`play_time_sec: 19`, `tutorial: 2`) — все с параметрами |
| Цели в настройках Метрики | выполнено: созданы все 13 |
| Данные в отчёте «Конверсии» | не выполнено: приложить снимок |
| Перезапуск: `restart` → `game_start` | не выполнено: проверить в отладке Метрики |

## Домашняя работа: первые реальные данные (не выполнено)

- Период сбора: ______ · Версия игры: ______
- Приглашено тестировщиков: ______
- Посетителей в Метрике за период: ______
- Снимок отчёта: ______
- Воронка (после лекции 10), единица подсчёта — посетители:
  `game_start` → `tutorial_step 2` → `goal_completed` → `level_up` → `phase_changed`
- Три гипотезы по первым данным:
  1. ______
  2. ______
  3. ______
