// Телеметрия: игровые события с параметрами — основа для будущих метрик (лекция 9).
// События копятся в памяти (видны в отладочной панели F1) и в dev-режиме пишутся в консоль.
// События из METRIKA_GOALS отправляются в Яндекс Метрику как цели — см. send().
//
// Схема событий (snake_case, параметры — состояние игры в момент события):
//   session_start      {has_save, reason: open|return, session_number} — начало сессии: игра открыта или игрок вернулся после долгого перерыва
//   game_start         {mode: new|continue, level, phase}          — началась попытка
//   tutorial_step      {step, play_time_sec}                       — пройден шаг обучения
//   building_placed    {building, level, play_time_sec}            — поставлено здание (не лента)
//   level_up           {level, points, play_time_sec}              — новый уровень (points — сколько дали очков навыков)
//   skill_tree_opened  {level, skill_points}                       — открыто дерево навыков
//   upgrade_selected   {upgrade_id, level, phase, play_time_sec, skill_points_left} — куплена секция улучшения
//   goal_completed     {item, tier, amount, goal_sec, level, play_time_sec} — выполнено задание базы (goal_sec — сколько на него ушло)
//   phase_changed      {phase, level, play_time_sec}               — началась новая фаза
//   recipe_book_opened {level}                                     — открыт справочник рецептов
//   obstacle_cleared   {obstacle, cost, level, play_time_sec}      — снесено препятствие (номер в OBSTACLES)
//   currency_retired   {xp, level, play_time_sec}                  — снесены все препятствия, монеты стали опытом
//   artifact_found     {xp, level, play_time_sec}                  — «Археолог» нашёл артефакт
//   setting_changed    {setting: sound|quick_delete|quick_paint, value} — переключена настройка
//   achievement_unlocked {achievement_id, earned, total, play_time_sec} — получено достижение (только локально, не в Метрику)
//   perfectionist      {level, play_time_sec}                      — получены все достижения (100%)
//   restart            {level, phase, play_time_sec}               — рестарт из окна паузы
//   session_hidden     {session_sec, ...состояние игры}            — вкладку скрыли, свернули или закрывают
//   session_resumed    {away_sec}                                  — вернулись раньше SESSION_TIMEOUT_SEC: та же сессия
//   session_end        {session_sec, reason: timeout}              — вернулись позже: старая сессия закрывается, начинается новая
//
// Состояние игры в session_hidden (только если идёт игра, а не меню; его задаёт GameScene через setGameContext):
//   play_time_sec, play_time_bucket («0–1», «1–3», «3–5», «5–10», «10–20», «20+» минут), level, phase, tutorial,
//   goal_item, goal_delivered, goal_amount, goal_sec
//
// Какие вопросы закрывает схема:
//   сколько человек начали игру        — число разных player_id с game_start (mode: new);
//   на какой минуте выходят            — play_time_bucket (и play_time_sec) в последнем session_hidden сессии;
//   какой майлстоун достигли           — level / phase / tutorial там же;
//   на каком задании дольше всего      — goal_sec в goal_completed и (для брошенного задания) в session_hidden;
//   продолжают ли после первого выхода — есть ли у player_id session_start с session_number ≥ 2.
//
// Граница сессии. Закрытие вкладки браузер не обязан сообщать (на телефоне pagehide часто не приходит),
// а вот visibilitychange → hidden приходит всегда, в том числе перед закрытием. Поэтому:
//  - последний надёжный сигнал сессии — session_hidden; если после него событий нет, игру закрыли;
//  - вкладку скрыли ненадолго (переключились в мессенджер) — это та же сессия;
//  - скрыли дольше SESSION_TIMEOUT_SEC — по возвращении старая сессия завершается и начинается новая.

import { hasSave } from './sim/Save';

/** Версия сборки: правила баланса меняются, и данные разных версий нельзя смешивать. */
export const GAME_VERSION = '1.2.0';
/** Сколько секунд вкладка может быть скрыта, чтобы возвращение считалось той же сессией. */
export const SESSION_TIMEOUT_SEC = 30 * 60;
/**
 * Корзины игрового времени для play_time_bucket, в минутах: верхние границы корзин.
 * Метрика показывает числовой параметр как среднее, а по корзинам видно, сколько человек ушли на каждой минуте.
 */
const PLAY_TIME_BUCKETS_MIN = [1, 3, 5, 10, 20];

/** Корзина игрового времени: «0–1», «1–3», … «20+» (минуты). */
export function playTimeBucket(playTimeSec: number): string {
  const minutes = playTimeSec / 60;
  let lower = 0;
  for (const upper of PLAY_TIME_BUCKETS_MIN) {
    if (minutes < upper) return `${lower}–${upper}`;
    lower = upper;
  }
  return `${lower}+`;
}

/** Сколько последних событий держать в памяти. */
const MAX_RECENT = 50;
const PLAYER_ID_KEY = 'factory-player-id';
/** Сколько сессий было у этого игрока (на этом устройстве). */
const SESSION_COUNT_KEY = 'factory-session-count';

/** Номер счётчика Яндекс Метрики (тот же, что в index.html). */
const METRIKA_ID = 114791789;
/**
 * События, которые уходят в Метрику как цели (reachGoal). Цель с таким же идентификатором
 * должна быть заведена в настройках счётчика. Новую цель — сначала в Метрике, потом сюда.
 */
