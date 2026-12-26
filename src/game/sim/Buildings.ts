// Производственные здания: порты (входы/выход), приём предметов, цикл производства, выталкивание продукции.

import {
  BUFFER_MAX, BUILDINGS, DRILL_BASE_OUTPUT, DRILL_CYCLE_TIME, PORT_LAYOUT, RECIPES, STABILIZED_CYCLE_TIME, TICKS_PER_SECOND,
} from '../balance';
import type { Recipe } from '../balance';
import { markAchievement } from './Achievements';
import { canEnter, entryRoom, insertItem, makeItem, stepLength } from './Belts';
import { hasLegendary, outputBonus, rollArtifact, speedMultiplier } from './Progression';
import { DX, DY, opposite, turnLeft, turnRight } from './types';
import type { Dir, ItemId, Machine, MachineType } from './types';
import type { World } from './World';

export function recipesFor(type: MachineType): Recipe[] {
  return RECIPES.filter((r) => r.building === type);
}

export function getRecipe(id: string | null): Recipe | null {
  if (id === null) return null;
  return RECIPES.find((r) => r.id === id) ?? null;
}

/** Клетка в середине стороны side здания (на краю, внутри здания). */
export function portCell(m: { x: number; y: number; size: number }, side: Dir): { x: number; y: number } {
  const half = (m.size - 1) / 2;
  switch (side) {
    case 0: return { x: m.x + half, y: m.y };
    case 1: return { x: m.x + m.size - 1, y: m.y + half };
    case 2: return { x: m.x + half, y: m.y + m.size - 1 };
    case 3: return { x: m.x, y: m.y + half };
  }
}

/** Порт здания: клетка на краю здания и сторона, через которую идут предметы. */
export interface Port {
  x: number;
  y: number;
  side: Dir;
}

/** Порты на стороне side со смещениями offsets от её середины (смещение — вдоль стороны). */
function portsOnSide(m: { x: number; y: number; size: number }, side: Dir, offsets: number[]): Port[] {
  const c = portCell(m, side);
  const along = turnRight(side);
  return offsets.map((k) => ({ x: c.x + DX[along] * k, y: c.y + DY[along] * k, side }));
}

/** Раскладка портов по размеру здания (см. PORT_LAYOUT). */
function layout(size: number): { out: number[]; back: number[]; side: number[] } {
  return PORT_LAYOUT[size] ?? { out: [0], back: [0], side: [0] };
}

/** Выходы здания: клетки на передней стороне (dir). */
export function outputPorts(m: { x: number; y: number; size: number; dir: Dir }): Port[] {
  return portsOnSide(m, m.dir, layout(m.size).out);
}

/** Входы здания: сзади и по бокам. У бура входов нет. */
export function inputPorts(m: { x: number; y: number; size: number; dir: Dir; type: MachineType }): Port[] {
  if (m.type === 'drill') return [];
  const l = layout(m.size);
  return [
    ...portsOnSide(m, opposite(m.dir), l.back),
    ...portsOnSide(m, turnLeft(m.dir), l.side),
    ...portsOnSide(m, turnRight(m.dir), l.side),
  ];
}

/** Клетка снаружи порта — куда выход кладёт предмет или откуда во вход приходит лента. */
export function outsidePort(p: Port): { x: number; y: number } {
  return { x: p.x + DX[p.side], y: p.y + DY[p.side] };
}

/** Есть ли у здания вход в клетке (x, y) со стороны side. */
export function isInputPort(m: Machine, x: number, y: number, side: Dir): boolean {
  return inputPorts(m).some((p) => p.x === x && p.y === y && p.side === side);
}

/** Нужен ли предмет зданию: для текущего рецепта (выбор кликом) или для любого своего рецепта (авто). */
export function needsItem(m: Machine, item: ItemId): boolean {
  const mode = BUILDINGS[m.type].recipeMode;
  if (mode === 'select') {
    const r = getRecipe(m.recipe);
    return r !== null && r.inputs.some((i) => i.item === item);
  }
  if (mode === 'auto') {
    return recipesFor(m.type).some((r) => r.inputs.some((i) => i.item === item));
  }
  return false; // бур ничего не принимает
}

/** Примет ли здание предмет, пришедший в клетку (x, y) через сторону side. */
export function machineAccepts(m: Machine, x: number, y: number, side: Dir, item: ItemId): boolean {
  if (!isInputPort(m, x, y, side)) return false; // принимаем только через входы (у бура их нет)
  if (!needsItem(m, item)) return false;
  return (m.inBuf[item] ?? 0) < BUFFER_MAX;
}

