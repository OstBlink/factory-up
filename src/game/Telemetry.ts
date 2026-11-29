// Телеметрия: игровые события с параметрами — основа для будущих метрик (лекция 9).
// Сейчас события никуда не отправляются: они копятся в памяти (видны в отладочной панели F1)
// и в dev-режиме пишутся в консоль. Подключить сервис аналитики — значит дописать одну функцию send().
//
// Схема событий (snake_case, параметры — состояние игры в момент события):
//   session_start      {has_save, reason: open|return}             — начало сессии: игра открыта или игрок вернулся после долгого перерыва
//   game_start         {mode: new|continue, level, phase}          — началась попытка
//   tutorial_step      {step, play_time_sec}                       — пройден шаг обучения
//   building_placed    {building, level, play_time_sec}            — поставлено здание (не лента)
//   level_up           {level, play_time_sec}                      — новый уровень
//   upgrade_selected   {upgrade_id, level, phase, play_time_sec}   — выбрана карточка
//   goal_completed     {item, tier, amount, level, play_time_sec}  — выполнено задание базы
//   phase_changed      {phase, level, play_time_sec}               — началась новая фаза
//   recipe_book_opened {level}                                     — открыт справочник рецептов
//   restart            {level, phase, play_time_sec}               — рестарт из окна паузы
//   session_hidden     {session_sec}                               — вкладку скрыли, свернули или закрывают
//   session_resumed    {away_sec}                                  — вернулись раньше SESSION_TIMEOUT_SEC: та же сессия
//   session_end        {session_sec, reason: timeout}              — вернулись позже: старая сессия закрывается, начинается новая
//
// Граница сессии. Закрытие вкладки браузер не обязан сообщать (на телефоне pagehide часто не приходит),
// а вот visibilitychange → hidden приходит всегда, в том числе перед закрытием. Поэтому:
//  - последний надёжный сигнал сессии — session_hidden; если после него событий нет, игру закрыли;
//  - вкладку скрыли ненадолго (переключились в мессенджер) — это та же сессия;
//  - скрыли дольше SESSION_TIMEOUT_SEC — по возвращении старая сессия завершается и начинается новая.

import { hasSave } from './sim/Save';

/** Версия сборки: правила баланса меняются, и данные разных версий нельзя смешивать. */
export const GAME_VERSION = '1.1.0';
/** Сколько секунд вкладка может быть скрыта, чтобы возвращение считалось той же сессией. */
export const SESSION_TIMEOUT_SEC = 30 * 60;
/** Сколько последних событий держать в памяти. */
const MAX_RECENT = 50;
const PLAYER_ID_KEY = 'factory-player-id';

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
  track('session_start', { has_save: hasSave, reason: 'open' });
  document.addEventListener('visibilitychange', onVisibilityChange);
}

/** Вкладку скрыли или вернули (см. «Граница сессии» в начале файла). */
function onVisibilityChange(): void {
  const now = Date.now();
  if (document.visibilityState === 'hidden') {
    hiddenAt = now;
    track('session_hidden', { session_sec: secondsBetween(sessionStart, now) });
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
    track('session_start', { has_save: hasSave(), reason: 'return' });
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

/** Здесь можно отправлять событие в сервис аналитики. Пока — только консоль в dev-режиме. */
function send(record: TelemetryRecord): void {
  if (import.meta.env.DEV) console.debug('[telemetry]', record.event, record.params);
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

function randomId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
