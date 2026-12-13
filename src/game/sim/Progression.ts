// Прогрессия: опыт за предметы, кривая уровней, открытие зданий по уровню и карточки улучшений.

import {
  AUTO_UPGRADE_MAX_LEAD, BELT_CAPACITY, DEMOLISH_COST_BASE, DEMOLISH_COST_MIN, DEMOLISH_UPGRADE_STEP, PHASE2_XP_COST_MULT, BELT_SPEED, BUILDINGS, BUILD_MENU_ORDER, ITEMS, TIER_XP, UPGRADE_BELT_CAPACITY_STEP,
  UPGRADE_BELT_SPEED_STEP, UPGRADE_CHOICES, UPGRADE_OUTPUT_STEP, UPGRADE_SPEED_STEP, UPGRADE_WEIGHTS,
  PHASE2_LEVEL, PHASE2_SPEED_MULT, UPGRADE_XP_STEP, XP_BASE, XP_GROWTH,
} from '../balance';
import { MACHINE_TYPES } from './types';
import type { BuildingType, ItemId, MachineType } from './types';
import type { World } from './World';

// ---------------------------------------------------------------------------
// Опыт и уровни
// ---------------------------------------------------------------------------

/**
 * Опыт, нужный для перехода с уровня level на следующий. Начиная с уровня фазы 2 уровни дороже
 * в PHASE2_XP_COST_MULT раз: фаза 2 начинается ровно на PHASE2_LEVEL (см. addXp).
 */
export function xpToNext(level: number): number {
  const phaseMult = level >= PHASE2_LEVEL ? PHASE2_XP_COST_MULT : 1;
  return Math.round(XP_BASE * Math.pow(XP_GROWTH, level - 1) * phaseMult);
}

/** Опыт за один предмет (зависит только от тира). */
export function itemXp(item: ItemId): number {
  return TIER_XP[ITEMS[item].tier];
}

/** Множитель всего опыта: 1 + бонус из улучшений. */
export function xpMultiplier(world: World): number {
  return 1 + UPGRADE_XP_STEP * stacks(world, 'xp');
}

/** Начисляет опыт (с учётом множителя) и повышает уровень, если опыта хватает. */
export function addXp(world: World, baseAmount: number): void {
  const amount = baseAmount * xpMultiplier(world);
  world.xp += amount;
  world.events.push({ type: 'xp', amount });

  // За одно начисление можно получить несколько уровней — выборы копятся (кнопка «Улучшения» в HUD).
  while (world.xp >= xpToNext(world.level)) {
    world.xp -= xpToNext(world.level);
    world.level += 1;
    world.pendingLevelUps += 1;
    world.events.push({ type: 'levelUp', level: world.level });
    const opened = unlockedAtLevel(world.level);
    if (opened.length > 0) world.events.push({ type: 'unlock', types: opened });
    // Фаза 2 — ровно на своём уровне: крупный бонус не «перепрыгнет» через неё.
    // Остаток опыта сохраняется и дорастит уровень при следующем начислении, уже по ценам фазы 2.
    if (shouldEnterPhase2(world)) {
      enterPhase2(world);
      break;
    }
  }
  if (world.autoUpgrade) {
    autoUpgradeAll(world);
  } else if (world.pendingLevelUps > 0 && world.upgradeChoices === null) {
    world.upgradeChoices = rollUpgradeChoices(world);
  }
}

// ---------------------------------------------------------------------------
// Фазы игры: фаза 2 начинается, когда игрок достигает уровня PHASE2_LEVEL
// ---------------------------------------------------------------------------

/** Ускорение от фазы: в фазе 2 всё работает в PHASE2_SPEED_MULT раз быстрее. */
export function phaseSpeedMultiplier(world: World): number {
  return world.phase >= 2 ? PHASE2_SPEED_MULT : 1;
}

/** Условие перехода: пора ли начинать фазу 2. Меняется требование — меняется только эта функция. */
export function shouldEnterPhase2(world: World): boolean {
  return world.phase === 1 && world.level >= PHASE2_LEVEL;
}

/** Сам переход в фазу 2 — один раз. Скорость дальше берётся из phaseSpeedMultiplier. */
export function enterPhase2(world: World): void {
  world.phase = 2;
  world.events.push({ type: 'phase', phase: 2, level: world.level });
}

