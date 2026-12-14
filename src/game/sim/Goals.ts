// Задания базы: первое задание, генерация следующих и учёт доставок.
// Сложность растёт по знанию рецептов, а не по уровню: новое задание — это предмет, все ингредиенты
// которого игрок уже встречал в прошлых заданиях (вместе с цепочками, из которых они делаются).

import {
  DEPOSITS, FIRST_GOAL, GOAL_AMOUNT_GROWTH, GOAL_BASE_AMOUNT, GOAL_BONUS_MULT, GOAL_MONEY_BASE, GOAL_NEW_ITEM_CHANCE,
  GOAL_REPEAT_MEMORY, GOAL_TIER_PREV_CHANCE, SECOND_GOAL,
  GOAL_TIER_TOP_CHANCE, ITEMS, RECIPES,
} from '../balance';
import type { Recipe } from '../balance';
import { addXp, demolishModifier, isUnlocked, itemXp, xpMultiplier } from './Progression';
import type { Goal, ItemId } from './types';
import type { World } from './World';

export function firstGoal(): Goal {
  return { item: FIRST_GOAL.item, amount: FIRST_GOAL.amount, delivered: 0, startedAt: 0 };
}

/**
 * Предметы, которые можно произвести открытыми зданиями:
 * руда с месторождений (если открыт бур) плюс всё, что получается рецептами из уже доступного.
 */
export function producibleItems(world: World): ItemId[] {
  const can = new Set<ItemId>();
  if (isUnlocked(world, 'drill')) for (const d of DEPOSITS) can.add(d.ore);

  let changed = true;
  while (changed) {
    changed = false;
    for (const r of RECIPES) {
      if (can.has(r.output) || !isUnlocked(world, r.building)) continue;
      if (r.inputs.every((i) => can.has(i.item))) {
        can.add(r.output);
        changed = true;
      }
    }
  }
  return [...can];
}

/** Выбор тира: 50% — максимальный доступный, 30% — на один ниже, 20% — любой ниже. */
function rollTier(maxTier: number): number {
  const r = Math.random();
  if (maxTier === 0 || r < GOAL_TIER_TOP_CHANCE) return maxTier;
  if (r < GOAL_TIER_TOP_CHANCE + GOAL_TIER_PREV_CHANCE) return maxTier - 1;
  return Math.floor(Math.random() * maxTier);
}

/** Количество: round(baseAmount[тир] × (1 + рост × (уровень − 1))). */
export function goalAmount(tier: number, level: number): number {
  return Math.max(1, Math.round(GOAL_BASE_AMOUNT[tier] * (1 + GOAL_AMOUNT_GROWTH * (level - 1))));
}

/** Монеты за задание на этот предмет: глубина предмета (тир + 1) × GOAL_MONEY_BASE. */
export function goalMoney(item: ItemId): number {
  return (ITEMS[item].tier + 1) * GOAL_MONEY_BASE;
}

/** Игрок «узнаёт» предмет задания и всю цепочку, из которой он делается. */
export function learnGoalItem(world: World, item: ItemId): void {
  for (const step of howToMake(item)) world.knownItems.add(step.item);
}

/** Сырьё (руда) знакомо игроку сразу: все месторождения видны на карте. */
function isKnown(world: World, item: ItemId): boolean {
  return world.knownItems.has(item) || !RECIPES.some((r) => r.output === item);
}

/** Можно ли дать задание на предмет: это сырьё или все ингредиенты его рецепта игроку уже знакомы. */
function isGoalReady(world: World, item: ItemId): boolean {
  const recipe = RECIPES.find((r) => r.output === item);
  return !recipe || recipe.inputs.every((i) => isKnown(world, i.item));
}