export function addToInput(m: Machine, item: ItemId): void {
  m.inBuf[item] = (m.inBuf[item] ?? 0) + 1;
}

function hasInputs(m: Machine, r: Recipe): boolean {
  return r.inputs.every((i) => (m.inBuf[i.item] ?? 0) >= i.count);
}

function consumeInputs(m: Machine, r: Recipe): void {
  for (const i of r.inputs) m.inBuf[i.item] = (m.inBuf[i.item] ?? 0) - i.count;
}

/** Базовое время текущего цикла, сек. */
export function cycleTime(world: World, m: Machine): number {
  if (m.type === 'drill') return DRILL_CYCLE_TIME;
  if (hasLegendary(world, 'stabilization')) return STABILIZED_CYCLE_TIME;
  return getRecipe(m.cycleRecipe)?.time ?? 1;
}

/** Пытается начать цикл: хватает ли ингредиентов и есть ли место в выходном буфере. */
function tryStartCycle(m: Machine): void {
  if (m.outBuf.length >= BUFFER_MAX) return;

  if (m.type === 'drill') {
    m.busy = m.ore !== null;
    return;
  }

  const mode = BUILDINGS[m.type].recipeMode;
  if (mode === 'select') {
    const r = getRecipe(m.recipe);
    if (r && hasInputs(m, r)) {
      consumeInputs(m, r);
      m.cycleRecipe = r.id;
      m.busy = true;
    }
    return;
  }

  // Авто-рецепт: перебираем рецепты по кругу, начиная со следующего после прошлого,
  // чтобы при смешанном входе ни один рецепт не простаивал.
  const list = recipesFor(m.type);
  const last = list.findIndex((r) => r.id === m.cycleRecipe);
  for (let k = 1; k <= list.length; k++) {
    const r = list[(last + k) % list.length];
    if (hasInputs(m, r)) {
      consumeInputs(m, r);
      m.cycleRecipe = r.id;
      m.busy = true;
      return;
    }
  }
}

/** Завершение цикла: продукция в выходной буфер. Выход = базовый + бонус улучшений. */
function finishCycle(world: World, m: Machine): void {
  m.busy = false;
  m.progress = 0;
  let item: ItemId | null;
  let count: number;
  if (m.type === 'drill') {
    item = m.ore;
    count = DRILL_BASE_OUTPUT;
    rollArtifact(world);
  } else {
    const r = getRecipe(m.cycleRecipe);
    item = r ? r.output : null;
    count = r ? r.outCount : 0;
  }
  if (item === null) return;
  if (m.type !== 'drill') markAchievement(world, `craft:${item}`);
  count += outputBonus(world, m.type);
  for (let i = 0; i < count; i++) m.outBuf.push(item);
}

/**
 * Выталкивает готовые предметы через выходы. Выходов может быть несколько: раздаём по кругу,
 * начиная со следующего после прошлого, — так подключённые ленты получают поровну.
 * Выход, у которого нет приёмника или нет места, пропускается.
 */
function pushOutput(world: World, m: Machine): void {
  const ports = outputPorts(m);
  for (let k = 0; k < ports.length && m.outBuf.length > 0; k++) {
    const index = (m.nextOut + k) % ports.length;
    if (pushTo(world, m, ports[index])) m.nextOut = (index + 1) % ports.length;
  }
}

/** Отдаёт первый предмет выходного буфера через порт, если снаружи его примут. */
function pushTo(world: World, m: Machine, port: Port): boolean {
  const item = m.outBuf[0];
  const t = outsidePort(port);
  const side = opposite(port.side);
  const room = entryRoom(world, t.x, t.y, side, item);
  if (!canEnter(room)) return false;
  m.outBuf.shift();
  // Предмет мог выйти в любой момент тика, поэтому ставим его не дальше одного шага от края:
  // так интервал между предметами на ленте получается ровным и пропускная способность не теряется.
  insertItem(world, t.x, t.y, side, makeItem(world, item, t.x, t.y, side), Math.min(room, stepLength(world)));
  return true;
}

/** Один тик здания. Длительность цикла = время рецепта / множитель скорости. */
export function updateMachine(world: World, m: Machine): void {
  if (m.busy) {
    m.progress += speedMultiplier(world, m.type) / (cycleTime(world, m) * TICKS_PER_SECOND);
    if (m.progress >= 1) finishCycle(world, m);
  }
  if (!m.busy) tryStartCycle(m);
  pushOutput(world, m);
}
