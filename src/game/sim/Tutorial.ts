// Шаги обучения и переходы между ними. Шаг хранится в world.tutorial и сохраняется.
// Часть шагов ждёт условия (появились очки навыков, хватает монет на снос) — до тех пор подсказка не видна.

import { OBSTACLES } from '../balance';
import type { World } from './World';

export const TUTORIAL = {
  /** Поставь бур на железо. */
  drill: 0,
  /** Протяни ленту от бура к базе. */
  belt: 1,
  /** Руда пошла на базу: выполни первое задание. */
  firstGoal: 2,
  /** Второе задание — слитки: поставь плавильню прямо на ленту. */
  smelter: 3,
  /** Плавильня стоит: выполни задание на слитки. */
  ingots: 4,
  /** Купи улучшение в дереве навыков (ждёт, пока появятся очки). */
  upgrades: 5,
  /** Управление — в меню паузы. */
  controls: 6,
  /** Снеси препятствие (ждёт, пока хватит монет). */
  demolish: 7,
  /** Откуда берутся монеты. */
  coins: 8,
  /** Обучение пройдено. */
  done: 9,
} as const;

/** Проверка условий шагов в каждом тике: что игрок уже сделал. */
export function updateTutorial(world: World): void {
  const step = world.tutorial;
  if (step === TUTORIAL.firstGoal && world.goalsDone >= 1) world.setTutorial(TUTORIAL.smelter);
  if (step === TUTORIAL.smelter && hasMachine(world, 'smelter')) world.setTutorial(TUTORIAL.ingots);
  if (step === TUTORIAL.ingots && world.goalsDone >= 2) world.setTutorial(TUTORIAL.upgrades);
  if (step === TUTORIAL.upgrades && Object.keys(world.upgrades).length > 0) world.setTutorial(TUTORIAL.controls);
  if (step === TUTORIAL.demolish && world.destroyedObstacles.size > 0) world.setTutorial(TUTORIAL.coins);
  if (step === TUTORIAL.demolish && world.obstaclesLeft() === 0) world.setTutorial(TUTORIAL.done);
}

/** Ждёт ли шаг своего условия (тогда подсказку пока не показываем). */
export function tutorialWaiting(world: World): boolean {
  if (world.tutorial === TUTORIAL.upgrades) return world.skillPoints === 0;
  if (world.tutorial === TUTORIAL.demolish) return cheapestObstacle(world) === null;
  return false;
}

/** Самое дешёвое из оставшихся препятствий, на снос которого хватает монет (номер в OBSTACLES), или null. */
export function cheapestObstacle(world: World): number | null {
  let best: number | null = null;
  let bestCost = Infinity;
  OBSTACLES.forEach((_, index) => {
    if (world.destroyedObstacles.has(index)) return;
    const cost = world.demolishCost(index);
    if (cost <= world.money && cost < bestCost) {
      best = index;
      bestCost = cost;
    }
  });
  return best;
}

function hasMachine(world: World, type: string): boolean {
  for (const e of world.entities.values()) if (e.kind === 'machine' && e.type === type) return true;
  return false;
}
