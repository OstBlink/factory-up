// Прогрессия: опыт за предметы, кривая уровней, открытие зданий по уровню и дерево навыков
// (очки навыков за уровни, улучшения с потолком прокачки и легендарные навыки).

import {
  ARTIFACT_CHANCE, ARTIFACT_COOLDOWN, ARTIFACT_XP_SHARE, BELT_CAPACITY, BELT_SPEED, BUILDINGS, BUILD_MENU_ORDER, DEMOLISH_COST_BASE,
  DEMOLISH_COST_MIN, DEMOLISH_UPGRADE_STEP, EXPERIENCED_BUILDER_MULT, ITEMS, PHASE2_LEVEL, PHASE2_SPEED_MULT,
  PHASE2_XP_COST_MULT, SKILL_POINTS_LEVEL_10, SKILL_POINTS_LEVEL_5, SKILL_POINTS_PER_LEVEL, TIER_XP,
  UPGRADE_BELT_CAPACITY_STEP, UPGRADE_BELT_SPEED_STEP, UPGRADE_COST, UPGRADE_MAX, UPGRADE_OUTPUT_STEP,
  UPGRADE_SPEED_STEP, UPGRADE_XP_STEP, XP_BASE, XP_GROWTH, XP_GROWTH_KNEE, XP_GROWTH_LATE, XP_LEVEL_CAP,
} from '../balance';
import { MACHINE_TYPES } from './types';
import type { BuildingType, ItemId, MachineType } from './types';
import type { World } from './World';

// ---------------------------------------------------------------------------
// Опыт и уровни
// ---------------------------------------------------------------------------

/**
 * Опыт, нужный для перехода с уровня level на следующий: рост ×XP_GROWTH до XP_GROWTH_KNEE,
 * дальше ×XP_GROWTH_LATE. Начиная с уровня фазы 2 уровни дороже в PHASE2_XP_COST_MULT раз:
 * фаза 2 начинается ровно на PHASE2_LEVEL (см. addXp). После XP_LEVEL_CAP цена больше не растёт.
 */
export function xpToNext(level: number): number {
  const capped = Math.min(level, XP_LEVEL_CAP);
  const early = Math.min(capped, XP_GROWTH_KNEE) - 1;
  const late = Math.max(0, capped - XP_GROWTH_KNEE);
  const phaseMult = capped >= PHASE2_LEVEL ? PHASE2_XP_COST_MULT : 1;
  return Math.round(XP_BASE * Math.pow(XP_GROWTH, early) * Math.pow(XP_GROWTH_LATE, late) * phaseMult);
}

/** Очки навыков за получение уровня: кратный 10 — больше всего, оканчивающийся на 5 — больше обычного. */
export function skillPointsForLevel(world: World, level: number): number {
  const base = level % 10 === 0 ? SKILL_POINTS_LEVEL_10 : level % 5 === 0 ? SKILL_POINTS_LEVEL_5 : SKILL_POINTS_PER_LEVEL;
  return hasLegendary(world, 'builder') ? base * EXPERIENCED_BUILDER_MULT : base;
}

/** Опыт за один предмет (зависит только от тира). */
export function itemXp(item: ItemId): number {
  return TIER_XP[ITEMS[item].tier];
}

/** Множитель всего опыта: 1 + бонус из улучшений. */
export function xpMultiplier(world: World): number {
  return 1 + UPGRADE_XP_STEP * stacks(world, 'xp');
}