/**
 * Проверка фазы в каждом тике. Вызывается из тика мира, поэтому срабатывает сразу после выбора
 * карточки улучшения (пока карточки на экране, мир на паузе) — надпись не накладывается на карточки.
 */
export function checkPhase(world: World): void {
  if (shouldEnterPhase2(world)) enterPhase2(world);
}

// ---------------------------------------------------------------------------
// Открытия по уровню (уровни открытия лежат в BUILDINGS[...].unlockLevel)
// ---------------------------------------------------------------------------

export function isUnlocked(world: World, type: BuildingType): boolean {
  return world.level >= BUILDINGS[type].unlockLevel;
}

/** Здания, которые открываются ровно на этом уровне. */
export function unlockedAtLevel(level: number): BuildingType[] {
  return BUILD_MENU_ORDER.filter((t) => BUILDINGS[t].unlockLevel === level);
}

// ---------------------------------------------------------------------------
// Улучшения. Идентификаторы: 'speed:<здание>', 'output:<здание>', 'beltSpeed', 'beltCapacity', 'xp'.
// world.upgrades хранит, сколько раз взято каждое улучшение (стаки).
// ---------------------------------------------------------------------------

function stacks(world: World, id: string): number {
  return world.upgrades[id] ?? 0;
}

/** Скорость здания от улучшений: две карточки по +15% дают ×1.30. */
function upgradeSpeed(world: World, type: MachineType): number {
  return 1 + UPGRADE_SPEED_STEP * stacks(world, `speed:${type}`);
}

/** Итоговый множитель скорости здания: улучшения × ускорение фазы. */
export function speedMultiplier(world: World, type: MachineType): number {
  return upgradeSpeed(world, type) * phaseSpeedMultiplier(world);
}

/** Сколько предметов добавляется к выходу здания за цикл. */
export function outputBonus(world: World, type: MachineType): number {
  return UPGRADE_OUTPUT_STEP * stacks(world, `output:${type}`);
}

export function beltSpeed(world: World): number {
  return BELT_SPEED * (1 + UPGRADE_BELT_SPEED_STEP * stacks(world, 'beltSpeed')) * phaseSpeedMultiplier(world);
}

export function beltCapacity(world: World): number {
  return BELT_CAPACITY + UPGRADE_BELT_CAPACITY_STEP * stacks(world, 'beltCapacity');
}

/** Модификатор цены сноса препятствий: базовый минус улучшения «Дешёвый снос», но не ниже минимума. */
export function demolishModifier(world: World): number {
  return Math.max(DEMOLISH_COST_MIN, DEMOLISH_COST_BASE - DEMOLISH_UPGRADE_STEP * stacks(world, 'demolish'));
}

/** Все улучшения, применимые сейчас (только для открытых зданий), с весами выпадения. */
function availableUpgrades(world: World): { id: string; weight: number }[] {
  const list: { id: string; weight: number }[] = [];
  for (const t of MACHINE_TYPES) {
    if (!isUnlocked(world, t)) continue;
    list.push({ id: `speed:${t}`, weight: UPGRADE_WEIGHTS.speed });
    list.push({ id: `output:${t}`, weight: t === 'drill' ? UPGRADE_WEIGHTS.drillOutput : UPGRADE_WEIGHTS.output });
  }
  list.push({ id: 'beltSpeed', weight: UPGRADE_WEIGHTS.beltSpeed });
  list.push({ id: 'beltCapacity', weight: UPGRADE_WEIGHTS.beltCapacity });
  list.push({ id: 'xp', weight: UPGRADE_WEIGHTS.xp });
  // «Дешёвый снос» — пока есть что сносить и цена ещё не на минимуме.
  if (world.obstaclesLeft() > 0 && demolishModifier(world) > DEMOLISH_COST_MIN) {
    list.push({ id: 'demolish', weight: UPGRADE_WEIGHTS.demolish });
  }
  return list;
}

/** Индекс случайного элемента с учётом весов. */
function weightedIndex(pool: { weight: number }[]): number {
  const total = pool.reduce((sum, u) => sum + u.weight, 0);
  let r = Math.random() * total;
  let index = 0;
  while (index < pool.length - 1 && r >= pool[index].weight) {
    r -= pool[index].weight;
    index++;
  }
  return index;
}

