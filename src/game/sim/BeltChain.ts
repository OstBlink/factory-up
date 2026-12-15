// Быстрое удаление и быстрый покрас: цепочка лент от начала до конца.
// Начало — первая лента после здания (или лента, в которую ничего не входит), конец — лента перед первым
// зданием или логистическим блоком (сплиттер, объединитель), база или обрыв. Сами здания и блоки остаются.
// Мосты цепочку не обрывают: она идёт сквозь мост, а мост превращается в обычную ленту пересекающей линии.

import { beltAcceptsFrom, pushesToward } from './Belts';
import { DX, DY, opposite, turnLeft, turnRight } from './types';
import type { Belt, Dir } from './types';
import type { World } from './World';

/** Клетка цепочки и направление потока в ней. */
interface ChainCell {
  x: number;
  y: number;
  dir: Dir;
}

function beltAt(world: World, x: number, y: number): Belt | null {
  const c = world.cellAt(x, y);
  return c !== null && c !== 'base' && c.kind === 'belt' ? c : null;
}

function isBridge(world: World, x: number, y: number): boolean {
  const c = world.cellAt(x, y);
  return c !== null && c !== 'base' && c.kind === 'bridge';
}

/** Следующая клетка цепочки по течению (лента, которая принимает предмет, или мост) или null. */
function nextDown(world: World, c: ChainCell): ChainCell | null {
  const x = c.x + DX[c.dir];
  const y = c.y + DY[c.dir];
  if (isBridge(world, x, y)) return { x, y, dir: c.dir };
  const b = beltAt(world, x, y);
  return b && beltAcceptsFrom(world, b, opposite(c.dir)) ? { x, y, dir: b.dir } : null;
}

/** Предыдущая клетка цепочки против течения (лента или мост, из которых предмет приходит сюда) или null. */
function nextUp(world: World, c: ChainCell): ChainCell | null {
  const b = beltAt(world, c.x, c.y);
  const sides: Dir[] = b
    ? [opposite(b.dir), turnLeft(b.dir), turnRight(b.dir)].filter((side) => beltAcceptsFrom(world, b, side))
    : [opposite(c.dir)];
  for (const side of sides) {
    const x = c.x + DX[side];
    const y = c.y + DY[side];
    const toward = opposite(side);
    if (isBridge(world, x, y)) return { x, y, dir: toward };
    if (beltAt(world, x, y)?.dir === toward) return { x, y, dir: toward };
  }
  return null;
}

/** Все клетки цепочки, в которую входит лента (x, y). Пусто, если там не лента. */
export function beltChain(world: World, x: number, y: number): ChainCell[] {
  const start = beltAt(world, x, y);
  if (!start) return [];
  const first: ChainCell = { x, y, dir: start.dir };
  const seen = new Set<string>([`${x},${y}`]);
  const cells = [first];
  // Петля из лент замкнётся сама на себя — seen не даст ходить по кругу.
  for (const step of [nextDown, nextUp]) {
    let c: ChainCell | null = step(world, first);
    while (c && !seen.has(`${c.x},${c.y}`)) {
      seen.add(`${c.x},${c.y}`);
      cells.push(c);
      c = step(world, c);
    }
  }
  return cells;
}

/**
 * Удаляет цепочку. Мост на пути заменяется лентой пересекающей линии (направление — по тому,
 * что в мост входит или из него выходит поперёк цепочки); если поперёк ничего нет — мост убирается.
 */
export function removeChain(world: World, x: number, y: number): number {
  const cells = beltChain(world, x, y);
  for (const c of cells) {
    if (isBridge(world, c.x, c.y)) replaceBridge(world, c);
    else world.remove(c.x, c.y);
  }
  return cells.length;
}

/** Перекрашивает все ленты цепочки (мосты без цвета пропускаются). Возвращает, сколько лент перекрашено. */
export function recolorChain(world: World, x: number, y: number, color: number): number {
  let changed = 0;
  for (const c of beltChain(world, x, y)) {
    if (world.recolorBelt(c.x, c.y, color)) changed++;
  }
  return changed;
}

function replaceBridge(world: World, c: ChainCell): void {
  const bridge = world.cellAt(c.x, c.y);
  if (bridge === null || bridge === 'base' || bridge.kind !== 'bridge') return;
  const dir = crossingDir(world, c);
  // Предметы пересекающей линии переезжают на новую ленту.
  const items = dir === null ? [] : dir === 1 || dir === 3 ? bridge.h : bridge.v;
  world.remove(c.x, c.y);
  if (dir === null) return;
  world.placeBelt(c.x, c.y, dir);
  const belt = beltAt(world, c.x, c.y);
  if (belt) belt.items.push(...items);
}

/** Направление пересекающей линии в мосту или null, если поперёк цепочки ничего не подключено. */
function crossingDir(world: World, c: ChainCell): Dir | null {
  for (const side of [turnLeft(c.dir), turnRight(c.dir)]) {
    // С этой стороны в мост что-то входит — линия идёт от этой стороны.
    if (pushesToward(world, c.x + DX[side], c.y + DY[side], opposite(side))) return opposite(side);
  }
  for (const side of [turnLeft(c.dir), turnRight(c.dir)]) {
    // С этой стороны лента уходит от моста — линия идёт к этой стороне.
    if (beltAt(world, c.x + DX[side], c.y + DY[side])?.dir === side) return side;
  }
  return null;
}