/** Начисляет опыт (с учётом множителя, если multiply) и повышает уровень, если опыта хватает. */
export function addXp(world: World, baseAmount: number, multiply = true): void {
  const amount = multiply ? baseAmount * xpMultiplier(world) : baseAmount;
  world.xp += amount;
  world.events.push({ type: 'xp', amount });

  // За одно начисление можно получить несколько уровней — очки навыков копятся (кнопка «Улучшения» в HUD).
  while (world.xp >= xpToNext(world.level)) {
    world.xp -= xpToNext(world.level);
    world.level += 1;
    // Очки сверх того, что ещё можно потратить, не нужны: когда хватает на всю прокачку, они больше не даются.
    const points = Math.min(skillPointsForLevel(world, world.level), Math.max(0, skillPointsNeeded(world) - world.skillPoints));
    world.skillPoints += points;
    world.events.push({ type: 'levelUp', level: world.level, points });
    const opened = unlockedAtLevel(world.level);
    if (opened.length > 0) world.events.push({ type: 'unlock', types: opened });
    // Фаза 2 — ровно на своём уровне: крупный бонус не «перепрыгнет» через неё.
    // Остаток опыта сохраняется и дорастит уровень при следующем начислении, уже по ценам фазы 2.
    if (shouldEnterPhase2(world)) {
      enterPhase2(world);
      break;
    }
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
 * Проверка фазы в каждом тике. Вызывается из тика мира, поэтому срабатывает после закрытия
 * дерева навыков (пока оно открыто, мир на паузе) — надпись не накладывается на окно.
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
// Улучшения. Идентификаторы: 'speed:<здание>', 'output:<здание>', 'beltSpeed', 'beltCapacity', 'xp',
// 'demolish' и легендарные 'legend:<навык>'. world.upgrades хранит, сколько секций куплено.
// ---------------------------------------------------------------------------

/** Легендарные навыки: покупаются один раз и действуют с момента покупки. */
export type LegendaryId = 'stabilization' | 'builder' | 'archaeologist';

export const LEGENDARY: { id: LegendaryId; title: string; text: string }[] = [
  { id: 'stabilization', title: 'Временная стабилизация', text: 'Все здания выполняют свою задачу за 1 секунду (до ускорений)' },
  { id: 'builder', title: 'Опытный строитель', text: 'Очков навыков за уровень в 3 раза больше' },
  { id: 'archaeologist', title: 'Археолог', text: 'За каждый цикл бура 0,1% шанс найти артефакт: +25% опыта до следующего уровня (не чаще раза в секунду)' },
];

function stacks(world: World, id: string): number {
  return world.upgrades[id] ?? 0;
}

export function hasLegendary(world: World, id: LegendaryId): boolean {
  return stacks(world, `legend:${id}`) > 0;
}

/** Скорость здания от улучшений: каждая секция +25%. */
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

/** Вид улучшения — от него зависят потолок и цена. */
function upgradeKind(id: string): keyof typeof UPGRADE_COST {
  if (id.startsWith('legend:')) return 'legendary';
  if (id.startsWith('speed:') || id === 'beltSpeed') return 'speed';
  if (id.startsWith('output:') || id === 'beltCapacity') return 'output';
  return id === 'xp' ? 'xp' : 'demolish';
}

/** Сколько секций у улучшения всего. */
export function upgradeMax(id: string): number {
  const kind = upgradeKind(id);
  return kind === 'legendary' ? 1 : UPGRADE_MAX[kind];
}

/** Цена одной секции в очках навыков. */
export function upgradeCost(id: string): number {
  return UPGRADE_COST[upgradeKind(id)];
}

export function upgradeLevel(world: World, id: string): number {
  return stacks(world, id);
}

/** Можно ли купить следующую секцию; reason — почему нельзя (для подсказки на кнопке). */
export function canBuyUpgrade(world: World, id: string): { ok: boolean; reason: string } {
  const [kind, target] = id.split(':');
  if ((kind === 'speed' || kind === 'output') && !isUnlocked(world, target as MachineType)) {
    return { ok: false, reason: `Откроется на уровне ${BUILDINGS[target as MachineType].unlockLevel}` };
  }
  if (stacks(world, id) >= upgradeMax(id)) return { ok: false, reason: 'Максимум' };
  if (world.skillPoints < upgradeCost(id)) return { ok: false, reason: 'Не хватает очков' };
  return { ok: true, reason: '' };
}

/** Купить секцию улучшения за очки навыков. */
export function buyUpgrade(world: World, id: string): boolean {
  if (!canBuyUpgrade(world, id).ok) return false;
  world.skillPoints -= upgradeCost(id);
  world.upgrades[id] = stacks(world, id) + 1;
  return true;
}

/** Группа вкладки «Постройки» дерева навыков: здание (или конвейер) и его улучшения. */
export interface UpgradeGroup {
  key: MachineType | 'belt';
  name: string;
  upgrades: string[];
}

/** Вкладка «Постройки»: у каждого производственного здания и у конвейера — скорость и предметы за цикл. */
export function buildingUpgradeGroups(): UpgradeGroup[] {
  return [
    ...MACHINE_TYPES.map((t) => ({ key: t, name: BUILDINGS[t].name, upgrades: [`speed:${t}`, `output:${t}`] })),
    { key: 'belt', name: BUILDINGS.belt.name, upgrades: ['beltSpeed', 'beltCapacity'] },
  ];
}

/** Вкладка «Прокачка misc»: опыт и снос препятствий. */
export const MISC_UPGRADES = ['xp', 'demolish'];

/**
 * Все улучшения дерева навыков. Список собирается из типов зданий и легендарных навыков,
 * поэтому новое здание или навык попадёт в подсчёт очков сам.
 */
export function allUpgradeIds(): string[] {
  return [
    ...buildingUpgradeGroups().flatMap((g) => g.upgrades),
    ...MISC_UPGRADES,
    ...LEGENDARY.map((l) => `legend:${l.id}`),
  ];
}

/** Куплены ли все секции у всех улучшений ids. */
export function isMaxed(world: World, ids: string[]): boolean {
  return ids.every((id) => stacks(world, id) >= upgradeMax(id));
}

/** Сколько очков навыков нужно, чтобы докупить всё, что ещё не куплено. 0 — прокачано всё. */
export function skillPointsNeeded(world: World): number {
  return allUpgradeIds().reduce((sum, id) => sum + (upgradeMax(id) - stacks(world, id)) * upgradeCost(id), 0);
}

/** Старые сохранения: улучшения сверх нового потолка срезаются до потолка. */
export function clampUpgrades(world: World): void {
  for (const id of Object.keys(world.upgrades)) world.upgrades[id] = Math.min(world.upgrades[id], upgradeMax(id));
}

/**
 * «Археолог»: вызывается один раз за цикл бура — шанс найти артефакт (доля опыта до следующего уровня).
 * После находки ARTIFACT_COOLDOWN секунд шанс не проверяется вовсе.
 */
export function rollArtifact(world: World): void {
  if (!hasLegendary(world, 'archaeologist') || world.playTime < world.artifactReadyAt) return;
  if (Math.random() >= ARTIFACT_CHANCE) return;
  world.artifactReadyAt = world.playTime + ARTIFACT_COOLDOWN;
  const xp = Math.round(xpToNext(world.level) * ARTIFACT_XP_SHARE);
  world.events.push({ type: 'artifact', xp });
  addXp(world, xp, false);
}

/** Текущее значение улучшения для дерева навыков: «Скорость: 350%», «За цикл: 4» и т.п. */
export function upgradeValueText(world: World, id: string): string {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const [kind, target] = id.split(':');
  if (kind === 'speed') return `Скорость: ${pct(upgradeSpeed(world, target as MachineType))}`;
  if (kind === 'output') return `За цикл: ${(target === 'drill' ? 1 : 0) + outputBonus(world, target as MachineType)}${target === 'drill' ? '' : ' + рецепт'}`;
  if (kind === 'beltSpeed') return `Скорость: ${pct(1 + UPGRADE_BELT_SPEED_STEP * stacks(world, 'beltSpeed'))}`;
  if (kind === 'beltCapacity') return `На клетке: ${beltCapacity(world)}`;
  if (kind === 'demolish') return `Цена клетки: ${demolishModifier(world)}`;
  return `Опыт: ${pct(xpMultiplier(world))}`;
}

/** Короткое название улучшения (строка в дереве навыков и уведомления). */
export function upgradeTitle(id: string): string {
  const [kind, target] = id.split(':');
  if (kind === 'speed') return 'Скорость работы';
  if (kind === 'output') return target === 'drill' ? 'Руды за цикл' : 'Предметов за цикл';
  if (kind === 'beltSpeed') return 'Скорость лент';
  if (kind === 'beltCapacity') return 'Предметов на клетке';
  if (kind === 'demolish') return 'Дешёвый снос';
  if (kind === 'legend') return LEGENDARY.find((l) => l.id === target)?.title ?? target;
  return 'Прирост опыта';
}