/** Случайные уникальные карточки с учётом весов. */
export function rollUpgradeChoices(world: World): string[] {
  const pool = availableUpgrades(world);
  const result: string[] = [];
  while (result.length < UPGRADE_CHOICES && pool.length > 0) {
    const index = weightedIndex(pool);
    result.push(pool[index].id);
    pool.splice(index, 1);
  }
  return result;
}

export function applyUpgrade(world: World, id: string): void {
  world.upgrades[id] = stacks(world, id) + 1;
}

/**
 * Улучшение для автоматического выбора: случайное с учётом весов, но без «убегания» вперёд —
 * улучшение, взятое на AUTO_UPGRADE_MAX_LEAD раз больше самого отстающего, ждёт, пока остальные догонят.
 */
export function pickAutoUpgrade(world: World): string {
  const pool = availableUpgrades(world);
  const least = Math.min(...pool.map((u) => stacks(world, u.id)));
  const allowed = pool.filter((u) => stacks(world, u.id) - least < AUTO_UPGRADE_MAX_LEAD);
  return allowed[weightedIndex(allowed)].id;
}

/** Автоулучшения: все накопленные выборы делаются сами, игрок видит только уведомления. */
export function autoUpgradeAll(world: World): void {
  while (world.pendingLevelUps > 0) {
    const id = pickAutoUpgrade(world);
    applyUpgrade(world, id);
    world.pendingLevelUps -= 1;
    world.events.push({ type: 'autoUpgrade', id });
  }
  world.upgradeChoices = null;
}

/** Текст карточки: название, эффект и «текущее → новое». */
export function describeUpgrade(world: World, id: string): { title: string; effect: string; change: string } {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const [kind, target] = id.split(':');
  const type = target as MachineType;

  if (kind === 'speed') {
    const now = upgradeSpeed(world, type); // на карточке — только вклад улучшений, без фазы
    const name = BUILDINGS[type].name;
    return {
      title: `Скорость: ${name}`,
      effect: `+${pct(UPGRADE_SPEED_STEP)} к скорости работы`,
      change: `${name}: ${pct(now)} → ${pct(now + UPGRADE_SPEED_STEP)}`,
    };
  }
  if (kind === 'output' && type === 'drill') {
    const now = 1 + outputBonus(world, 'drill');
    return {
      title: 'Добыча бура',
      effect: `+${UPGRADE_OUTPUT_STEP} руда за цикл`,
      change: `Руды за цикл: ${now} → ${now + UPGRADE_OUTPUT_STEP}`,
    };
  }
  if (kind === 'output') {
    const now = outputBonus(world, type);
    return {
      title: `Выход: ${BUILDINGS[type].name}`,
      effect: `+${UPGRADE_OUTPUT_STEP} предмет за цикл`,
      change: `Бонус к выходу: +${now} → +${now + UPGRADE_OUTPUT_STEP}`,
    };
  }
  if (kind === 'beltSpeed') {
    const now = 1 + UPGRADE_BELT_SPEED_STEP * stacks(world, 'beltSpeed');
    return {
      title: 'Скорость конвейеров',
      effect: `+${pct(UPGRADE_BELT_SPEED_STEP)} к скорости лент`,
      change: `Конвейеры: ${pct(now)} → ${pct(now + UPGRADE_BELT_SPEED_STEP)}`,
    };
  }
  if (kind === 'beltCapacity') {
    const now = beltCapacity(world);
    return {
      title: 'Вместимость конвейеров',
      effect: `+${UPGRADE_BELT_CAPACITY_STEP} предмет на клетку`,
      change: `Предметов на клетке: ${now} → ${now + UPGRADE_BELT_CAPACITY_STEP}`,
    };
  }
  if (kind === 'demolish') {
    const now = demolishModifier(world);
    const next = Math.max(DEMOLISH_COST_MIN, now - DEMOLISH_UPGRADE_STEP);
    return {
      title: 'Дешёвый снос',
      effect: `−${DEMOLISH_UPGRADE_STEP} монет к цене сноса каждой клетки препятствия`,
      change: `Цена клетки: ${now} → ${next}`,
    };
  }
  const now = xpMultiplier(world);
  return {
    title: 'Опыт',
    effect: `+${pct(UPGRADE_XP_STEP)} ко всему опыту`,
    change: `Опыт: ${pct(now)} → ${pct(now + UPGRADE_XP_STEP)}`,
  };
}