export function nextGoal(world: World): Goal {
  // Второе задание всегда на слитки: на нём обучение показывает плавильню поверх ленты.
  if (world.goalsDone === 1) {
    learnGoalItem(world, SECOND_GOAL.item);
    rememberGoal(world, SECOND_GOAL.item);
    return { item: SECOND_GOAL.item, amount: SECOND_GOAL.amount, delivered: 0, startedAt: world.playTime };
  }
  // Только то, что можно произвести и что не сложнее «один шаг от знакомого».
  const ready = producibleItems(world).filter((i) => isGoalReady(world, i));
  // Чаще — что-то новое, иначе игра ходит по кругу среди знакомых предметов.
  const fresh = ready.filter((i) => !isKnown(world, i));
  const pool = fresh.length > 0 && Math.random() < GOAL_NEW_ITEM_CHANCE ? fresh : ready;
  const items = pool.length > 0 ? pool : producibleItems(world);
  const maxTier = Math.max(...items.map((i) => ITEMS[i].tier));
  const tier = rollTier(maxTier);

  const candidates = pickCandidates(world, items, tier);
  const item = candidates[Math.floor(Math.random() * candidates.length)];
  rememberGoal(world, item);
  learnGoalItem(world, item);
  return { item, amount: goalAmount(ITEMS[item].tier, world.level), delivered: 0, startedAt: world.playTime };
}

/**
 * Кандидаты на задание: предметы выбранного тира, которых не было в последних заданиях.
 * Если все такие недавно были — берём тир ниже, и так до сырья.
 * Если повторов не избежать — хотя бы не тот же предмет, что сейчас.
 */
function pickCandidates(world: World, items: ItemId[], tier: number): ItemId[] {
  const isRecent = (i: ItemId): boolean => i === world.goal.item || world.recentGoals.includes(i);
  for (let t = tier; t >= 0; t--) {
    const candidates = items.filter((i) => ITEMS[i].tier === t && !isRecent(i));
    if (candidates.length > 0) return candidates;
  }
  const notCurrent = items.filter((i) => i !== world.goal.item);
  return notCurrent.length > 0 ? notCurrent : items;
}

function rememberGoal(world: World, item: ItemId): void {
  world.recentGoals.push(item);
  if (world.recentGoals.length > GOAL_REPEAT_MEMORY) world.recentGoals.shift();
}

/** Учёт доставки предмета на базу: опыт за предмет и прогресс задания. */
export function countDelivery(world: World, item: ItemId): void {
  addXp(world, itemXp(item));

  const goal = world.goal;
  if (item !== goal.item) return;
  goal.delivered += 1;
  if (goal.delivered < goal.amount) return;

  // Задание выполнено: бонус опыта, монеты (пока на карте есть препятствия) и сразу новое задание.
  // Когда препятствий не осталось, монеты больше не нужны: вместо них задание даёт дополнительный опыт.
  const money = goalMoney(item);
  let bonus = GOAL_BONUS_MULT * goal.amount * itemXp(item);
  if (world.currencyRetired) bonus += money * (10 - demolishModifier(world) / 10);
  else world.money += money;
  const sec = Math.round(world.playTime - goal.startedAt);
  world.events.push({
    type: 'goalDone', item, amount: goal.amount, bonus: bonus * xpMultiplier(world), sec,
    money: world.currencyRetired ? 0 : money,
  });
  addXp(world, bonus);
  world.goalsDone += 1;
  world.goal = nextGoal(world);
}

/**
 * Как получить предмет: все шаги от сырья до него, без повторов, в порядке «сначала то, что нужно раньше».
 * У сырья recipe = null (его добывает бур), у остальных — единственный рецепт, который его делает.
 */
export function howToMake(item: ItemId): { item: ItemId; recipe: Recipe | null }[] {
  const steps: { item: ItemId; recipe: Recipe | null }[] = [];
  const seen = new Set<ItemId>();
  const visit = (it: ItemId): void => {
    if (seen.has(it)) return;
    seen.add(it);
    const recipe = RECIPES.find((r) => r.output === it) ?? null;
    if (recipe) for (const input of recipe.inputs) visit(input.item);
    steps.push({ item: it, recipe });
  };
  visit(item);
  return steps;
}
