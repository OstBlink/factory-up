// Достижения: список, проверка условий в мире и хранилище полученных достижений.
// Часть списка собирается сама из зданий, навыков и рецептов — новое здание, навык или рецепт
// получит своё достижение без правок здесь.
//
// Как это работает:
//  - условие выполнено в мире → в world.achieved ставится флаг (id → игровое время) и уходит событие 'achievement';
//    условия «по состоянию» (уровень, фаза, навыки…) мир проверяет сам раз в ACHIEVEMENT_CHECK_INTERVAL,
//    условия «по действию» (первый предмет, цветная лента, бур) ставит флаг там, где действие происходит;
//  - сцена передаёт событие в recordAchievement: достижение записывается в хранилище (общее для всех миров)
//    и, если оно новое, показывается игроку. Лучшее время обновляется, только если в этом мире получилось быстрее.

import { ACHIEVEMENTS_KEY, ACHIEVEMENT_CHECK_INTERVAL, ACHIEVEMENT_GOALS, ACHIEVEMENT_PLAY_TIME, BUILDINGS, BUILD_MENU_ORDER, ITEMS, RECIPES, XP_LEVEL_CAP } from '../balance';
import { LEGENDARY, MISC_UPGRADES, buildingUpgradeGroups, hasLegendary, isMaxed, isUnlocked, skillPointsNeeded, upgradeTitle } from './Progression';
import { TUTORIAL } from './Tutorial';
import type { ItemId } from './types';
import type { World } from './World';

export interface Achievement {
  id: string;
  title: string;
  /** Коротко: за что дают. */
  text: string;
  /** Условие по состоянию мира (нет — флаг ставит само действие, см. markAchievement). */
  check?: (world: World) => boolean;
}

/** «Настоящий заводчанин»: все остальные достижения. Всегда последнее в списке. */
export const ALL_ACHIEVEMENTS_ID = 'all';

/** Изготавливаемые предметы (всё, что делается рецептом; сырьё не считается) — по возрастанию тира. */
function craftableItems(): ItemId[] {
  const items = [...new Set(RECIPES.map((r) => r.output))];
  return items.sort((a, b) => ITEMS[a].tier - ITEMS[b].tier);
}

/** Самые сложные предметы цепочки (максимальный тир) — для «Магнум Опус». */
function topItems(): ItemId[] {
  const items = craftableItems();
  const top = Math.max(...items.map((i) => ITEMS[i].tier));
  return items.filter((i) => ITEMS[i].tier === top);
}

const craftId = (item: ItemId) => `craft:${item}`;

function hasDrill(world: World): boolean {
  for (const e of world.entities.values()) if (e.kind === 'machine' && e.type === 'drill') return true;
  return false;
}

function hasColoredBelt(world: World): boolean {
  for (const e of world.entities.values()) if (e.kind === 'belt' && e.color !== 0) return true;
  return false;
}

