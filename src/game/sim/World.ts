// Состояние мира и команды игрока: карта, здания, ленты, опыт, задание.
// update() — один тик симуляции с фиксированным шагом (TICKS_PER_SECOND раз в секунду).

import {
  BASE_SIZE, BASE_X, BASE_Y, BUILDINGS, DEPOSITS, DEPOSIT_SIZE, MAP_H, MAP_W, OBSTACLES, TICKS_PER_SECOND,
} from '../balance';
import { markAchievement, updateAchievements } from './Achievements';
import { advanceLane, forEachItemIn, placeItems } from './Belts';
import { recolorChain, removeChain } from './BeltChain';
import { getRecipe, outputPorts, outsidePort, updateMachine } from './Buildings';
import { countDelivery, firstGoal, learnGoalItem } from './Goals';
import { updateJams } from './Jams';
import type { JamState } from './Jams';
import { updateBridge, updateMerger, updateSplitter } from './Logistics';
import { checkPlaceOverBelts } from './OverBelts';
import { addXp, beltCapacity, beltSpeed, buyUpgrade, checkPhase, demolishModifier, isUnlocked } from './Progression';
import { TUTORIAL, updateTutorial } from './Tutorial';
import { DX, DY, isMachineType, opposite, turnLeft, turnRight } from './types';
import type {
  Belt, Bridge, BuildingType, Cell, Dir, Entity, GameEvent, Goal, ItemId, MovingItem, PlaceCheck,
} from './types';

/** Тип клетки рельефа. */
export const TERRAIN_FREE = 0;
export const TERRAIN_ROCK = 1;
export const TERRAIN_WATER = 2;

export class World {
  // --- прогресс игрока ---
  level = 1;
  xp = 0;
  /** Сколько секций куплено у каждого улучшения дерева навыков. */
  upgrades: Record<string, number> = {};
  /** Очки навыков: даются за уровни, тратятся в дереве навыков (кнопка «Улучшения»). */
  skillPoints = 0;
  /** Открыто большое окно (дерево навыков или достижения) — игра идёт, но клавиши и клики по карте не работают. Не сохраняется. */
  upgradeMenuOpen = false;
  goal: Goal = firstGoal();
  /** Сколько заданий выполнено (второе задание фиксированное — для обучения). */
  goalsDone = 0;
  /** Последние выданные задания (не больше GOAL_REPEAT_MEMORY) — их стараемся не повторять. Не сохраняется. */
  readonly recentGoals: ItemId[] = [];
  /** Предметы, которые игрок уже встречал в заданиях (с цепочками) — от них зависит следующее задание. */
  readonly knownItems = new Set<ItemId>();
  /** Монеты за задания — тратятся на снос препятствий. */
  money = 0;
  /** Препятствий не осталось: монеты превращены в опыт, задания дают опыт вместо монет. */
  currencyRetired = false;
  /** Шаг обучения (см. TUTORIAL в Tutorial.ts). */
  tutorial = 0;
  /** Игровое время в секундах: растёт только во время тиков, поэтому пауза его не двигает. */
  playTime = 0;
  /** Текущая фаза игры (1, затем 2 по достижении уровня — см. checkPhase). */
  phase = 1;
  /** Флаги достижений этого мира: id → игровое время, когда условие выполнено (см. Achievements.ts). Сохраняются. */
  readonly achieved = new Map<string, number>();
  /** Когда снова проверять условия достижений (playTime). Не сохраняется. */
  achievementCheckAt = 0;
  /** «Археолог»: до этого момента (playTime) шанс найти артефакт не проверяется. Не сохраняется. */
  artifactReadyAt = 0;

  // --- карта ---
  readonly terrain = new Uint8Array(MAP_W * MAP_H);
  /** Индекс месторождения в клетке или -1. */
  readonly deposit = new Int8Array(MAP_W * MAP_H).fill(-1);
  /** Номер препятствия (индекс в OBSTACLES) в клетке или -1. Снесённые препятствия здесь уже -1. */
  readonly obstacle = new Int16Array(MAP_W * MAP_H).fill(-1);
  /** Номера снесённых препятствий (сохраняются). */
  readonly destroyedObstacles = new Set<number>();
  readonly cells: Cell[] = new Array<Cell>(MAP_W * MAP_H).fill(null);
  readonly entities = new Map<number, Entity>();

