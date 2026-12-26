// Сохранение и загрузка: состояние мира целиком сериализуется в JSON и хранится в localStorage.
// Любая ошибка (нет доступа, битые данные, другая версия) — просто новая игра, без падения.

import { SAVE_KEY, SAVE_VERSION } from '../balance';
import { learnGoalItem } from './Goals';
import { clampUpgrades, skillPointsNeeded } from './Progression';
import { TUTORIAL } from './Tutorial';
import { World } from './World';
import type { Entity, Goal, ItemId, MovingItem } from './types';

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
  /** Старое: сколько выборов улучшений не сделано (до дерева навыков). Переводится в очки навыков. */
  pendingLevelUps?: number;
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
  skillPoints?: number;
  goalsDone?: number;
  /** Версия шагов обучения: в версии 1 шаг 3 означал «обучение пройдено». */
  tutorialRev?: number;
  /** Флаги достижений мира: id → игровое время выполнения. */
  achieved?: Record<string, number>;
}

/** Текущая версия шагов обучения (см. Tutorial.ts). */
const TUTORIAL_REV = 2;

export function saveGame(world: World, camera: CameraState | null): void {
  const data: SaveData = {
    version: SAVE_VERSION,
    level: world.level,
    xp: world.xp,
    upgrades: world.upgrades,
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
    skillPoints: world.skillPoints,
    goalsDone: world.goalsDone,
    tutorialRev: TUTORIAL_REV,
    achieved: Object.fromEntries(world.achieved),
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
    clampUpgrades(world);
    // До дерева навыков за уровень давался один выбор — несделанные выборы становятся очками.
    world.skillPoints = data.skillPoints ?? data.pendingLevelUps ?? 0;
    // Лишние очки (больше, чем стоит вся оставшаяся прокачка) не нужны — например, после ребаланса цен.
    world.skillPoints = Math.min(world.skillPoints, skillPointsNeeded(world));
    // В старых сохранениях нет startedAt: отсчёт времени на задание начинаем с момента загрузки.
    world.goal = { ...data.goal, startedAt: data.goal.startedAt ?? data.playTime ?? 0 };
    world.tutorial = data.tutorial ?? 0;
    const oldTutorial = (data.tutorialRev ?? 1) < TUTORIAL_REV;
    if (oldTutorial && world.tutorial >= 3) world.tutorial = TUTORIAL.done;
    // В старых сохранениях счётчика заданий нет. Обучение пройдено — обучающее задание (второе) позади;
    // не пройдено — игрок ещё в начале, и второе задание должно быть обучающим (слитки).
    // Настоящее число неизвестно, поэтому берём минимум — иначе выдались бы достижения за 10, 25, 50 заданий.
    world.goalsDone = data.goalsDone ?? (world.tutorial === TUTORIAL.done ? 2 : 0);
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
    for (const [id, sec] of Object.entries(data.achieved ?? {})) world.achieved.set(id, sec);
    for (const e of data.entities) world.addEntity(upgradeEntity(e));
    return { world, camera: data.camera ?? null };
  } catch (err) {
    console.warn('Сохранение повреждено, начинаем новую игру', err);
    return null;
  }
}

/** Поля сущностей, появившиеся позже: в старых сохранениях их нет. */
function upgradeEntity(e: Entity): Entity {
  if (e.kind === 'machine') e.nextOut ??= 0;
  if (e.kind === 'belt') e.color ??= 0;
  // Раньше у входа объединителя был один слот (предмет или null), теперь — очередь.
  if (e.kind === 'merger') {
    const old = e.slots as unknown as (MovingItem | MovingItem[] | null)[];
    e.slots = old.map((s) => (Array.isArray(s) ? s : s ? [s] : []));
  }
  return e;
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