const METRIKA_GOALS: ReadonlySet<string> = new Set([
  'session_start', 'game_start', 'tutorial_step', 'building_placed', 'level_up', 'upgrade_selected', 'goal_completed',
  'phase_changed', 'recipe_book_opened', 'restart', 'session_hidden', 'session_resumed', 'session_end',
  'skill_tree_opened', 'obstacle_cleared', 'currency_retired', 'artifact_found', 'setting_changed', 'perfectionist',
]);

declare global {
  interface Window {
    /** Функция Метрики из index.html; её нет, если код счётчика убрали. */
    ym?: (id: number, method: string, ...args: unknown[]) => void;
  }
}

export type TelemetryParams = Record<string, string | number | boolean>;

export interface TelemetryRecord {
  event: string;
  /** Секунд от начала сессии. */
  t: number;
  session_id: string;
  player_id: string;
  game_version: string;
  params: TelemetryParams;
}

let sessionId = randomId();
let sessionStart = Date.now();
/** Когда вкладку скрыли (0 — сейчас видна). */
let hiddenAt = 0;
let playerId = '';
let started = false;
const recent: TelemetryRecord[] = [];
/** Снимок состояния игры для session_hidden (null — игра не идёт, например открыто меню). */
let gameContext: (() => TelemetryParams) | null = null;

/** GameScene сообщает, как снять состояние игры; null — сцена закрылась. */
export function setGameContext(provider: (() => TelemetryParams) | null): void {
  gameContext = provider;
}

/** Записать событие. */
export function track(event: string, params: TelemetryParams = {}): void {
  const record: TelemetryRecord = {
    event,
    t: Math.round((Date.now() - sessionStart) / 100) / 10,
    session_id: sessionId,
    player_id: getPlayerId(),
    game_version: GAME_VERSION,
    params,
  };
  recent.push(record);
  if (recent.length > MAX_RECENT) recent.shift();
  send(record);
}

/** Начало сессии: один раз за загрузку страницы. Дальше границы сессии следят за видимостью вкладки. */
export function startSession(hasSave: boolean): void {
  if (started) return;
  started = true;
  track('session_start', { has_save: hasSave, reason: 'open', session_number: nextSessionNumber() });
  document.addEventListener('visibilitychange', onVisibilityChange);
  void sendPlayerHash();
}

/**
 * Идентификатор игрока для Метрики: SHA-256 от player_id (сам player_id не отправляется).
 * Один и тот же игрок на этом устройстве всегда даёт один и тот же хеш.
 */
async function sendPlayerHash(): Promise<void> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(getPlayerId()));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    window.ym?.(METRIKA_ID, 'setUserID', hash);
    window.ym?.(METRIKA_ID, 'userParams', { UserID: hash });
  } catch {
    // crypto.subtle есть только на https и localhost — без него идентификатор не отправляем.
  }
}

/** Вкладку скрыли или вернули (см. «Граница сессии» в начале файла). */
function onVisibilityChange(): void {
  const now = Date.now();
  if (document.visibilityState === 'hidden') {
    hiddenAt = now;
    track('session_hidden', { session_sec: secondsBetween(sessionStart, now), ...gameContext?.() });
    return;
  }
  if (hiddenAt === 0) return;
  const awaySec = secondsBetween(hiddenAt, now);
  if (awaySec < SESSION_TIMEOUT_SEC) {
    track('session_resumed', { away_sec: awaySec });
  } else {
    // Длительность старой сессии — до момента, когда вкладку скрыли, а не до возвращения.
    track('session_end', { session_sec: secondsBetween(sessionStart, hiddenAt), reason: 'timeout' });
    sessionId = randomId();
    sessionStart = now;
    track('session_start', { has_save: hasSave(), reason: 'return', session_number: nextSessionNumber() });
  }
  hiddenAt = 0;
}

function secondsBetween(from: number, to: number): number {
  return Math.round((to - from) / 1000);
}

/** Последние события (новые в конце) — для отладочной панели. */
export function recentEvents(): readonly TelemetryRecord[] {
  return recent;
}

/** Отправка события: в dev-режиме — в консоль; события из METRIKA_GOALS — целью в Яндекс Метрику. */
function send(record: TelemetryRecord): void {
  if (import.meta.env.DEV) console.debug('[telemetry]', record.event, record.params);
  if (!METRIKA_GOALS.has(record.event)) return;
  // Параметры попадают в отчёт Метрики «Параметры визитов».
  const params = { ...record.params, game_version: record.game_version };
  try {
    window.ym?.(METRIKA_ID, 'reachGoal', record.event, params);
  } catch {
    // Метрика недоступна (блокировщик рекламы и т. п.) — игра работает и без неё.
  }
}

/** Псевдонимный идентификатор игрока: случайная строка в localStorage, никаких личных данных. */
function getPlayerId(): string {
  if (playerId) return playerId;
  try {
    playerId = localStorage.getItem(PLAYER_ID_KEY) ?? '';
    if (!playerId) {
      playerId = randomId();
      localStorage.setItem(PLAYER_ID_KEY, playerId);
    }
  } catch {
    playerId = 'no-storage';
  }
  return playerId;
}

/** Увеличить и вернуть счётчик сессий игрока: 1 — первый визит, 2 и больше — игрок вернулся. */
function nextSessionNumber(): number {
  try {
    const n = (Number(localStorage.getItem(SESSION_COUNT_KEY)) || 0) + 1;
    localStorage.setItem(SESSION_COUNT_KEY, String(n));
    return n;
  } catch {
    return 0; // нет доступа к хранилищу — номер неизвестен
  }
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