  /** События для сцен (сцена забирает и очищает). */
  events: GameEvent[] = [];
  /** Простой лент, упёршихся в здания (id ленты → состояние), см. Jams.ts. Не сохраняется. */
  readonly jams = new Map<number, JamState>();
  /** Растёт при любой постройке/удалении — так сцена узнаёт, что пора обновить картинку. */
  version = 0;

  nextId = 1;
  nextItemId = 1;
  /** Порядок обновления: сначала то, что ниже по течению, чтобы освободившееся место сразу занималось. */
  private order: Entity[] = [];
  private orderDirty = true;

  constructor() {
    OBSTACLES.forEach((o, index) => {
      const value = o.type === 'rock' ? TERRAIN_ROCK : TERRAIN_WATER;
      for (let y = o.y; y < o.y + o.h; y++) {
        for (let x = o.x; x < o.x + o.w; x++) {
          if (!this.inBounds(x, y)) continue;
          this.terrain[y * MAP_W + x] = value;
          this.obstacle[y * MAP_W + x] = index;
        }
      }
    });
    DEPOSITS.forEach((d, index) => {
      for (let y = d.y; y < d.y + DEPOSIT_SIZE; y++) {
        for (let x = d.x; x < d.x + DEPOSIT_SIZE; x++) this.deposit[y * MAP_W + x] = index;
      }
    });
    for (let y = BASE_Y; y < BASE_Y + BASE_SIZE; y++) {
      for (let x = BASE_X; x < BASE_X + BASE_SIZE; x++) this.cells[y * MAP_W + x] = 'base';
    }
    learnGoalItem(this, this.goal.item);
  }

