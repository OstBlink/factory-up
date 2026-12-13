// Сохранение и загрузка: состояние мира целиком сериализуется в JSON и хранится в localStorage.
// Любая ошибка (нет доступа, битые данные, другая версия) — просто новая игра, без падения.

import { SAVE_KEY, SAVE_VERSION } from '../balance';
import { learnGoalItem } from './Goals';
import { rollUpgradeChoices } from './Progression';
import { World } from './World';
import type { Entity, Goal, ItemId } from './types';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

interface SaveData {
  version: number;
  level: number;
  xp: number;
  upgrades: Record<string, number>;
  pendingLevelUps: number;
  upgradeChoices: string[] | null;
  goal: Goal;
  tutorial: number;
  playTime: number;
  phase: number;
  nextId: number;
  nextItemId: number;
  entities: Entity[];
  camera: CameraState | null;
  /** Поля ниже появились позже — в старых сохранениях их нет. */
  money?: number;
  currencyRetired?: boolean;
  knownItems?: ItemId[];
  destroyedObstacles?: number[];
}

export function saveGame(world: World, camera: CameraState | null): void {
  const data: SaveData = {
    version: SAVE_VERSION,
    level: world.level,
    xp: world.xp,
    upgrades: world.upgrades,
    pendingLevelUps: world.pendingLevelUps,
    upgradeChoices: world.upgradeChoices,
    goal: world.goal,
    tutorial: world.tutorial,
    playTime: world.playTime,
    phase: world.phase,
    nextId: world.nextId,
    nextItemId: world.nextItemId,
    entities: [...world.entities.values()],
    camera,
    money: world.money,
    currencyRetired: world.currencyRetired,
    knownItems: [...world.knownItems],
    destroyedObstacles: [...world.destroyedObstacles],
  };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch (err) {
    console.warn('Не удалось сохранить игру', err);
  }
}

export function loadGame(): { world: World; camera: CameraState | null } | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as SaveData;
    if (data.version !== SAVE_VERSION || !Array.isArray(data.entities) || !data.goal) return null;

    const world = new World();
    world.level = data.level;
    world.xp = data.xp;
    world.upgrades = data.upgrades ?? {};
    world.pendingLevelUps = data.pendingLevelUps ?? 0;
    world.upgradeChoices = data.upgradeChoices ?? null;
    // В старых сохранениях нет startedAt: отсчёт времени на задание начинаем с момента загрузки.
    world.goal = { ...data.goal, startedAt: data.goal.startedAt ?? data.playTime ?? 0 };
    world.tutorial = data.tutorial ?? 0;
    world.playTime = data.playTime ?? 0;
    world.phase = data.phase ?? 1;
    world.nextId = data.nextId;
    world.nextItemId = data.nextItemId;
    world.money = data.money ?? 0;
    world.currencyRetired = data.currencyRetired ?? false;
    // В старых сохранениях знания нет: считаем знакомой цепочку текущего задания.
    for (const item of data.knownItems ?? []) world.knownItems.add(item);
    learnGoalItem(world, world.goal.item);
    for (const index of data.destroyedObstacles ?? []) world.clearObstacle(index);
    for (const e of data.entities) world.addEntity(e);
    if (world.pendingLevelUps > 0 && !world.upgradeChoices) world.upgradeChoices = rollUpgradeChoices(world);
    return { world, camera: data.camera ?? null };
  } catch (err) {
    console.warn('Сохранение повреждено, начинаем новую игру', err);
    return null;
  }
}

export function hasSave(): boolean {
  try {
    return localStorage.getItem(SAVE_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // нет доступа к хранилищу — нечего удалять
  }
}