/** Список в порядке показа: от первых шагов к концу игры, «Настоящий заводчанин» — последним. */
function buildList(): Achievement[] {
  const list: Achievement[] = [
    { id: 'firstDrill', title: 'Мы только начинаем!', text: 'Установить первый бур', check: hasDrill },
    { id: 'colorBelt', title: 'Кто сказал, что на заводе нет цветов?', text: 'Построить или перекрасить ленту в нестандартный цвет', check: hasColoredBelt },
    { id: 'tutorial', title: 'Далеко пойдешь!', text: 'Пройти обучение', check: (w) => w.tutorial === TUTORIAL.done },
    { id: 'phase2', title: 'Куда быстрее???', text: 'Достигнуть фазы 2', check: (w) => w.phase >= 2 },
  ];

  for (const g of ACHIEVEMENT_GOALS) {
    list.push({ id: `goals:${g.count}`, title: g.title, text: `Выполнить ${g.count} заданий базы`, check: (w) => w.goalsDone >= g.count });
  }
  for (const t of ACHIEVEMENT_PLAY_TIME) {
    const text = t.minutes % 60 === 0 ? `Играть ${t.minutes / 60 === 1 ? 'час' : `${t.minutes / 60} ч`} в одном мире` : `Играть ${t.minutes} минут в одном мире`;
    list.push({ id: `time:${t.minutes}`, title: t.title, text, check: (w) => w.playTime >= t.minutes * 60 });
  }

  // Новые постройки — в порядке открытия.
  const later = BUILD_MENU_ORDER.filter((t) => BUILDINGS[t].unlockLevel > 1)
    .sort((a, b) => BUILDINGS[a].unlockLevel - BUILDINGS[b].unlockLevel);
  for (const t of later) {
    list.push({ id: `building:${t}`, title: `Новая постройка: ${BUILDINGS[t].name}`, text: `Открыть постройку «${BUILDINGS[t].name}»`, check: (w) => isUnlocked(w, t) });
  }
  list.push({
    id: 'allBuildings', title: 'Больше нет преград... Кроме преград', text: 'Открыть все постройки',
    check: (w) => BUILD_MENU_ORDER.every((t) => isUnlocked(w, t)),
  });
  // Флаг ставится в момент сноса последнего препятствия (тогда же монеты превращаются в опыт).
  list.push({ id: 'obstacles', title: 'Для прогресса нет преград!', text: 'Снести все препятствия', check: (w) => w.currencyRetired });

  const crafts = craftableItems();
  for (const item of crafts) {
    list.push({ id: craftId(item), title: `Рецепт «${ITEMS[item].name}»`, text: `Изготовить первый предмет «${ITEMS[item].name}»` });
  }
  const top = topItems();
  list.push({
    id: 'magnum', title: 'Магнум Опус', text: `Изготовить: ${top.map((i) => ITEMS[i].name).join(' или ')}`,
    check: (w) => top.some((i) => w.achieved.has(craftId(i))),
  });
  list.push({
    id: 'allCrafts', title: 'Всё, теперь можно отдохнуть...', text: 'Изготовить каждый предмет хотя бы раз',
    check: (w) => crafts.every((i) => w.achieved.has(craftId(i))),
  });

  const groups = buildingUpgradeGroups();
  for (const g of groups) {
    list.push({ id: `mastery:${g.key}`, title: `Мастерство: ${g.name}`, text: `Полностью улучшить «${g.name}»`, check: (w) => isMaxed(w, g.upgrades) });
  }
  const buildingUpgrades = groups.flatMap((g) => g.upgrades);
  list.push({ id: 'allMastery', title: 'Мастер на все руки', text: 'Полностью улучшить вкладку «Постройки»', check: (w) => isMaxed(w, buildingUpgrades) });

  for (const id of MISC_UPGRADES) {
    const name = upgradeTitle(id);
    list.push({ id: `misc:${id}`, title: `Научная работа по теме «${name}»`, text: `Полностью улучшить «${name}»`, check: (w) => isMaxed(w, [id]) });
  }
  list.push({ id: 'allMisc', title: 'Я умнее тебя, у меня памяти - 15 Мегабайт!', text: 'Полностью улучшить вкладку «Прокачка misc»', check: (w) => isMaxed(w, MISC_UPGRADES) });

  list.push({ id: 'legendFirst', title: 'Взглянуть под новым углом', text: 'Купить первый легендарный навык', check: (w) => LEGENDARY.some((l) => hasLegendary(w, l.id)) });
  list.push({ id: 'legendAll', title: 'Новая перспектива', text: 'Купить все легендарные навыки', check: (w) => LEGENDARY.every((l) => hasLegendary(w, l.id)) });
  list.push({ id: 'allSkills', title: 'Слишком высокий IQ?', text: 'Полностью улучшить все навыки', check: (w) => skillPointsNeeded(w) === 0 });
  list.push({ id: 'maxLevel', title: 'Дальше - выше!', text: `Достигнуть ${XP_LEVEL_CAP}-го уровня`, check: (w) => w.level >= XP_LEVEL_CAP });

  // Особое: проверяется по хранилищу в recordAchievement, а не по миру.
  list.push({ id: ALL_ACHIEVEMENTS_ID, title: 'Настоящий заводчанин', text: 'Получить все остальные достижения' });
  return list;
}

let cached: Achievement[] | null = null;