  // ---------------------------------------------------------------------------
  // Чтение состояния
  // ---------------------------------------------------------------------------

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < MAP_W && y < MAP_H;
  }

  cellAt(x: number, y: number): Cell {
    if (!this.inBounds(x, y)) return null;
    return this.cells[y * MAP_W + x];
  }

  terrainAt(x: number, y: number): number {
    return this.inBounds(x, y) ? this.terrain[y * MAP_W + x] : TERRAIN_ROCK;
  }

  /** Номер препятствия в клетке или -1. */
  obstacleIndexAt(x: number, y: number): number {
    return this.inBounds(x, y) ? this.obstacle[y * MAP_W + x] : -1;
  }

  /** Сколько клеток занимает препятствие (только те, где оно ещё стоит). */
  obstacleCells(index: number): number {
    let count = 0;
    for (const v of this.obstacle) if (v === index) count++;
    return count;
  }

  /** Цена сноса препятствия: клетки × модификатор (улучшение «Дешёвый снос» его снижает). */
  demolishCost(index: number): number {
    return this.obstacleCells(index) * demolishModifier(this);
  }

  /** Сколько препятствий ещё стоит на карте. */
  obstaclesLeft(): number {
    const left = new Set<number>();
    for (const v of this.obstacle) if (v >= 0) left.add(v);
    return left.size;
  }

  depositAt(x: number, y: number): number {
    return this.inBounds(x, y) ? this.deposit[y * MAP_W + x] : -1;
  }

  beltSpeed(): number {
    return beltSpeed(this);
  }

  beltCapacity(): number {
    return beltCapacity(this);
  }

  newItemId(): number {
    return this.nextItemId++;
  }

  // ---------------------------------------------------------------------------
  // Тик симуляции
  // ---------------------------------------------------------------------------

  update(): void {
    this.playTime += 1 / TICKS_PER_SECOND;
    checkPhase(this);
    updateTutorial(this);
    if (this.orderDirty) this.rebuildOrder();

    // Запоминаем, где предметы были до тика, — рендер плавно ведёт их к новым позициям.
    for (const e of this.order) {
      if (e.kind === 'machine') continue;
      forEachItemIn(e, (mi) => {
        mi.px = mi.rx;
        mi.py = mi.ry;
      });
    }

    for (const e of this.order) {
      switch (e.kind) {
        case 'machine':
          updateMachine(this, e);
          break;
        case 'belt':
          updateBelt(this, e);
          break;
        case 'merger':
          updateMerger(this, e);
          break;
        case 'splitter':
          updateSplitter(this, e);
          break;
        case 'bridge':
          updateBridge(this, e);
          break;
      }
    }

    updateJams(this);
    updateAchievements(this);

    for (const e of this.order) {
      if (e.kind !== 'machine') placeItems(e);
    }
  }

  /** Предмет пришёл на базу. */
  deliver(item: ItemId): void {
    countDelivery(this, item);
    if (this.tutorial === TUTORIAL.belt) this.setTutorial(TUTORIAL.firstGoal);
  }

  setTutorial(step: number): void {
    if (step <= this.tutorial) return;
    this.tutorial = step;
    this.events.push({ type: 'tutorial', step });
  }

  // ---------------------------------------------------------------------------
  // Команды игрока
  // ---------------------------------------------------------------------------

  /** Можно ли поставить здание type с левым верхним углом (x, y). */
  checkPlace(type: BuildingType, x: number, y: number): PlaceCheck {
    const def = BUILDINGS[type];
    if (!isUnlocked(this, type)) return { ok: false, reason: `Откроется на уровне ${def.unlockLevel}` };

    for (let cy = y; cy < y + def.size; cy++) {
      for (let cx = x; cx < x + def.size; cx++) {
        if (!this.inBounds(cx, cy)) return { ok: false, reason: 'За краем карты' };
        const terrain = this.terrainAt(cx, cy);
        if (terrain === TERRAIN_ROCK) return { ok: false, reason: 'Здесь скалы' };
        if (terrain === TERRAIN_WATER) return { ok: false, reason: 'Здесь вода' };
        const cell = this.cellAt(cx, cy);
        if (cell === 'base') return { ok: false, reason: 'Здесь база' };
        if (cell !== null) return { ok: false, reason: 'Место занято' };
        // На месторождении можно ставить только бур: ни здания, ни ленты, ни логистику.
        if (type !== 'drill' && this.depositAt(cx, cy) >= 0) {
          return { ok: false, reason: 'Здесь месторождение — только для бура' };
        }
      }
    }

    if (type === 'drill') {
      // Бур ставится ровно на месторождение 3×3.
      const index = this.depositAt(x, y);
      const d = index >= 0 ? DEPOSITS[index] : null;
      if (!d || d.x !== x || d.y !== y) return { ok: false, reason: 'Бур ставится на месторождение' };
    }
    return { ok: true, reason: '' };
  }

  /** Ставит здание или логистический блок. Возвращает результат проверки места. */
  placeBuilding(type: BuildingType, x: number, y: number, dir: Dir): PlaceCheck {
    if (type === 'belt') return this.placeBelt(x, y, dir);
    const check = this.checkPlace(type, x, y);
    if (!check.ok) return check;

    const id = this.nextId++;
    let e: Entity;
    if (isMachineType(type)) {
      const index = this.depositAt(x, y);
      e = {
        kind: 'machine', id, type, x, y, size: BUILDINGS[type].size, dir,
        recipe: null, cycleRecipe: null,
        ore: type === 'drill' && index >= 0 ? DEPOSITS[index].ore : null,
        inBuf: {}, outBuf: [], busy: false, progress: 0, nextOut: 0,
      };
      if (type === 'drill' && e.ore === 'iron_ore' && this.tutorial === TUTORIAL.drill) this.setTutorial(TUTORIAL.belt);
      if (type === 'drill') markAchievement(this, 'firstDrill');
    } else if (type === 'merger') {
      e = { kind: 'merger', id, x, y, dir, slots: [[], [], [], []], items: [], next: 0 };
    } else if (type === 'splitter') {
      e = { kind: 'splitter', id, x, y, dir, items: [], next: 0 };
    } else {
      e = { kind: 'bridge', id, x, y, dir, h: [], v: [] };
    }
    this.addEntity(e);
    return check;
  }

  /** Ставит ленту цвета color. Если лента уже есть — меняет её направление и цвет (предметы остаются). */
  placeBelt(x: number, y: number, dir: Dir, color = 0): PlaceCheck {
    const cell = this.cellAt(x, y);
    if (cell !== null && cell !== 'base' && cell.kind === 'belt') {
      if (cell.dir !== dir || cell.color !== color) {
        cell.dir = dir;
        cell.color = color;
        for (const mi of cell.items) if (mi.from === dir) mi.from = opposite(dir);
        this.changed();
      }
      this.markColor(color);
      return { ok: true, reason: '' };
    }
    const check = this.checkPlace('belt', x, y);
    if (!check.ok) return check;
    this.addEntity({ kind: 'belt', id: this.nextId++, x, y, dir, color, items: [] });
    this.markColor(color);
    return check;
  }

  /** Перекрашивает ленту, не трогая её направление и предметы. Возвращает false, если ленты нет или цвет тот же. */
  recolorBelt(x: number, y: number, color: number): boolean {
    const cell = this.cellAt(x, y);
    if (cell === null || cell === 'base' || cell.kind !== 'belt' || cell.color === color) return false;
    cell.color = color;
    this.changed();
    this.markColor(color);
    return true;
  }

  /** Достижение «цветная лента»: лента построена или перекрашена не в стандартный цвет. */
  private markColor(color: number): void {
    if (color !== 0) markAchievement(this, 'colorBelt');
  }

  /**
   * Мост вместо ленты (новая лента пересекает старую): предметы старой ленты переезжают на мост
   * и едут дальше в том же направлении.
   */
  placeBridgeOver(x: number, y: number, dir: Dir): PlaceCheck {
    const cell = this.cellAt(x, y);
    if (cell === null || cell === 'base' || cell.kind !== 'belt') return { ok: false, reason: 'Здесь нет конвейера' };
    if (!isUnlocked(this, 'bridge')) return { ok: false, reason: `Мост откроется на уровне ${BUILDINGS.bridge.unlockLevel}` };
    const bridge: Bridge = { kind: 'bridge', id: this.nextId++, x, y, dir, h: [], v: [] };
    for (const mi of cell.items) {
      mi.from = opposite(cell.dir);
      mi.out = cell.dir;
      (cell.dir === 1 || cell.dir === 3 ? bridge.h : bridge.v).push(mi);
    }
    this.remove(x, y);
    this.addEntity(bridge);
    return { ok: true, reason: '' };
  }

  /** Быстрое удаление: вся цепочка лент от начала до конца (см. BeltChain.ts). Возвращает, сколько клеток убрано. */
  removeBeltChain(x: number, y: number): number {
    return removeChain(this, x, y);
  }

  /** Быстрый покрас: вся цепочка лент, в которую входит (x, y), становится цвета color. */
  recolorBeltChain(x: number, y: number, color: number): number {
    return recolorChain(this, x, y, color);
  }

  /**
   * Ставит постройку поверх лент (см. OverBelts.ts): ленты в её клетках убираются, а поток идёт
   * через постройку — направление dir совпадает с направлением ленты. Предметы на убранных лентах исчезают.
   */
  placeOverBelts(type: BuildingType, x: number, y: number, dir: Dir): PlaceCheck {
    const check = checkPlaceOverBelts(this, type, x, y, dir);
    if (!check.ok) return check;
    const size = BUILDINGS[type].size;
    for (let cy = y; cy < y + size; cy++) {
      for (let cx = x; cx < x + size; cx++) {
        const cell = this.cellAt(cx, cy);
        if (cell !== null && cell !== 'base' && cell.kind === 'belt') this.remove(cx, cy);
      }
    }
    return this.placeBuilding(type, x, y, dir);
  }

  /** Снести препятствие в клетке за монеты. Если препятствий не осталось — монеты превращаются в опыт. */
  demolish(x: number, y: number): PlaceCheck {
    const index = this.obstacleIndexAt(x, y);
    if (index < 0) return { ok: false, reason: 'Здесь нет препятствия' };
    const cost = this.demolishCost(index);
    if (this.money < cost) return { ok: false, reason: `Не хватает монет: снос стоит ${cost}, есть ${this.money}` };
    this.money -= cost;
    this.clearObstacle(index);
    this.events.push({ type: 'obstacleCleared', index, cost });
    if (this.obstaclesLeft() === 0) this.retireCurrency();
    return { ok: true, reason: '' };
  }

  /** Убирает препятствие с карты (и при сносе, и при загрузке сохранения). */
  clearObstacle(index: number): void {
    for (let i = 0; i < this.obstacle.length; i++) {
      if (this.obstacle[i] !== index) continue;
      this.obstacle[i] = -1;
      this.terrain[i] = TERRAIN_FREE;
    }
    this.destroyedObstacles.add(index);
    this.changed();
  }

  /** Все препятствия снесены: оставшиеся монеты — в опыт (1 монета = 1 опыт до множителя), дальше задания дают опыт. */
  private retireCurrency(): void {
    const xp = this.money;
    this.money = 0;
    this.currencyRetired = true;
    if (xp > 0) addXp(this, xp);
    this.events.push({ type: 'currencyRetired', xp });
  }

  /** Удаляет объект в клетке. Базу, скалы и воду удалить нельзя. Предметы внутри исчезают. */
  remove(x: number, y: number): boolean {
    const cell = this.cellAt(x, y);
    if (cell === null || cell === 'base') return false;
    this.entities.delete(cell.id);
    forEachCell(cell, (cx, cy) => {
      this.cells[cy * MAP_W + cx] = null;
    });
    this.changed();
    return true;
  }

  /** Выбор рецепта для здания с выбором рецепта. Входной буфер очищается, текущий цикл сбрасывается. */
  setRecipe(machineId: number, recipeId: string): void {
    const m = this.entities.get(machineId);
    if (!m || m.kind !== 'machine') return;
    const r = getRecipe(recipeId);
    if (!r || r.building !== m.type || m.recipe === recipeId) return;
    m.recipe = recipeId;
    m.cycleRecipe = null;
    m.inBuf = {};
    m.busy = false;
    m.progress = 0;
    this.changed();
  }

  /** Игрок покупает секцию улучшения в дереве навыков. */
  buyUpgrade(upgradeId: string): boolean {
    return buyUpgrade(this, upgradeId);
  }

  // ---------------------------------------------------------------------------
  // Служебное
  // ---------------------------------------------------------------------------

  /** Регистрирует сущность и занимает её клетки (используется и при загрузке сохранения). */
  addEntity(e: Entity): void {
    this.entities.set(e.id, e);
    forEachCell(e, (cx, cy) => {
      this.cells[cy * MAP_W + cx] = e;
    });
    this.changed();
  }

  private changed(): void {
    this.version++;
    this.orderDirty = true;
  }

  /** Обход в глубину по направлению потока: в списке сначала идут объекты ниже по течению. */
  private rebuildOrder(): void {
    const visited = new Set<number>();
    const order: Entity[] = [];
    const visit = (e: Entity): void => {
      if (visited.has(e.id)) return;
      visited.add(e.id);
      for (const t of downstreamCells(e)) {
        const next = this.cellAt(t.x, t.y);
        if (next !== null && next !== 'base') visit(next);
      }
      order.push(e);
    };
    for (const e of this.entities.values()) visit(e);
    this.order = order;
    this.orderDirty = false;
  }
}

/** Лента: один тик движения предметов к выходу. */
function updateBelt(world: World, b: Belt): void {
  advanceLane(world, b.x, b.y, b.items, () => b.dir);
}

/** Вызывает fn для каждой клетки, которую занимает сущность. */
export function forEachCell(e: Entity, fn: (x: number, y: number) => void): void {
  const size = e.kind === 'machine' ? e.size : 1;
  for (let y = e.y; y < e.y + size; y++) {
    for (let x = e.x; x < e.x + size; x++) fn(x, y);
  }
}

/** Клетки, куда сущность может отдавать предметы. */
function downstreamCells(e: Entity): { x: number; y: number }[] {
  const at = (d: Dir) => ({ x: e.x + DX[d], y: e.y + DY[d] });
  switch (e.kind) {
    case 'machine':
      return outputPorts(e).map(outsidePort);
    case 'belt':
    case 'merger':
      return [at(e.dir)];
    case 'splitter':
      return [at(turnLeft(e.dir)), at(e.dir), at(turnRight(e.dir))];
    case 'bridge':
      return [at(0), at(1), at(2), at(3)];
  }
}

/** Все предметы на лентах и в логистике (для отрисовки). */
export function forEachMovingItem(world: World, fn: (mi: MovingItem) => void): void {
  for (const e of world.entities.values()) {
    if (e.kind !== 'machine') forEachItemIn(e, fn);
  }
}