/** Все достижения в порядке показа. */
export function achievements(): Achievement[] {
  cached ??= buildList();
  return cached;
}

// ---------------------------------------------------------------------------
// Флаги в мире
// ---------------------------------------------------------------------------

/** Условие достижения выполнено в этом мире: ставим флаг (один раз) и сообщаем сцене. */
export function markAchievement(world: World, id: string): void {
  if (world.achieved.has(id)) return;
  world.achieved.set(id, world.playTime);
  world.events.push({ type: 'achievement', id, sec: world.playTime });
}

/** Проверка условий «по состоянию» — из тика мира, раз в ACHIEVEMENT_CHECK_INTERVAL. */
export function updateAchievements(world: World): void {
  if (world.playTime < world.achievementCheckAt) return;
  world.achievementCheckAt = world.playTime + ACHIEVEMENT_CHECK_INTERVAL;
  for (const a of achievements()) {
    if (a.check && !world.achieved.has(a.id) && a.check(world)) markAchievement(world, a.id);
  }
}

/**
 * Вход в мир: флаги, поставленные раньше (из сохранения), ещё раз уходят сцене —
 * достижения, которых нет в хранилище (например, после сброса), будут получены.
 */
export function replayAchievements(world: World): void {
  for (const [id, sec] of world.achieved) world.events.push({ type: 'achievement', id, sec });
}

// ---------------------------------------------------------------------------
// Хранилище: общее для всех миров, в localStorage
// ---------------------------------------------------------------------------

interface Store {
  /** Полученные достижения. */
  earned: string[];
  /** Лучшее время (игровые секунды в мире до получения). Остаётся после сброса без галочки «и лучшее время». */
  best: Record<string, number>;
}

function readStore(): Store {
  try {
    const data = JSON.parse(localStorage.getItem(ACHIEVEMENTS_KEY) ?? 'null') as Partial<Store> | null;
    return { earned: Array.isArray(data?.earned) ? data.earned : [], best: data?.best ?? {} };
  } catch {
    return { earned: [], best: {} };
  }
}

function writeStore(store: Store): void {
  try {
    localStorage.setItem(ACHIEVEMENTS_KEY, JSON.stringify(store));
  } catch (err) {
    console.warn('Не удалось сохранить достижения', err);
  }
}

/** Полученные достижения (только те, что есть в текущем списке). */
export function earnedAchievements(): Set<string> {
  const known = new Set(achievements().map((a) => a.id));
  return new Set(readStore().earned.filter((id) => known.has(id)));
}

/** Лучшее время достижения, сек, или undefined. */
export function bestTime(id: string): number | undefined {
  return readStore().best[id];
}

/**
 * Записать выполненное в мире достижение. Возвращает достижения, полученные впервые
 * (вместе с ним может прийти «Настоящий заводчанин»).
 */
export function recordAchievement(world: World, id: string, sec: number): string[] {
  const store = readStore();
  const earned = new Set(store.earned);
  const fresh: string[] = [];
  const apply = (aid: string, time: number, improve: boolean) => {
    if (!earned.has(aid)) {
      earned.add(aid);
      fresh.push(aid);
    } else if (!improve) {
      return;
    }
    store.best[aid] = Math.min(store.best[aid] ?? Infinity, Math.round(time));
  };
  apply(id, sec, true);

  if (id !== ALL_ACHIEVEMENTS_ID) {
    const others = achievements().filter((a) => a.id !== ALL_ACHIEVEMENTS_ID);
    // Всё собрано в одном мире — это время и есть время «Настоящего заводчанина»; иначе собрано за несколько миров.
    const inWorld = others.every((a) => world.achieved.has(a.id));
    if (inWorld || others.every((a) => earned.has(a.id))) apply(ALL_ACHIEVEMENTS_ID, sec, inWorld);
  }
  store.earned = [...earned];
  writeStore(store);
  return fresh;
}

/** Сброс всех достижений (только из главного меню). withTimes — сбросить и лучшее время. */
export function resetAchievements(withTimes: boolean): void {
  const store = readStore();
  writeStore({ earned: [], best: withTimes ? {} : store.best });
}
